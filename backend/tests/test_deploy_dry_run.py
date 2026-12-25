"""Run deploy.sh itself against a temporary directory.

sudo, git, curl, sqlite3 and the venv's Python are stand-ins that only record their
calls, so nothing outside the directory is touched.
"""

import os
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
DEPLOY_SH = REPO_ROOT / "deploy.sh"

# A call whose text matches $FAIL_ON fails the first time only, so that the same call
# made again by the rollback succeeds.
STUBS = r"""
record() {
    echo "$*" >> "$HOME/calls"
    if [[ -n "${FAIL_ON:-}" && "$*" == *"$FAIL_ON"* && ! -e "$HOME/failed" ]]; then
        touch "$HOME/failed"
        return 1
    fi
}
sudo() { record sudo "$@"; }
git() { record git "$@"; }
curl() { record curl; }
sqlite3() { record sqlite3; }
"""

PYTHON_STUB = r"""#!/usr/bin/env bash
if [[ "$1" == "-c" && "$2" == *"s.backup(d)"* ]]; then cp "$3" "$4"; fi
if [[ "$*" == "-m flask db upgrade" ]]; then echo upgraded > "$HOME/classroom-chat/backend/instance/prod_users.db"; fi
echo "python ${1} ${2:-} ${3:-} ${4:-}" >> "$HOME/calls"
"""

pytestmark = pytest.mark.skipif(not DEPLOY_SH.exists(), reason="repository deploy files are not present")


def _deploy(home, fail_on="", stubs=""):
    bash = shutil.which("bash")
    # Windows' System32 bash.exe starts WSL, which does not see this directory the same way.
    if bash is None or "system32" in bash.lower():
        pytest.skip("a POSIX bash is needed to run the script")

    app = home / "classroom-chat"
    for name, content in {
        "backend/.env": "",
        "backend/requirements.txt": "",
        "backend/instance/prod_users.db": "before\n",
        "infrastructure/ec2/gunicorn-benmega.service": "",
        "venv/bin/python3": PYTHON_STUB,
    }.items():
        path = app / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8", newline="\n")
    (app / "venv/bin/python3").chmod(0o755)

    script = DEPLOY_SH.read_text(encoding="utf-8").replace("\r\n", "\n")
    (home / "deploy.sh").write_text(STUBS + stubs + script, encoding="utf-8", newline="\n")
    env = dict(os.environ, HOME=home.as_posix(), FAIL_ON=fail_on, DEPLOY_PREVIOUS_COMMIT="abc123", DRY_RUN="0")
    result = subprocess.run(
        [bash, "deploy.sh"], cwd=home, env=env, capture_output=True, text=True, timeout=60, check=False
    )
    calls = (home / "calls").read_text(encoding="utf-8").splitlines()
    database = (app / "backend/instance/prod_users.db").read_text(encoding="utf-8")
    return result, calls, database


def _index(calls, fragment):
    return next(i for i, call in enumerate(calls) if fragment in call)


def test_a_clean_deploy_keeps_the_upgraded_database(tmp_path):
    result, calls, database = _deploy(tmp_path)

    assert result.returncode == 0, result.stdout + result.stderr
    assert database == "upgraded\n"
    assert not any("reset --hard" in call for call in calls)


@pytest.mark.parametrize(
    "fail_on",
    [
        "gunicorn-benmega.service /etc/systemd",
        "sudo systemctl daemon-reload",
        "sudo systemctl restart",
    ],
)
def test_a_failure_after_the_upgrade_restores_the_database_and_the_service(tmp_path, fail_on):
    result, calls, database = _deploy(tmp_path, fail_on)

    assert result.returncode == 1, result.stdout + result.stderr
    assert database == "before\n"
    stop = _index(calls, "systemctl stop")
    assert stop < _index(calls, "reset --hard abc123")
    assert any("systemctl restart" in call for call in calls[stop:])


def test_the_rollback_restarts_the_service_when_it_cannot_install_the_unit(tmp_path):
    # The health check fails, and from the rollback's stop on so does daemon-reload
    stubs = """
curl() { return 1; }
sleep() { :; }
sudo() {
    record sudo "$@"
    if [[ "$*" == *daemon-reload* ]] && grep -q "systemctl stop" "$HOME/calls"; then return 1; fi
}
"""
    result, calls, database = _deploy(tmp_path, stubs=stubs)

    assert result.returncode == 1, result.stdout + result.stderr
    assert database == "before\n"
    assert any("systemctl restart" in call for call in calls[_index(calls, "systemctl stop") :])
