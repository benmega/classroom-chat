#!/usr/bin/env bash
#
# File: deploy.sh
# Location: ~/classroom-chat/deploy.sh
# Summary: Production deployment with automated rollback when a database step fails, the
#          migrated schema does not match the models or the health check fails.
#
# Prerequisites (one-time server setup):
#   - venv at ~/classroom-chat/venv  (pip install -r backend/requirements.txt)
#   - backend/.env with FLASK_ENV, SECRET_KEY, DATABASE_URL
#   - nginx configured (see docs/infrastructure_and_devops.md)
#   - gunicorn service WorkingDirectory set to ~/classroom-chat/backend

set -euo pipefail

# -------------------------
# Configuration
# -------------------------
APP_DIR="$HOME/classroom-chat"
SERVICE_NAME="gunicorn-benmega"

# venv lives at project root (not inside backend/)
VENV_PATH="$APP_DIR/venv"
PYTHON_BIN="$VENV_PATH/bin/python3"
PIP_CMD=("$PYTHON_BIN" -m pip)
REQUIREMENTS_FILE="$APP_DIR/backend/requirements.txt"

# Flask app puts its DB and migrations inside backend/instance/
MIGRATIONS_DIR="$APP_DIR/backend/migrations"
DB_FILE="$APP_DIR/backend/instance/prod_users.db"
BACKUP_DIR="$APP_DIR/backend/instance/backups"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
DB_BACKUP_FILE="$BACKUP_DIR/pre_deploy_$TIMESTAMP.db"

# Health check
HEALTHCHECK_URL="http://127.0.0.1:8000/server/health"
# What nginx sends with a request that came in over https. Without it the app answers 302 to
# https before any check runs, and curl -f takes that for success.
HEALTHCHECK_HEADER="X-Forwarded-Proto: https"
HEALTHCHECK_TIMEOUT=5
# Gunicorn can take a while to import and create the app on a small instance, so
# allow about a minute (20 attempts, 3 s apart) before declaring failure.
HEALTHCHECK_RETRIES=20
HEALTHCHECK_INTERVAL=3

DRY_RUN="${DRY_RUN:-0}"

run() {
    if [[ "$DRY_RUN" == "1" ]]; then
        echo "[DRY RUN] $*"
    else
        "$@"
    fi
}

# install_unit: put the committed gunicorn unit in place and let systemd re-read it. The
# restart that follows applies it. Returns non-zero when either command fails.
install_unit() {
    local unit="$APP_DIR/infrastructure/ec2/gunicorn-benmega.service"
    if [[ -f "$unit" ]]; then
        run sudo cp "$unit" "/etc/systemd/system/$SERVICE_NAME.service" &&
            run sudo systemctl daemon-reload
    else
        echo "WARNING: gunicorn unit not found in repository at $unit"
    fi
}

# rollback "<reason>": put the previous code, dependencies and pre-deploy database back,
# restart the service and fail the deploy.
rollback() {
    echo "CRITICAL: ${1:-Health check failed}. Rolling back to $PREVIOUS_COMMIT..."
    # Nothing may have the database open while it is replaced, and the old code must not
    # run on the new dependencies: stop the service before anything else is touched.
    run sudo systemctl stop "$SERVICE_NAME" || echo "WARNING: could not stop $SERVICE_NAME before rolling back."
    run git -C "$APP_DIR" reset --hard "$PREVIOUS_COMMIT"

    if [[ -f "$DB_BACKUP_FILE" ]]; then
        echo "Restoring database from backup at $DB_BACKUP_FILE..."
        # The database runs in WAL mode: next to it live the -wal and -shm files, which
        # belong to the file being replaced and must not be read together with the restored
        # one.
        run rm -f "$DB_FILE-wal" "$DB_FILE-shm"
        run cp "$DB_BACKUP_FILE" "$DB_FILE"
    else
        echo "WARNING: No DB backup found at $DB_BACKUP_FILE; skipping database restore."
    fi

    # The reset brought back the previous requirements file and unit.
    if [[ -f "$REQUIREMENTS_FILE" ]]; then
        echo "Reinstalling the previous Python dependencies..."
        run "${PIP_CMD[@]}" install -r "$REQUIREMENTS_FILE" || echo "WARNING: could not reinstall the previous dependencies."
    fi
    # The service is stopped: whatever happens to the unit, it has to be started again.
    install_unit || echo "WARNING: could not install the previous gunicorn unit."

    run sudo systemctl restart "$SERVICE_NAME"
    echo "Rollback complete. Check logs with: journalctl -u $SERVICE_NAME"
    exit 1
}

