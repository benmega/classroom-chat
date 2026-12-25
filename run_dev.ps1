# Windows one-click start: opens the frontend and backend dev servers in separate windows.
# Paths are resolved from this script's location, so it works from any directory.
# Both servers answer only to this machine. -Lan opens Vite, and through it the dev API, to the
# network, for example to try the app on a phone: use it only on a network you trust.
param([switch]$Lan)

$root = $PSScriptRoot

# Launch the Frontend in a new window
Write-Host " Launching Frontend..." -ForegroundColor Cyan
$frontendCommand = "npm run dev"
if ($Lan) { $frontendCommand += " -- --host" }
Start-Process powershell -WorkingDirectory (Join-Path $root 'frontend') -ArgumentList "-NoExit", "-Command", "& {$frontendCommand}"

# Launch the Backend in a new window (activating the backend virtualenv if there is one)
Write-Host " Launching Backend..." -ForegroundColor Yellow
$backendDir = Join-Path $root 'backend'
$backendCommand = "python main.py"
foreach ($venv in '.venv', 'venv') {
    $activate = Join-Path $backendDir "$venv\Scripts\Activate.ps1"
    if (Test-Path $activate) {
        $backendCommand = ". '$($activate.Replace("'", "''"))'; python main.py"
        break
    }
}
Start-Process powershell -WorkingDirectory $backendDir -ArgumentList "-NoExit", "-Command", "& {`$env:FLASK_ENV = 'development'; $backendCommand}"