"""Keep the deploy files in step with the app.

deploy.sh, the deploy workflows and the nginx config run on the production host
or in GitHub Actions, so CI cannot execute them. These checks read them as text
and pin the properties that have gone wrong before.
"""

import os
import re
import shutil
import subprocess
import textwrap
from pathlib import Path
from unittest.mock import patch

import pytest
from application import create_app
from application.config import ProductionConfig
from application.extensions import db, scheduler, socketio
from application.routes.server_info_routes import VERSION_TABLE, migration_heads
from sqlalchemy import text

REPO_ROOT = Path(__file__).resolve().parents[2]
DEPLOY_SH = REPO_ROOT / "deploy.sh"
DEPLOY_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "deploy.yml"
FRONTEND_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "deploy-frontend.yml"
GUNICORN_UNIT = REPO_ROOT / "infrastructure" / "ec2" / "gunicorn-benmega.service"
NGINX_DIR = REPO_ROOT / "infrastructure" / "nginx"
NGINX_API_CONF = NGINX_DIR / "api-blossom.benmega.com.conf"
TRANSCRIBER_DIR = REPO_ROOT / "infrastructure" / "lambda_transcriber"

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
    # A failed check ends the database block, and a failed block undoes the deploy (code
    # and database) instead of leaving it half done
    failure_branch = script[check : script.index("    fi", check)]
    assert re.search(r"^\s+exit 1$", failure_branch, re.MULTILINE)
    after_block = script[script.index('DB_STATUS=$?') : service_restart]
    assert re.search(r'^\s+rollback "Database update failed', after_block, re.MULTILINE)


def test_deploy_sh_rolls_back_when_any_database_step_fails():
    """A failing migration or seed must not leave new code on disk with the old database."""
    script = _text(DEPLOY_SH)
    block = script[script.index('echo "Initializing/updating database..."') : script.index("DB_STATUS=$?")]

    # set -e is off around the subshell and on inside it, so the exit status reaches the script
    assert block.index("set +e") < block.index("(\n    set -e\n")
    assert 'rollback "' not in block  # the block fails; the script rolls back
    assert script.index("set -e", script.index("DB_STATUS=$?")) < script.index("rollback \"Database update failed")


def test_deploy_sh_rollback_clears_the_wal_files_of_the_database_it_replaces():
    """The database runs in WAL mode: a restored file must not be read with the old -wal and -shm."""
    script = _text(DEPLOY_SH)
    rollback = script[script.index("rollback() {") : script.index("# Preflight checks")]

    stop = rollback.index('systemctl stop "$SERVICE_NAME"')
    sidecars = rollback.index('rm -f "$DB_FILE-wal" "$DB_FILE-shm"')
    restore = rollback.index('cp "$DB_BACKUP_FILE" "$DB_FILE"')
    restart = rollback.index('systemctl restart "$SERVICE_NAME"')

    assert stop < sidecars < restore < restart


def test_deploy_sh_rollback_stops_the_service_first_and_reinstalls_the_previous_dependencies():
    script = _text(DEPLOY_SH)
    rollback = script[script.index("rollback() {") : script.index("# Preflight checks")]

    stop = rollback.index('systemctl stop "$SERVICE_NAME"')
    reset = rollback.index('reset --hard "$PREVIOUS_COMMIT"')
    restore = rollback.index('cp "$DB_BACKUP_FILE" "$DB_FILE"')
    reinstall = rollback.index('install -r "$REQUIREMENTS_FILE"')
    restart = rollback.index('systemctl restart "$SERVICE_NAME"')

    # The stop is unconditional: it does not depend on a database backup existing.
    assert stop < reset < restore < reinstall < restart
    assert rollback.index("install_unit ||") < restart


def test_deploy_sh_installs_the_gunicorn_unit_before_the_restart():
    script = _text(DEPLOY_SH)
    main = script[script.index("# Preflight checks") :]

    assert "gunicorn-benmega.service" in script
    assert main.index("install_unit ||") < main.index('systemctl restart "$SERVICE_NAME"')


