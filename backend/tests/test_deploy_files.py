"""Keep the deploy files in step with the app.

deploy.sh, the deploy workflows and the nginx config run on the production host
or in GitHub Actions, so CI cannot execute them. These checks read them as text
and pin the properties that have gone wrong before.
"""

import re
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
DEPLOY_SH = REPO_ROOT / "deploy.sh"
DEPLOY_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "deploy.yml"
NGINX_DIR = REPO_ROOT / "infrastructure" / "nginx"
NGINX_API_CONF = NGINX_DIR / "api-blossom.benmega.com.conf"

pytestmark = pytest.mark.skipif(
    not DEPLOY_SH.exists(), reason="repository deploy files are not present"
)


def _text(path):
    return path.read_text(encoding="utf-8").replace("\r\n", "\n")


def test_deploy_sh_does_not_build_or_host_the_frontend():
    """The SPA is built by deploy-frontend.yml and served from S3 + CloudFront only."""
    script = _text(DEPLOY_SH)

    assert "npm " not in script
    assert "blossom-frontend" not in script
    assert "nginx/blossom.benmega.com.conf" not in script
    assert not (NGINX_DIR / "blossom.benmega.com.conf").exists()
    # The API site is still installed on every deploy.
    assert "api-blossom.benmega.com.conf" in script


def test_deploy_sh_keeps_its_app_processes_from_starting_the_scheduler():
    """The bootstrap and seed processes load the whole app: only gunicorn may run the cleanup job."""
    script = _text(DEPLOY_SH)

    export = script.index("export SCHEDULER_ENABLED=0")
    first_app_process = script.index("from main import app")
    seed = script.index("-m flask seed")
    service_restart = script.rindex('systemctl restart "$SERVICE_NAME"')

    assert export < first_app_process < seed < service_restart
    # The export lives in the database subshell, which is closed before the restart.
    assert "\n)\n" in script[seed:service_restart]


def test_deploy_sh_checks_the_migrated_schema_before_it_restarts_the_service():
    """'flask db check' fails when the migrations leave the database different from the models."""
    script = _text(DEPLOY_SH)

    upgrade = script.index("-m flask db upgrade")
    check = script.index("-m flask db check")
    seed = script.index("-m flask seed")
    service_restart = script.rindex('systemctl restart "$SERVICE_NAME"')

    assert upgrade < check < seed < service_restart
    # A failed check undoes the deploy (code and database) instead of leaving it half done
    failure_branch = script[check : script.index("    fi", check)]
    assert "rollback " in failure_branch


def test_deploy_sh_rollback_clears_the_wal_files_of_the_database_it_replaces():
    """The database runs in WAL mode: a restored file must not be read with the old -wal and -shm."""
    script = _text(DEPLOY_SH)
    rollback = script[script.index("rollback() {") : script.index("# Preflight checks")]

    stop = rollback.index('systemctl stop "$SERVICE_NAME"')
    sidecars = rollback.index('rm -f "$DB_FILE-wal" "$DB_FILE-shm"')
    restore = rollback.index('cp "$DB_BACKUP_FILE" "$DB_FILE"')
    restart = rollback.index('systemctl restart "$SERVICE_NAME"')

    assert stop < sidecars < restore < restart


def test_deploy_sh_backs_the_database_up_with_the_online_backup_api():
    """A plain cp of a WAL-mode database misses what is still in the -wal file."""
    script = _text(DEPLOY_SH)
    backup = script[script.index("# Database backup") : script.index("# Migrations & Database Initialization")]

    assert "s.backup(d)" in backup
    # cp is only the fallback for a failed backup
    assert backup.index("s.backup(d)") < backup.index('run cp "$DB_FILE"')


def test_deploy_sh_health_gate_treats_an_http_error_as_a_failure():
    """/server/health answers 503 for a broken schema: curl -f turns that into a failed attempt."""
    script = _text(DEPLOY_SH)
    gate = script[script.index("until curl") : script.index("Health check passed")]

    assert "until curl -fsS" in gate
    assert 'rollback "Health check failed"' in gate


@pytest.mark.skipif(not DEPLOY_WORKFLOW.exists(), reason="deploy workflow is not present")
def test_deploy_workflow_restricts_the_env_file_before_writing_secrets():
    """backend/.env holds the production secrets: owner-only, set before they are written."""
    workflow = _text(DEPLOY_WORKFLOW)

    restrict = workflow.index('chmod 600 "$ENV_FILE"')
    write = workflow.index('} > "$ENV_FILE"')

    assert restrict < write
    assert '> "$APP_DIR/backend/.env"' not in workflow


@pytest.mark.skipif(not NGINX_API_CONF.exists(), reason="nginx config is not present")
def test_nginx_allows_large_bodies_only_on_the_video_upload_urls(app):
    """A 2 GB server-wide limit lets anyone make nginx spool 2 GB to disk before Flask can refuse it."""
    conf = _text(NGINX_API_CONF)
    server = conf[conf.index("listen 443") :]

    limits = re.findall(r"client_max_body_size\s+(\S+);", server)
    assert limits[0] == "26m"
    assert limits[1:] == ["2048M"]

    large = re.search(r"location ~ (\S+) \{(.*?)\n    \}", server, re.S)
    assert large and "client_max_body_size 2048M" in large.group(2)
    assert "proxy_request_buffering off" in large.group(2)
    # It comes first: the first matching regex location wins.
    assert server.index(large.group(0)) < server.index("# Backend API Proxy")

    urls = {
        rule.rule.replace("<int:project_id>", "1")
        for rule in app.url_map.iter_rules()
        if rule.endpoint in app.config["LARGE_UPLOAD_ENDPOINTS"]
    }
    pattern = re.compile(large.group(1))
    assert urls
    assert all(pattern.match(url) for url in urls), urls
    assert not pattern.match("/user/login")


@pytest.mark.skipif(not NGINX_API_CONF.exists(), reason="nginx config is not present")
def test_nginx_proxies_exactly_the_url_prefixes_the_app_serves(app):
    """A prefix missing from nginx never reaches Flask; a stale one proxies a path nothing serves."""
    match = re.search(r"location ~ \^/\(([^)]*)\)\(/\|\$\)", _text(NGINX_API_CONF))
    assert match, "API proxy location not found in the nginx config"
    proxied = set(match.group(1).split("|"))

    served = {rule.rule.strip("/").split("/")[0] for rule in app.url_map.iter_rules()}
    # Not proxied on purpose: the root and the SPA catch-all (the frontend is on
    # S3), Flask's own /static, and /dev-login (development only).
    served -= {"", "<path:path>", "static", "dev-login"}

    assert proxied == served