# -------------------------
# Preflight checks
# -------------------------
echo "Running preflight checks..."

# Abort if .env is missing — running without it uses insecure dev defaults
if [[ ! -f "$APP_DIR/backend/.env" ]]; then
    echo "ERROR: $APP_DIR/backend/.env not found."
    echo "Create it with FLASK_ENV, SECRET_KEY and DATABASE_URL before deploying."
    exit 1
fi

echo "Starting deploy..."

# -------------------------
# Code update
# -------------------------
cd "$APP_DIR"
echo "Updating code..."

# rollback() needs the TRUE previous commit to reset back to. deploy.yml moves the code to
# origin/deploy before it starts this script (so the script that runs is the new one) and
# passes the commit it replaced; a manual run does both steps here.
if [[ -n "${DEPLOY_PREVIOUS_COMMIT:-}" ]]; then
    PREVIOUS_COMMIT="$DEPLOY_PREVIOUS_COMMIT"
else
    PREVIOUS_COMMIT=$(git -C "$APP_DIR" rev-parse HEAD)
    run git fetch origin
    run git reset --hard origin/deploy
fi
echo "Previous commit: $PREVIOUS_COMMIT"

# -------------------------
# Dependency verification
# -------------------------
if [[ -f "$REQUIREMENTS_FILE" ]]; then
    echo "Updating Python dependencies..."
    run "${PIP_CMD[@]}" install -r "$REQUIREMENTS_FILE"
fi

# -------------------------
# Nginx configuration
# -------------------------
echo "Updating Nginx configuration..."

# API backend config (api-blossom.benmega.com)
if [[ -f "$APP_DIR/infrastructure/nginx/api-blossom.benmega.com.conf" ]]; then
    NGINX_LIVE="/etc/nginx/sites-available/benmega"
    NGINX_PREVIOUS=""
    if [[ -f "$NGINX_LIVE" ]]; then
        NGINX_PREVIOUS="$(mktemp)"
        run sudo cp "$NGINX_LIVE" "$NGINX_PREVIOUS"
    fi
    run sudo cp "$APP_DIR/infrastructure/nginx/api-blossom.benmega.com.conf" "$NGINX_LIVE"
    # Ensure the symlink is enabled
    if [[ ! -L "/etc/nginx/sites-enabled/benmega" ]]; then
        run sudo ln -s "$NGINX_LIVE" "/etc/nginx/sites-enabled/benmega"
    fi
    # A config that fails nginx -t must not stay in place: the next restart or reboot would not start nginx.
    if ! run sudo nginx -t; then
        if [[ -n "$NGINX_PREVIOUS" ]]; then
            run sudo cp "$NGINX_PREVIOUS" "$NGINX_LIVE"
        else
            run sudo rm -f "/etc/nginx/sites-enabled/benmega" "$NGINX_LIVE"
        fi
        rollback "Nginx configuration failed nginx -t"
    fi
    if [[ -n "$NGINX_PREVIOUS" ]]; then rm -f "$NGINX_PREVIOUS"; fi
else
    echo "WARNING: Nginx API configuration not found in repository at $APP_DIR/infrastructure/nginx/api-blossom.benmega.com.conf"
fi

# The React frontend (blossom.benmega.com) is not served from this host: the
# deploy-frontend.yml workflow builds it and publishes it to S3 + CloudFront.
run sudo systemctl reload nginx

# -------------------------
# DNS Update Script
# -------------------------
echo "Updating and executing DNS boot script..."
DNS_FAILED=0
if [[ -f "$APP_DIR/infrastructure/update-dns.sh" ]]; then
    run cp "$APP_DIR/infrastructure/update-dns.sh" "$HOME/update-dns.sh"
    run chmod +x "$HOME/update-dns.sh"
    # Execute immediately to update Route 53 to api-blossom.benmega.com. A failure here is no
    # fault of the release, so the deploy goes on and reports it at the end.
    run "$HOME/update-dns.sh" || DNS_FAILED=1
fi