def test_deploy_sh_tests_the_nginx_config_before_it_reloads_nginx():
    """A config that fails nginx -t must be put back, not left for the next restart."""
    script = _text(DEPLOY_SH)

    copy = script.index('"$NGINX_LIVE"\n    # Ensure the symlink')
    test = script.index("sudo nginx -t")
    restore = script.index('cp "$NGINX_PREVIOUS" "$NGINX_LIVE"')
    reload = script.index("systemctl reload nginx")

    assert copy < test < restore < reload


def test_deploy_sh_purges_the_alembic_stamp_only_for_a_missing_revision():
    script = _text(DEPLOY_SH)

    check = script.index("-m flask db current")
    purge = script.index("stamp base --purge")
    upgrade = script.index("-m flask db upgrade")

    assert "Can't locate revision" in script[check:purge]
    assert "exit 1" in script[purge:upgrade]


@pytest.mark.skipif(not GUNICORN_UNIT.exists(), reason="gunicorn unit is not present")
def test_gunicorn_binds_to_loopback_only():
    """nginx on the same host is the only client; the port must not be reachable from outside."""
    unit = _text(GUNICORN_UNIT)

    assert "-b 127.0.0.1:8000" in unit
    assert "0.0.0.0" not in unit


def test_a_stop_of_the_server_sends_the_waiting_news_while_it_still_serves():
    unit = _text(GUNICORN_UNIT)

    # systemd stops units in the reverse of their start order: this one before nginx
    assert re.search(r"^After=.*\bnginx\.service\b", unit, re.M)
    flush = "/home/ubuntu/classroom-chat/venv/bin/flask --app main push-flush"
    # Not after a crash: the restart would wait for phones that nobody answers
    assert f"""\nExecStop=/bin/sh -c '[ -z "$$MAINPID" ] || exec {flush}'\n""" in unit


@pytest.mark.skipif(not DEPLOY_WORKFLOW.exists(), reason="deploy workflow is not present")
def test_the_deploy_passes_the_firebase_key_into_the_env_file():
    workflow = _text(DEPLOY_WORKFLOW)

    assert "DOTENV_FIREBASE_SERVICE_ACCOUNT_B64: ${{ secrets.FIREBASE_SERVICE_ACCOUNT_B64 }}" in workflow
    assert re.search(r"for name in [^;]*\bFIREBASE_SERVICE_ACCOUNT_B64\b[^;]*; do", _ssh_script())


@pytest.mark.skipif(not DEPLOY_WORKFLOW.exists(), reason="deploy workflow is not present")
def test_deploy_workflow_updates_the_code_before_it_runs_deploy_sh():
    """Otherwise deploy.sh would run the previous deploy's copy of itself."""
    workflow = _text(DEPLOY_WORKFLOW)
    script = _text(DEPLOY_SH)

    previous = workflow.index("DEPLOY_PREVIOUS_COMMIT=")
    reset = workflow.index("git reset --hard origin/deploy")
    run_script = workflow.rindex('"$APP_DIR/deploy.sh"')

    assert previous < reset < run_script
    assert "set -e" in workflow[:previous]
    # deploy.sh takes the commit from the workflow and only updates the code itself when run by hand
    assert 'PREVIOUS_COMMIT="$DEPLOY_PREVIOUS_COMMIT"' in script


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


def _health_requests():
    """The URL and headers of each curl call deploy.sh makes to the health check."""
    script = _text(DEPLOY_SH)
    values = dict(re.findall(r'^(HEALTHCHECK_\w+)="(.+)"$', script, re.MULTILINE))
    return [
        (values["HEALTHCHECK_URL"], dict(values[name].split(": ") for name in re.findall(r'-H "\$(\w+)"', call)))
        for call in re.findall(r'curl .*"\$HEALTHCHECK_URL"', script)
    ]


