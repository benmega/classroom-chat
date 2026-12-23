# Database sync utilities for classroom-chat
# Manages production database backups and development environment sync.

$ErrorActionPreference = "Stop"

$ScriptPath = $MyInvocation.MyCommand.Path
$ScriptDir = Split-Path -Parent $ScriptPath
$ProjectRoot = Resolve-Path (Join-Path $ScriptDir "..")

$ProdHost = "api-blossom.benmega.com"
$ProdUser = "ubuntu"
$HomeDir = [System.Environment]::GetFolderPath('UserProfile')
# Override with $env:SSH_KEY
$SshKey = if ($env:SSH_KEY) { $env:SSH_KEY } else { Join-Path $HomeDir ".ssh\test-key.pem" }
$ProdDbPath = "classroom-chat/backend/instance/prod_users.db"
# Consistent copy of the live database, made on the server (see Sync-FromProd)
$ProdSnapshotPath = "/tmp/prod_users_sync.db"

$LocalBackupDir = Join-Path $ProjectRoot "backend\instance\backups"
$LocalDevDb = Join-Path $ProjectRoot "backend\instance\dev_users.db"
$LocalProdBackup = Join-Path $LocalBackupDir "prod_users.db"
# Archives of earlier prod copies to keep; each is a full copy of the database
$ArchivesToKeep = 3

# Ensure backup directory exists
if (-not (Test-Path $LocalBackupDir)) {
    New-Item -ItemType Directory -Path $LocalBackupDir -Force | Out-Null
}

function Sync-FromProd {
    Write-Host "🔄 Syncing development environment with production database..."
    Write-Host "   • Pulling prod database from $ProdHost"

    # Backup the current prod backup with timestamp
    if (Test-Path $LocalProdBackup) {
        $Timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        $BackupFile = Join-Path $LocalBackupDir "prod_users_backup_$Timestamp.db"
        Copy-Item -Path $LocalProdBackup -Destination $BackupFile -Force
        Write-Host "   • Archived previous prod backup"
        # The epoch in the name sorts oldest first; delete all but the newest few
        Get-ChildItem -Path $LocalBackupDir -Filter "prod_users_backup_*.db" |
            Sort-Object Name -Descending | Select-Object -Skip $ArchivesToKeep | Remove-Item -Force
    }

    # Pull latest prod database using scp
    # gunicorn is writing the live file in WAL mode, so a plain copy can miss the
    # newest writes or tear. Snapshot it on the server with the SQLite online backup.
    $SnapshotCmd = "python3 -c 'import sqlite3,sys; s=sqlite3.connect(sys.argv[1]); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close(); s.close()' $ProdDbPath $ProdSnapshotPath"
    ssh -i "$SshKey" "${ProdUser}@${ProdHost}" "$SnapshotCmd"
    if ($LASTEXITCODE -ne 0) {
        Write-Host "❌ Error: could not snapshot the production database."
        exit 1
    }

    # Download to a temp name so a failed transfer never replaces the last good backup
    scp -i "$SshKey" "${ProdUser}@${ProdHost}:${ProdSnapshotPath}" "$LocalProdBackup.part"
    if ($LASTEXITCODE -ne 0) {
        Write-Host "❌ Error: scp command failed to download the production database."
        exit 1
    }
    Move-Item -Path "$LocalProdBackup.part" -Destination $LocalProdBackup -Force
    ssh -i "$SshKey" "${ProdUser}@${ProdHost}" "rm -f $ProdSnapshotPath"

    Write-Host "   • Downloaded latest prod database"

    # Replace dev database with prod for testing
    Copy-Item -Path $LocalProdBackup -Destination $LocalDevDb -Force

    Write-Host "   ✓ Dev environment now synced with production"
    Write-Host "   • dev_users.db updated to match production"
}

function Restore-DevFromBackup {
    if (-not (Test-Path $LocalProdBackup)) {
        Write-Host "❌ Error: No prod backup found at:"
        Write-Host "   $LocalProdBackup"
        Write-Host ""
        Write-Host "Run '.\du_sync.ps1 sync' first to create a backup."
        exit 1
    }

    Write-Host "🔄 Restoring dev database from prod backup..."

    Copy-Item -Path $LocalProdBackup -Destination $LocalDevDb -Force

    Write-Host "✓ Dev database restored to last synced production state"
}

function Show-Help {
    $ScriptName = Split-Path -Leaf $ScriptPath
    if (-not $ScriptName) { $ScriptName = "du_sync.ps1" }

    Write-Host "Database Sync Utility"
    Write-Host ""
    Write-Host "Usage:"
    Write-Host "  .\$ScriptName sync"
    Write-Host "  .\$ScriptName restore"
    Write-Host "  .\$ScriptName help"
    Write-Host ""
    Write-Host "Commands:"
    Write-Host "  sync      Pull production database and update dev_users.db"
    Write-Host "  restore   Restore dev_users.db from the last downloaded backup"
    Write-Host "  help      Show this help message"
}

$Command = if ($args.Count -gt 0) { $args[0] } else { "help" }

switch ($Command) {
    "sync" {
        Sync-FromProd
    }
    "restore" {
        Restore-DevFromBackup
    }
    "help" {
        Show-Help
    }
    "-h" {
        Show-Help
    }
    "--help" {
        Show-Help
    }
    Default {
        Write-Host "❌ Unknown command: $Command"
        Write-Host ""
        Show-Help
        exit 1
    }
}