# -------------------------
# Database backup
# -------------------------
if [[ -f "$DB_FILE" ]]; then
    echo "Backing up database..."
    run mkdir -p "$BACKUP_DIR"
    # Online backup: gunicorn is still serving, so a plain cp of the live file can be torn.
    # The online backup API also reads what is still in the WAL (-wal) file, which a plain
    # cp of the main file would miss.
    # If the backup API fails for any reason, fall back to cp so a backup always exists.
    if ! run "$PYTHON_BIN" -c "import sqlite3,sys; s=sqlite3.connect(sys.argv[1]); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close(); s.close()" "$DB_FILE" "$DB_BACKUP_FILE"; then
        echo "WARNING: SQLite online backup failed; falling back to a plain file copy (it can miss the newest writes, which may still be in the -wal file)."
        run cp "$DB_FILE" "$DB_BACKUP_FILE"
    fi
    echo "Backup stored at $DB_BACKUP_FILE"
fi

# -------------------------
# Migrations & Database Initialization
# -------------------------
# ARCHITECTURE NOTE — read before changing this section:
#
# Alembic is the single source of truth for schema management.
# We distinguish two cases:
#
#   FRESH INSTALL (no alembic_version table):
#     db.create_all() builds the schema directly from the current ORM models,
#     then we stamp to head so Alembic knows the DB is already current.
#     flask db upgrade is then a no-op.
#
#   EXISTING INSTALL (alembic_version table present):
#     Alembic owns the schema. flask db upgrade applies any pending migrations.
#     db.create_all() is NOT called — it would silently create tables that
#     migrations expect to be absent, causing every subsequent migration to fail.
#
# DO NOT add db.create_all() back here. If you need a new table, write an
# Alembic migration: cd backend && flask db migrate -m "description"
echo "Initializing/updating database..."
# A failing step must not leave new code on disk with the old database: run the block with
# set -e on inside it only, so that a failure ends the subshell and not the script, then
# roll back. (set -e is ignored inside a subshell that is part of an if or || list.)
set +e
(
    set -e
    cd "$APP_DIR/backend"
    # Ensure we run in production mode so it hits prod_users.db

    # The processes below load the whole app, which would otherwise start the
    # session cleanup scheduler. It belongs to gunicorn only; this export stays
    # inside this subshell, so the service restart below is unaffected.
    export SCHEDULER_ENABLED=0

    # Heal invalid integer values in last_daily_duck column before starting flask context
    echo "Healing any invalid/integer last_daily_duck values in SQLite database..."
    run "$PYTHON_BIN" -c "
import sqlite3, os
db_path = 'instance/prod_users.db'
if os.path.exists(db_path):
    conn = sqlite3.connect(db_path)
    c = conn.cursor()
    c.execute(\"SELECT name FROM sqlite_master WHERE type='table' AND name='users'\")
    if c.fetchone():
        c.execute(\"SELECT name FROM pragma_table_info('users') WHERE name='last_daily_duck'\")
        if c.fetchone():
            c.execute(\"UPDATE users SET last_daily_duck = last_daily_duck || '-01-01' WHERE typeof(last_daily_duck) = 'integer'\")
            if c.rowcount > 0:
                conn.commit()
                print(f'Healed {c.rowcount} users with invalid last_daily_duck values.')
    conn.close()
"

    echo "Bootstrapping database (fresh install check)..."
    run env FLASK_APP=main.py FLASK_ENV=production "$PYTHON_BIN" << 'PYEOF'
import os, sys
from main import app
from application.extensions import db
from sqlalchemy import inspect, text
from alembic.config import Config
from alembic import command

with app.app_context():
    inspector = inspect(db.engine)
    tables = inspector.get_table_names()

    if 'alembic_version' not in tables:
        # Fresh install: no Alembic tracking exists yet.
        # Create all tables from the current models and stamp to head.
        # flask db upgrade (below) will then be a no-op.
        print("Fresh install detected: creating schema from models...")
        db.create_all()

        migrations_dir = os.path.join(os.path.dirname(os.path.abspath('main.py')), 'migrations')
        alembic_cfg = Config(os.path.join(migrations_dir, 'alembic.ini'))
        alembic_cfg.set_main_option('script_location', migrations_dir)
        alembic_cfg.set_main_option('sqlalchemy.url', str(app.config['SQLALCHEMY_DATABASE_URI']))
        command.stamp(alembic_cfg, 'head')
        print("Schema created and stamped to head. Alembic is now the owner.")
    else:
        # Existing install: Alembic owns the schema.
        # Let flask db upgrade handle everything below.
        with db.engine.connect() as conn:
            current = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        print(f"Existing database detected (stamp: {current}). Alembic will apply pending migrations.")
PYEOF

    # Heal a dangling alembic stamp. If alembic_version points to a revision that no
    # longer exists in the codebase (a "ghost" left by deleted migrations), purge the
    # stamp so upgrade can run from base. Any other failure of flask db current aborts the
    # deploy (and so rolls it back) instead: replaying every migration on live data is wrong.
    echo "Checking alembic revision state..."
    if ! CURRENT_OUTPUT="$(run env FLASK_APP=main.py FLASK_ENV=production "$PYTHON_BIN" -m flask db current 2>&1)"; then
        if grep -q "Can't locate revision" <<< "$CURRENT_OUTPUT"; then
            echo "WARNING: alembic_version references a missing revision; purging dangling stamp..."
            run env FLASK_APP=main.py FLASK_ENV=production "$PYTHON_BIN" -m flask db stamp base --purge
        else
            echo "$CURRENT_OUTPUT"
            echo "ERROR: flask db current failed for a reason other than a missing revision."
            exit 1
        fi
    fi

    # Apply pending migrations.
    # On a fresh install this is a no-op (already stamped to head above).
    # On an existing install this applies any outstanding revisions.
    # set -e means a failed migration ends this block and the deploy is rolled back —
    # we never restart the service on a schema that doesn't match the code.
    echo "Applying migrations..."
    run env FLASK_APP=main.py FLASK_ENV=production "$PYTHON_BIN" -m flask db upgrade

    # The migrations must leave the database matching the models: 'flask db check' exits
    # non-zero when Alembic still finds a difference (a model changed without its
    # migration, or a migration that does not do what the model says). The service has not
    # been restarted yet, so the rollback only has to put the code and the database back.
    echo "Checking that the migrated schema matches the models..."
    if ! run env FLASK_APP=main.py FLASK_ENV=production "$PYTHON_BIN" -m flask db check; then
        echo "ERROR: the migrations do not leave the database matching the models."
        exit 1
    fi

    echo "Running standard data seeds (projects, challenges, instances)..."
    run env FLASK_APP=main.py FLASK_ENV=production "$PYTHON_BIN" -m flask seed

    echo "Forcefully updating ben to admin using sqlite3..."
    run sqlite3 /home/ubuntu/classroom-chat/backend/instance/prod_users.db "UPDATE users SET role='admin' WHERE LOWER(username)='ben';"
)
DB_STATUS=$?
set -e
if [[ "$DB_STATUS" -ne 0 ]]; then
    rollback "Database update failed (exit status $DB_STATUS)"
fi

# -------------------------
# Service restart
# -------------------------
# The database is already upgraded here, so a failure must roll back and not just stop.
echo "Installing the gunicorn unit..."
install_unit || rollback "Installing the gunicorn unit failed"
echo "Restarting service..."
run sudo systemctl restart "$SERVICE_NAME" || rollback "Service restart failed"

# -------------------------
# Health check & Automated Rollback
# -------------------------
echo "Waiting for health check..."

ATTEMPT=1
# curl -f makes any HTTP status of 400 or more a failure, so the 503 that /server/health
# answers for an unreachable database or a schema that is not at the migration head
# counts like a connection error.
until curl -fsS -H "$HEALTHCHECK_HEADER" --max-time "$HEALTHCHECK_TIMEOUT" "$HEALTHCHECK_URL" > /dev/null; do
    if [[ "$ATTEMPT" -ge "$HEALTHCHECK_RETRIES" ]]; then
        # A 503 body names the failing check: show it before the deploy is undone.
        echo "Last health check response:"
        curl -sS -H "$HEALTHCHECK_HEADER" --max-time "$HEALTHCHECK_TIMEOUT" "$HEALTHCHECK_URL" || true
        echo
        rollback "Health check failed"
    fi

    echo "Attempt $ATTEMPT/$HEALTHCHECK_RETRIES failed. Retrying..."
    ATTEMPT=$((ATTEMPT + 1))
    sleep "$HEALTHCHECK_INTERVAL"
done

if [[ "$DNS_FAILED" -ne 0 ]]; then
    echo "ERROR: the release is deployed and healthy, but the DNS update failed. See the error above and run $HOME/update-dns.sh again."
    exit 1
fi

echo "Health check passed. Deploy successful!"