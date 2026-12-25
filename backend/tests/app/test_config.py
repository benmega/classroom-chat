"""
Unit tests for application/config.py and the environment handling in main.py.
"""

import ast
import errno
import importlib.util
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from application.config import (
    BOOKMARKLET_ORIGINS,
    DEFAULT_DEV_CORS_ORIGINS,
    DEFAULT_PROD_CORS_ORIGINS,
    DEV_SECRET_KEY_FILE,
    Config,
    cors_origins_from_env,
    dev_secret_key,
    split_csv,
)

BACKEND_DIR = Path(__file__).resolve().parents[2]
CONFIG_PATH = BACKEND_DIR / "application" / "config.py"
MAIN_PATH = BACKEND_DIR / "main.py"

CONFIGURABLE_ENV_VARS = (
    "AWS_REGION",
    "CORS_ORIGINS",
    "S3_NOTES_BUCKET",
    "S3_UPLOAD_BUCKET",
    "SOCKETIO_ASYNC_MODE",
)


@pytest.fixture
def load_config(monkeypatch):
    """Import a fresh copy of application/config.py under the current environment, ignoring any .env file."""
    for name in CONFIGURABLE_ENV_VARS:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr("dotenv.load_dotenv", lambda *args, **kwargs: False)

    def _load(path=CONFIG_PATH):
        spec = importlib.util.spec_from_file_location("application_config_under_test", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    return _load


# ---- CORS origins ----------------------------------------------------------


def test_split_csv_strips_whitespace_and_drops_empty_entries():
    assert split_csv("https://a.example, https://b.example ,,  ,https://c.example") == [
        "https://a.example",
        "https://b.example",
        "https://c.example",
    ]
    assert split_csv("") == []
    assert split_csv(" , ") == []


def test_cors_origins_from_env_uses_the_stripped_override(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", " https://a.example , https://b.example ,")

    assert cors_origins_from_env(DEFAULT_PROD_CORS_ORIGINS) == ["https://a.example", "https://b.example"]


@pytest.mark.parametrize("value", [None, "", " , "])
def test_cors_origins_from_env_falls_back_to_a_copy_of_the_defaults(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("CORS_ORIGINS", raising=False)
    else:
        monkeypatch.setenv("CORS_ORIGINS", value)

    origins = cors_origins_from_env(DEFAULT_PROD_CORS_ORIGINS)

    assert origins == DEFAULT_PROD_CORS_ORIGINS
    assert origins is not DEFAULT_PROD_CORS_ORIGINS


def test_production_config_cors_origins(load_config, monkeypatch):
    assert load_config().ProductionConfig.CORS_ORIGINS == DEFAULT_PROD_CORS_ORIGINS

    monkeypatch.setenv("CORS_ORIGINS", "https://a.example , https://b.example")
    assert load_config().ProductionConfig.CORS_ORIGINS == ["https://a.example", "https://b.example"]


# ---- Production secrets ----------------------------------------------------

REAL_SECRETS = {
    "SECRET_KEY": "k" * 64,
    "WEBHOOK_SECRET": "w" * 38,
}


@pytest.fixture
def production_env(monkeypatch):
    monkeypatch.setenv("FLASK_ENV", "production")
    for name, value in REAL_SECRETS.items():
        monkeypatch.setenv(name, value)


def test_production_accepts_real_secrets(load_config, production_env):
    config = load_config().Config
    assert REAL_SECRETS["SECRET_KEY"] == config.SECRET_KEY


@pytest.mark.parametrize("name", sorted(REAL_SECRETS))
@pytest.mark.parametrize("value", ["change_me", "ChangeMe", " 'admin' ", "your-secret-key", "dev-secret-key-change-me"])
def test_production_rejects_placeholder_secrets(load_config, production_env, monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    with pytest.raises(RuntimeError, match=f"{name} is set to a placeholder") as excinfo:
        load_config()
    assert value.strip() not in str(excinfo.value)


def test_production_allows_an_unset_webhook_secret(load_config, production_env, monkeypatch):
    monkeypatch.delenv("WEBHOOK_SECRET")
    load_config()


@pytest.mark.parametrize("value", [None, "", "prod", "Staging"])
def test_unset_or_unknown_flask_env_is_production(load_config, monkeypatch, value):
    monkeypatch.delenv("FLASK_ENV", raising=False)
    if value is not None:
        monkeypatch.setenv("FLASK_ENV", value)
    monkeypatch.delenv("SECRET_KEY", raising=False)

    with pytest.raises(RuntimeError, match="SECRET_KEY must be set"):
        load_config()


@pytest.mark.parametrize(
    ("value", "expected"),
    [(None, "production"), ("", "production"), ("DEVELOPMENT", "development"), (" testing ", "testing"), ("production", "production"), ("x", "production")],
)
def test_flask_env_names_only_explicit_non_production_environments(load_config, monkeypatch, value, expected):
    monkeypatch.setenv("SECRET_KEY", "k" * 64)
    monkeypatch.delenv("FLASK_ENV", raising=False)
    if value is not None:
        monkeypatch.setenv("FLASK_ENV", value)

    assert load_config().flask_env() == expected


def test_development_allows_placeholder_secrets(load_config, monkeypatch):
    monkeypatch.setenv("FLASK_ENV", "development")
    monkeypatch.setenv("SECRET_KEY", "change_me")
    assert load_config().Config.SECRET_KEY == "change_me"


# ---- Development signing key ------------------------------------------------


@pytest.fixture
def checkout(load_config, monkeypatch, tmp_path):
    """A throwaway checkout in development without SECRET_KEY, so no test touches the real key file.

    ``start()`` evaluates its config.py, which is what every start of the app does.
    """
    monkeypatch.setenv("FLASK_ENV", "development")
    monkeypatch.delenv("SECRET_KEY", raising=False)
    (tmp_path / "application").mkdir()
    config_path = shutil.copy(CONFIG_PATH, tmp_path / "application")
    return SimpleNamespace(
        start=lambda: load_config(config_path), key_file=tmp_path / "instance" / "dev_secret_key"
    )


def is_random_key(key):
    return re.fullmatch("[0-9a-f]{64}", key) is not None


def test_development_makes_a_random_key_once_and_keeps_it(checkout, caplog):
    key = checkout.start().Config.SECRET_KEY
    after_restart = checkout.start().DevelopmentConfig.SECRET_KEY

    assert is_random_key(key)
    assert after_restart == key
    assert checkout.key_file.read_text() == key
    assert os.listdir(checkout.key_file.parent) == ["dev_secret_key"]
    assert not caplog.records


def test_each_checkout_has_a_key_of_its_own(tmp_path):
    assert dev_secret_key(tmp_path / "one" / "key") != dev_secret_key(tmp_path / "two" / "key")


@pytest.mark.skipif(os.name == "nt", reason="Windows has no such permission bits")
def test_only_its_owner_may_read_the_key_file(checkout):
    checkout.start()
    assert checkout.key_file.stat().st_mode & 0o077 == 0


def test_a_session_outlives_a_restart_but_needs_the_key_of_the_checkout(checkout, client, sample_user):
    def signed_in(signed_with, checked_with):
        client.application.config["SECRET_KEY"] = signed_with
        with client.session_transaction() as session:
            session["user"] = sample_user.id
        client.application.config["SECRET_KEY"] = checked_with
        return client.get("/user/api/auth/status").get_json()["data"]["logged_in"]

    key = checkout.start().DevelopmentConfig.SECRET_KEY
    after_restart = checkout.start().DevelopmentConfig.SECRET_KEY

    assert signed_in(key, after_restart) is True
    assert signed_in("dev-secret-key-change-me", after_restart) is False


def test_an_explicit_secret_key_wins_over_the_key_file(checkout, monkeypatch):
    monkeypatch.setenv("SECRET_KEY", "chosen")
    assert checkout.start().DevelopmentConfig.SECRET_KEY == "chosen"
    assert not checkout.key_file.exists()

    monkeypatch.delenv("SECRET_KEY")
    checkout.start()
    assert checkout.key_file.exists()

    monkeypatch.setenv("SECRET_KEY", "chosen")
    assert checkout.start().DevelopmentConfig.SECRET_KEY == "chosen"


def test_testing_neither_writes_nor_needs_the_key_file(checkout, monkeypatch, caplog):
    monkeypatch.setenv("FLASK_ENV", "testing")

    assert is_random_key(checkout.start().TestingConfig.SECRET_KEY)
    assert not checkout.key_file.parent.exists()

    checkout.key_file.mkdir(parents=True)  # reading this would log a warning
    assert is_random_key(checkout.start().TestingConfig.SECRET_KEY)
    assert not caplog.records


def test_production_does_not_fall_back_to_the_key_file(checkout, monkeypatch):
    checkout.start()
    assert checkout.key_file.exists()

    monkeypatch.setenv("FLASK_ENV", "production")
    with pytest.raises(RuntimeError, match="SECRET_KEY must be set"):
        checkout.start()


def _holding(content):
    def spoil(key_file):
        key_file.parent.mkdir()
        key_file.write_bytes(content)

    return spoil


@pytest.mark.parametrize(
    "spoil",
    [
        pytest.param(_holding(b""), id="empty"),
        pytest.param(_holding(b"0123456789abcdef"), id="cut-short"),
        pytest.param(_holding(b"\0" * 64), id="zero-bytes"),
        pytest.param(_holding(("k" * 64).encode("utf-16")), id="not-ascii"),
        pytest.param(lambda key_file: key_file.mkdir(parents=True), id="cannot-be-read"),
        pytest.param(lambda key_file: key_file.parent.write_text(""), id="cannot-be-written"),
    ],
)
def test_without_a_usable_key_file_development_warns_and_uses_a_random_key(checkout, caplog, spoil):
    spoil(checkout.key_file)

    keys = [checkout.start().DevelopmentConfig.SECRET_KEY for _ in range(2)]

    assert all(is_random_key(key) for key in keys)
    assert keys[0] != keys[1]
    assert [record.levelname for record in caplog.records] == ["WARNING", "WARNING"]
    assert str(checkout.key_file) in caplog.text
    # Neither the key in use nor what the file holds is logged
    assert not [secret for secret in (*keys, "0123456789abcdef") if secret in caplog.text]


@pytest.mark.parametrize("step", ["open", "link"])
def test_a_key_file_that_cannot_be_made_leaves_nothing_behind(checkout, monkeypatch, caplog, step):
    # A second try fails the test: on Windows, tempfile.mkstemp would never stop trying
    refuse = Mock(side_effect=[PermissionError(errno.EPERM, "Operation not permitted")])
    monkeypatch.setattr(os, step, refuse)

    assert is_random_key(checkout.start().DevelopmentConfig.SECRET_KEY)
    assert "Operation not permitted" in caplog.text
    assert os.listdir(checkout.key_file.parent) == []


def test_a_key_another_process_saved_in_the_meantime_is_used(tmp_path, monkeypatch):
    key_file = tmp_path / "key"
    link = os.link

    def other_process_first(source, target):
        key_file.write_text("o" * 64)
        link(source, target)

    monkeypatch.setattr(os, "link", other_process_first)

    assert dev_secret_key(key_file) == "o" * 64
    assert os.listdir(tmp_path) == ["key"]


STARTER = """
import runpy, sys, dotenv
dotenv.load_dotenv = lambda *args, **kwargs: False
for config_path in sys.stdin:
    print(runpy.run_path(config_path.strip())["DevelopmentConfig"].SECRET_KEY, flush=True)
"""


def test_processes_that_start_together_get_the_same_key(tmp_path, monkeypatch):
    monkeypatch.setenv("FLASK_ENV", "development")
    monkeypatch.delenv("SECRET_KEY", raising=False)
    starters = [
        subprocess.Popen(
            [sys.executable, "-c", STARTER], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
        )
        for _ in range(4)
    ]
    try:
        # Many rounds, each in a checkout without a key file: one alone would rarely show a race
        for number in range(50):
            package = tmp_path / str(number) / "application"
            package.mkdir(parents=True)
            config_path = shutil.copy(CONFIG_PATH, package)
            for starter in starters:
                print(config_path, file=starter.stdin, flush=True)
            keys = {starter.stdout.readline().strip() for starter in starters}
            assert keys == {(package.parent / "instance" / "dev_secret_key").read_text()}
    finally:
        for starter in starters:
            starter.communicate()


@pytest.mark.skipif(
    not (BACKEND_DIR.parent / ".git").exists(), reason="not a checkout of the whole repository"
)
def test_git_ignores_the_key_file_and_its_temporary_name(tmp_path):
    # In a repository of its own: git may not be able to open this one, for example in a container
    shutil.copy(BACKEND_DIR.parent / ".gitignore", tmp_path)
    subprocess.run(["git", "init", "-q"], cwd=tmp_path, check=True)
    key_file = Path(DEV_SECRET_KEY_FILE).resolve().relative_to(BACKEND_DIR.parent).as_posix()
    names = [key_file, f"{key_file}.x1y2z3"]

    result = subprocess.run(["git", "check-ignore", *names], cwd=tmp_path, capture_output=True, text=True)

    assert result.stdout.split() == names


def test_default_origin_lists():
    assert not any("localhost" in o or "127.0.0.1" in o for o in DEFAULT_PROD_CORS_ORIGINS)
    assert all(o.startswith(("http://localhost:", "http://127.0.0.1:")) for o in DEFAULT_DEV_CORS_ORIGINS)
    assert not set(BOOKMARKLET_ORIGINS) & set(DEFAULT_PROD_CORS_ORIGINS + DEFAULT_DEV_CORS_ORIGINS)
    assert all(o.startswith("https://") for o in BOOKMARKLET_ORIGINS)


# ---- Upload limits ----------------------------------------------------------


def test_upload_limits():
    # The global cap covers the largest ordinary upload (a submission) plus multipart overhead...
    assert Config.SUBMISSION_MAX_BYTES < Config.MAX_CONTENT_LENGTH <= 30 * 1024 * 1024
    # ...and only the video-upload endpoints get the 2 GB limit.
    assert Config.LARGE_UPLOAD_MAX_CONTENT_LENGTH == 2 * 1024 * 1024 * 1024
    assert {
        "user.new_project",
        "user.edit_project",
        "submission.submit_work",
    } == Config.LARGE_UPLOAD_ENDPOINTS


# ---- S3 settings ------------------------------------------------------------


def test_s3_settings_default_to_the_production_values(load_config):
    cfg = load_config().Config

    assert cfg.S3_NOTES_BUCKET == "classroom-chat-student-notes"
    assert cfg.S3_UPLOAD_BUCKET == "youtube-upload-source-classroom-chat"
    assert cfg.AWS_REGION == "ap-southeast-1"


def test_s3_settings_come_from_the_environment(load_config, monkeypatch):
    monkeypatch.setenv("S3_NOTES_BUCKET", "notes-elsewhere")
    monkeypatch.setenv("S3_UPLOAD_BUCKET", "videos-elsewhere")
    monkeypatch.setenv("AWS_REGION", "eu-west-1")

    cfg = load_config().Config

    assert cfg.S3_NOTES_BUCKET == "notes-elsewhere"
    assert cfg.S3_UPLOAD_BUCKET == "videos-elsewhere"
    assert cfg.AWS_REGION == "eu-west-1"


# ---- Socket.IO async mode ---------------------------------------------------


def test_socketio_async_mode_defaults_to_gevent(load_config, monkeypatch):
    assert load_config().Config.SOCKETIO_ASYNC_MODE == "gevent"

    monkeypatch.setenv("SOCKETIO_ASYNC_MODE", "")
    assert load_config().Config.SOCKETIO_ASYNC_MODE == "gevent"


def test_socketio_async_mode_is_read_from_the_environment(load_config, monkeypatch):
    monkeypatch.setenv("SOCKETIO_ASYNC_MODE", "threading")

    assert load_config().Config.SOCKETIO_ASYNC_MODE == "threading"


def _run_main_header(tmp_path, env_file_text=None, extra_env=None):
    """
    Run main.py's module-level code against a stub ``application`` package
    (so no real app is created) and report whether gevent was monkey-patched.
    """
    shutil.copy(MAIN_PATH, tmp_path / "main.py")
    package = tmp_path / "application"
    package.mkdir()
    (package / "__init__.py").write_text(
        "def create_app():\n    return object()\n\n\ndef reloader_enabled():\n    return False\n"
    )
    (package / "extensions.py").write_text("socketio = object()\n")
    if env_file_text is not None:
        (tmp_path / ".env").write_text(env_file_text)

    env = {k: v for k, v in os.environ.items() if k != "SOCKETIO_ASYNC_MODE"}
    env.update(extra_env or {})
    code = "import sys, main; print('gevent.monkey' in sys.modules)"
    result = subprocess.run(
        [sys.executable, "-c", code], cwd=tmp_path, env=env, capture_output=True, text=True, timeout=120
    )
    assert result.returncode == 0, result.stderr
    return result.stdout.strip() == "True"


def test_main_patches_gevent_by_default(tmp_path):
    assert _run_main_header(tmp_path) is True


def test_main_honours_async_mode_set_only_in_dotenv(tmp_path):
    """The .env file must be loaded before main.py decides whether to monkey-patch."""
    assert _run_main_header(tmp_path, env_file_text="SOCKETIO_ASYNC_MODE=threading\n") is False


def test_main_honours_async_mode_set_in_the_environment(tmp_path):
    assert _run_main_header(tmp_path, extra_env={"SOCKETIO_ASYNC_MODE": "threading"}) is False


def test_main_loads_dotenv_before_the_monkey_patch_decision():
    tree = ast.parse(MAIN_PATH.read_text(encoding="utf-8"))
    load_line = patch_line = import_app_line = None
    for node in tree.body:
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
            func = node.value.func
            if isinstance(func, ast.Name) and func.id == "load_dotenv":
                load_line = node.lineno
        elif isinstance(node, ast.If) and "SOCKETIO_ASYNC_MODE" in ast.unparse(node.test):
            patch_line = node.lineno
        elif isinstance(node, ast.ImportFrom) and node.module == "application":
            import_app_line = node.lineno

    assert load_line is not None
    assert load_line < patch_line < import_app_line


# ---- .env.example -----------------------------------------------------------

ENV_EXAMPLE_PATH = BACKEND_DIR / ".env.example"
ENV_READERS = (
    CONFIG_PATH,
    MAIN_PATH,
    BACKEND_DIR / "application" / "services" / "email_service.py",
)


def test_env_example_is_safe_to_copy_for_local_development():
    """Copying the template must not make a dev machine production or install placeholder secrets."""
    from dotenv import dotenv_values

    values = dotenv_values(ENV_EXAMPLE_PATH)

    assert values["FLASK_ENV"] == "development"
    # Empty is falsy: production refuses to start and the webhook endpoints reject every call.
    for name in ("SECRET_KEY", "WEBHOOK_SECRET"):
        assert values[name] == "", name
    assert "DATABASE_URL" not in values
    # A placeholder client id would pass the routes' "not configured" check and reach AWS.
    assert not [name for name in values if name.startswith("COGNITO_")]


def test_env_example_documents_every_variable_read_by_config_and_main():
    example = ENV_EXAMPLE_PATH.read_text(encoding="utf-8")
    read = set()
    for path in ENV_READERS:
        read.update(re.findall(r'(?:getenv|environ\.get)\(\s*"([A-Z][A-Z0-9_]+)"', path.read_text(encoding="utf-8")))

    assert {"FLASK_ENV", "SOCKETIO_ASYNC_MODE", "AWS_SES_ACCESS_KEY_ID"} <= read
    undocumented = sorted(name for name in read if not re.search(rf"^#?\s*{name}=", example, re.MULTILINE))
    assert undocumented == []