def test_deploy_sh_health_gate_gets_the_health_check_and_not_the_redirect_to_https():
    """Production redirects plain HTTP to https before a route runs, and curl -f takes a 302 for success."""
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        with patch.dict(os.environ, {"FLASK_ENV": "production"}):
            app = create_app(ProductionConfig)
    client = app.test_client()
    requests = _health_requests()

    def answers():
        return [client.get(url, headers=headers).status_code for url, headers in requests]

    assert len(requests) == 2  # the gate, and the call that prints the last answer
    assert client.get(requests[0][0]).status_code == 302
    # The database is empty, so the migrations check fails
    assert answers() == [503, 503]

    with app.app_context():
        db.session.execute(text(f"CREATE TABLE {VERSION_TABLE} (version_num VARCHAR(32) NOT NULL PRIMARY KEY)"))
        for head in migration_heads():
            db.session.execute(text(f"INSERT INTO {VERSION_TABLE} VALUES (:head)"), {"head": head})
        db.session.commit()
    assert answers() == [200, 200]


def test_deploy_sh_finishes_the_release_and_then_fails_when_the_dns_update_fails():
    """Stopping at the DNS step would leave new code on disk under the old service."""
    script = _text(DEPLOY_SH)

    update = script.index('run "$HOME/update-dns.sh" || DNS_FAILED=1')
    health_gate = script.index("until curl")
    report = script.index('if [[ "$DNS_FAILED" -ne 0 ]]; then')

    assert update < health_gate < report
    assert re.search(r"^\s+exit 1$", script[report : script.index("Deploy successful")], re.MULTILINE)


@pytest.mark.parametrize("record_change_fails", [False, True])
def test_update_dns_moves_the_health_check_only_after_the_record(tmp_path, record_change_fails):
    bash = shutil.which("bash")
    # Windows' System32 bash.exe starts WSL, which does not see this directory the same way.
    if bash is None or "system32" in bash.lower():
        pytest.skip("a POSIX bash is needed to run the script")
    script = _text(REPO_ROOT / "infrastructure" / "update-dns.sh")
    script = script.replace("/usr/local/bin/aws", "aws").replace("/tmp/", "./")
    stubs = (
        "curl() { echo 192.0.2.1; }\n"
        f'aws() {{ echo "$2" >> calls; [ "$2" != change-resource-record-sets ] || return {int(record_change_fails)}; }}\n'
    )

    result = subprocess.run([bash, "-c", stubs + script], cwd=tmp_path, check=False)

    calls = (tmp_path / "calls").read_text(encoding="utf-8").split()
    if record_change_fails:
        assert result.returncode != 0
        assert calls == ["change-resource-record-sets"]
    else:
        assert result.returncode == 0
        assert calls == ["change-resource-record-sets", "update-health-check"]


@pytest.mark.skipif(not DEPLOY_WORKFLOW.exists(), reason="deploy workflow is not present")
def test_deploy_workflow_restricts_the_env_file_before_writing_secrets():
    """backend/.env holds the production secrets: owner-only, set before they are written."""
    workflow = _text(DEPLOY_WORKFLOW)

    restrict = workflow.index('chmod 600 "$ENV_FILE"')
    write = workflow.index('} > "$ENV_FILE"')

    assert restrict < write
    assert '> "$APP_DIR/backend/.env"' not in workflow


def _ssh_script():
    """The shell script deploy.yml runs on the server."""
    block = _text(DEPLOY_WORKFLOW).split("          script: |\n", 1)[1]
    return textwrap.dedent(block)


@pytest.mark.skipif(not DEPLOY_WORKFLOW.exists(), reason="deploy workflow is not present")
def test_deploy_workflow_never_splices_a_secret_into_the_script():
    """A quote in a spliced secret breaks the script or silently changes the value."""
    workflow = _text(DEPLOY_WORKFLOW)
    passed = re.search(r"^          envs: (\S+)$", workflow, re.M).group(1).split(",")
    declared = re.findall(r"^          (DEPLOY_SHA|DOTENV_\w+): \$\{\{", workflow, re.M)

    assert "${{" not in _ssh_script()
    assert passed == declared


@pytest.mark.skipif(not DEPLOY_WORKFLOW.exists(), reason="deploy workflow is not present")
def test_deploy_workflow_deploys_only_the_tested_commit():
    script = _ssh_script()

    check = script.index('"$(git rev-parse origin/deploy)" != "$DEPLOY_SHA"')
    assert script.index("git fetch origin") < check < script.index("git reset --hard origin/deploy")
    assert "DEPLOY_SHA: ${{ github.sha }}" in _text(DEPLOY_WORKFLOW)


@pytest.mark.skipif(not DEPLOY_WORKFLOW.exists(), reason="deploy workflow is not present")
def test_deploy_workflow_writes_secrets_verbatim_and_leaves_empty_ones_out(tmp_path):
    bash = shutil.which("bash")
    # Windows' System32 bash.exe starts WSL, which does not take these variables.
    if bash is None or "system32" in bash.lower():
        pytest.skip("a POSIX bash is needed to run the workflow's shell")
    script = _ssh_script()
    block = script[script.index('ENV_FILE="$APP_DIR/backend/.env"') : script.index("# Execute the deployment script")]
    (tmp_path / "backend").mkdir()
    env = {k: v for k, v in os.environ.items() if not k.startswith("DOTENV_")}
    env.update(DOTENV_SECRET_KEY="a'b'c $(x) `y` \"z\"", DOTENV_ADMIN_PASSWORD="it's", DOTENV_SES_SENDER_EMAIL="")

    subprocess.run([bash, "-e", "-c", f"APP_DIR=.\n{block}"], cwd=tmp_path, env=env, check=True)

    written = (tmp_path / "backend" / ".env").read_text(encoding="utf-8").splitlines()
    assert written[0] == "FLASK_ENV=production"
    assert written[2:] == ["SECRET_KEY=a'b'c $(x) `y` \"z\"", "ADMIN_PASSWORD=it's"]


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


@pytest.mark.skipif(not FRONTEND_WORKFLOW.exists(), reason="frontend deploy workflow is not present")
def test_frontend_deploy_deletes_old_files_only_after_the_invalidation():
    """A cached index.html still loads the previous build's chunks until CloudFront forgets it."""
    workflow = _text(FRONTEND_WORKFLOW)

    upload = workflow.index("aws s3 sync")
    index = workflow.index("index.html --cache-control no-cache")
    invalidate = workflow.index("create-invalidation")
    wait = workflow.index("wait invalidation-completed")
    delete = workflow.index("--delete")

    assert upload < index < invalidate < wait < delete
    assert workflow.count("--delete") == 1


def test_the_parent_user_pool_survives_a_stack_delete_or_replacement():
    """The pool holds every parent account, and CloudFormation deletes a resource by default."""
    template = _text(REPO_ROOT / "infrastructure" / "cognito.yml")
    pool = template[template.index("  UserPool:\n") : template.index("  UserPoolClient:\n")]

    assert "\n    DeletionPolicy: Retain\n" in pool
    assert "\n    UpdateReplacePolicy: Retain\n" in pool
    assert "\n      DeletionProtection: ACTIVE\n" in pool


@pytest.mark.parametrize("folder_exists", [False, True])
def test_preflight_image_check_fails_when_the_image_folder_is_missing(tmp_path, folder_exists):
    powershell = shutil.which("pwsh") or shutil.which("powershell")
    if powershell is None:
        pytest.skip("PowerShell is needed to run the preflight's image check")
    script = _text(REPO_ROOT / "scripts" / "preflight.ps1")
    check = script[script.index("$imageSizeIsFatal") : script.index("# END-TO-END TESTS")]
    if folder_exists:
        (tmp_path / "public" / "images").mkdir(parents=True)

    result = subprocess.run(
        [powershell, "-NoProfile", "-NonInteractive", "-Command", f'$ErrorActionPreference = "Stop"\n{check}'],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=False,
    )

    assert (result.returncode == 0) == folder_exists
    assert ("No image over 1 MB" in result.stdout) == folder_exists


def test_the_transcriber_image_pins_what_it_downloads():
    """ffmpeg by digest, torch and every requirement by exact version."""
    dockerfile = _text(TRANSCRIBER_DIR / "Dockerfile")

    assert re.search(r"^FROM mwader/static-ffmpeg:\S+@sha256:[0-9a-f]{64} AS ffmpeg$", dockerfile, re.MULTILINE)
    assert "wget" not in dockerfile and "curl" not in dockerfile
    assert re.search(r"pip install torch==[\d.]+ ", dockerfile)

    requirements = _text(TRANSCRIBER_DIR / "requirements.txt").split()
    assert requirements and all("==" in line for line in requirements)
