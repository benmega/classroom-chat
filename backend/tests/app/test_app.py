
import csv
import importlib.util
import logging
import os
import re
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import ClassVar
from unittest.mock import MagicMock, patch

import application.config as config_module
import pytest
import sqlalchemy as sa
from application import (
    _configure_logging,
    _should_start_scheduler,
    create_app,
    ensure_default_configuration,
    reloader_enabled,
    seed_global_data,
)
from application.commands.seed import generate_kebab_slug, seed_command
from application.config import (
    DEFAULT_DEV_CORS_ORIGINS,
    DEFAULT_PROD_CORS_ORIGINS,
    DevelopmentConfig,
    ProductionConfig,
    TestingConfig,
)
from application.constants import SQLITE_MAX_INT
from application.extensions import db, limiter, rate_limit_key, scheduler, socketio
from application.models.achievements import Achievement
from application.models.challenge import Challenge
from application.models.classroom import Classroom
from application.models.configuration import Configuration
from application.models.course import Course
from application.models.course_instance import CourseInstance
from application.models.project import Project
from application.models.project_template import ProjectTemplate
from application.utilities.spa import frontend_url
from flask import Flask, request, session
from flask_limiter import Limiter, RateLimitExceeded
from limits import parse as parse_limit
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.middleware.proxy_fix import ProxyFix


def test_create_app_configs():
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        with patch.dict(os.environ, {"FLASK_ENV": "production"}):
            app_prod = create_app(ProductionConfig)
            assert app_prod is not None

        with patch.dict(os.environ, {"FLASK_ENV": "testing"}):
            app_test = create_app(TestingConfig)
            assert app_test is not None

        with patch.dict(os.environ, {"FLASK_ENV": "development"}):
            app_dev = create_app(DevelopmentConfig)
            assert app_dev is not None


@pytest.mark.parametrize("config_class", [DevelopmentConfig, ProductionConfig])
def test_apps_built_from_dev_and_prod_configs_use_an_in_memory_database(config_class):
    """create_all and seeding must never run against instance/dev_users.db or prod_users.db."""
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        app = create_app(config_class)

    assert app.config["SQLALCHEMY_DATABASE_URI"] == "sqlite:///:memory:"
    with app.app_context():
        assert db.engine.url.database == ":memory:"


APP_HANDLER_NAMES = ("app_console", "app_file")
THIRD_PARTY_LOGGERS = ("werkzeug", "sqlalchemy.engine", "engineio", "socketio")


@pytest.fixture
def restore_logging():
    """Let a test reconfigure logging, then put back the process-wide logging state."""
    root = logging.getLogger()
    saved_handlers = list(root.handlers)
    saved_root_level = root.level
    names = ("application", *THIRD_PARTY_LOGGERS)
    saved_levels = {name: logging.getLogger(name).level for name in names}
    yield root
    for handler in list(root.handlers):
        if handler not in saved_handlers:
            root.removeHandler(handler)
            handler.close()
    for handler in saved_handlers:
        if handler not in root.handlers:
            root.addHandler(handler)
    root.setLevel(saved_root_level)
    for name, level in saved_levels.items():
        logging.getLogger(name).setLevel(level)


def _detach_app_handlers(root):
    for handler in list(root.handlers):
        if handler.get_name() in APP_HANDLER_NAMES:
            root.removeHandler(handler)


def _app_handler_names(root):
    return [h.get_name() for h in root.handlers if h.get_name() in APP_HANDLER_NAMES]


def test_create_app_log_dir_not_exists(restore_logging):
    """The log dir is created (idempotently) when the log handlers are first attached."""
    _detach_app_handlers(restore_logging)
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        with patch("os.makedirs") as mock_mkdir:
            app = create_app(TestingConfig)
            assert app is not None
            first_call = mock_mkdir.call_args_list[0]
            assert os.path.basename(first_call.args[0]) == "instance"
            assert first_call.kwargs == {"exist_ok": True}


def test_create_app_does_not_stack_logging_handlers(restore_logging):
    """Every create_app() call used to add another console and file handler."""
    root = restore_logging
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        create_app(TestingConfig)
        before = list(root.handlers)
        create_app(TestingConfig)
        create_app(TestingConfig)

    assert root.handlers == before
    assert sorted(_app_handler_names(root)) == sorted(APP_HANDLER_NAMES)


def test_configure_logging_attaches_each_handler_once(restore_logging):
    root = restore_logging
    _detach_app_handlers(root)

    _configure_logging()
    _configure_logging()

    assert sorted(_app_handler_names(root)) == sorted(APP_HANDLER_NAMES)
    file_handler = next(h for h in root.handlers if h.get_name() == "app_file")
    console_handler = next(h for h in root.handlers if h.get_name() == "app_console")
    assert os.path.basename(file_handler.baseFilename) == "app.log"
    # The file is opened on the first write, not when the handler is created.
    assert file_handler.stream is None
    assert not isinstance(console_handler, logging.FileHandler)
    assert file_handler.formatter is not None
    assert console_handler.formatter is not None


def test_log_file_and_log_viewer_share_one_instance_dir(restore_logging):
    """The log file handler and the admin log viewer (INSTANCE_FOLDER) use one folder."""
    root = restore_logging
    _detach_app_handlers(root)

    _configure_logging()

    file_handler = next(h for h in root.handlers if h.get_name() == "app_file")
    assert file_handler.baseFilename == os.path.abspath(
        os.path.join(config_module.INSTANCE_DIR, "app.log")
    )
    for config_class in (
        config_module.Config,
        DevelopmentConfig,
        TestingConfig,
        ProductionConfig,
    ):
        assert config_class.INSTANCE_FOLDER == config_module.INSTANCE_DIR


def test_configure_logging_fills_in_only_the_missing_handler(restore_logging):
    root = restore_logging
    _detach_app_handlers(root)
    _configure_logging()
    console_handler = next(h for h in root.handlers if h.get_name() == "app_console")
    root.removeHandler(next(h for h in root.handlers if h.get_name() == "app_file"))

    _configure_logging()

    assert sorted(_app_handler_names(root)) == sorted(APP_HANDLER_NAMES)
    assert console_handler in root.handlers


def test_configure_logging_does_not_force_root_level(restore_logging):
    """Only the app's loggers log at INFO; third-party libraries stay quiet."""
    root = restore_logging
    root.setLevel(logging.WARNING)
    for name in ("application", *THIRD_PARTY_LOGGERS):
        logging.getLogger(name).setLevel(logging.NOTSET)

    _configure_logging()

    assert root.level == logging.WARNING
    assert logging.getLogger("application").level == logging.INFO
    assert logging.getLogger("application.routes.challenge_routes").isEnabledFor(logging.INFO)
    for name in THIRD_PARTY_LOGGERS:
        assert logging.getLogger(name).level == logging.WARNING
        assert not logging.getLogger(name).isEnabledFor(logging.INFO)
    assert not logging.getLogger("some.third.party").isEnabledFor(logging.INFO)


def test_importing_the_application_does_not_call_basic_config():
    """duck_trade_routes used to call logging.basicConfig() at import, adding a duplicate console handler."""
    backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    code = (
        "import logging\n"
        "calls = []\n"
        "logging.basicConfig = lambda *a, **k: calls.append((a, k))\n"
        "import application\n"
        "import application.routes.duck_trade_routes\n"
        "print(len(calls), len(logging.getLogger().handlers))\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", code], cwd=backend_dir, capture_output=True, text=True, timeout=120
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["0", "0"]


def _preflight(client, origin, **kwargs):
    return client.options(
        "/user/login",
        headers={"Origin": origin, "Access-Control-Request-Method": "POST"},
        **kwargs,
    )


@pytest.mark.parametrize("origin", DEFAULT_DEV_CORS_ORIGINS)
def test_dev_and_testing_apps_allow_the_default_dev_origins(client, origin):
    response = _preflight(client, origin)

    assert response.headers["Access-Control-Allow-Origin"] == origin
    assert response.headers["Access-Control-Allow-Credentials"] == "true"


def test_dev_default_origins_cover_the_vite_and_backend_ports():
    for host in ("localhost", "127.0.0.1"):
        for port in (5173, 5174, 5175, 4173, 8000):
            assert f"http://{host}:{port}" in DEFAULT_DEV_CORS_ORIGINS


def test_dev_app_rejects_unlisted_origins(client):
    for origin in ("https://evil.example.com", "https://blossom.benmega.com"):
        assert "Access-Control-Allow-Origin" not in _preflight(client, origin).headers


def test_production_app_does_not_allow_localhost_origins():
    class ProdCorsConfig(ProductionConfig):
        SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"

    # Independent of any CORS_ORIGINS set in the environment that ran the tests.
    ProdCorsConfig.CORS_ORIGINS = list(DEFAULT_PROD_CORS_ORIGINS)

    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        with patch.dict(os.environ, {"FLASK_ENV": "production"}):
            app = create_app(ProdCorsConfig)

    prod_client = app.test_client()
    base_url = "https://api-blossom.benmega.com"
    for origin in DEFAULT_PROD_CORS_ORIGINS:
        response = _preflight(prod_client, origin, base_url=base_url)
        assert response.headers["Access-Control-Allow-Origin"] == origin
    response = _preflight(prod_client, "http://localhost:5173", base_url=base_url)
    assert "Access-Control-Allow-Origin" not in response.headers


def test_socketio_uses_the_same_origins_as_http_cors():
    class CustomOriginsConfig(TestingConfig):
        CORS_ORIGINS: ClassVar[list[str]] = ["https://one.example", "https://two.example"]

    with patch.object(scheduler, "start"), patch.object(socketio, "init_app") as init_app:
        create_app(CustomOriginsConfig)
        assert init_app.call_args.kwargs["cors_allowed_origins"] == CustomOriginsConfig.CORS_ORIGINS

        create_app(TestingConfig)
        assert init_app.call_args.kwargs["cors_allowed_origins"] == DEFAULT_DEV_CORS_ORIGINS


def test_create_app_prod_proxy_fix():
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        with patch.dict(os.environ, {"FLASK_ENV": "production"}):
            app = create_app(ProductionConfig)
            assert app.config["SESSION_COOKIE_HTTPONLY"] is True
            assert app.config["SESSION_COOKIE_SECURE"] is True
            # One trusted proxy (nginx) by default, with the same hop count for
            # every forwarded header.
            assert isinstance(app.wsgi_app, ProxyFix)
            assert (
                app.wsgi_app.x_for,
                app.wsgi_app.x_proto,
                app.wsgi_app.x_host,
                app.wsgi_app.x_port,
            ) == (1, 1, 1, 1)


def test_create_app_without_trusted_proxy_does_not_wrap_wsgi_app():
    class NoProxyProduction(ProductionConfig):
        TRUSTED_PROXY_COUNT = 0

    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        with patch.dict(os.environ, {"FLASK_ENV": "production"}):
            app = create_app(NoProxyProduction)
            assert not isinstance(app.wsgi_app, ProxyFix)

        with patch.dict(os.environ, {"FLASK_ENV": "development"}):
            # Development trusts no proxy: X-Forwarded-For must not be spoofable
            app = create_app(DevelopmentConfig)
            assert not isinstance(app.wsgi_app, ProxyFix)


def test_create_app_trusted_proxy_count_sets_the_hop_count():
    class TwoProxies(TestingConfig):
        TRUSTED_PROXY_COUNT = 2

    class OneProxy(TestingConfig):
        TRUSTED_PROXY_COUNT = 1

    def remote_addr_seen_by(config_class):
        with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
            app = create_app(config_class)
        app.add_url_rule("/_remote_addr", "remote_addr", lambda: request.remote_addr)
        resp = app.test_client().get(
            "/_remote_addr",
            headers={"X-Forwarded-For": "1.1.1.1, 2.2.2.2"},
            environ_base={"REMOTE_ADDR": "9.9.9.9"},
        )
        return resp.get_data(as_text=True)

    assert remote_addr_seen_by(TwoProxies) == "1.1.1.1"
    assert remote_addr_seen_by(OneProxy) == "2.2.2.2"
    # No trusted proxy: the forwarded header is ignored, the socket address wins
    assert remote_addr_seen_by(TestingConfig) == "9.9.9.9"


@pytest.mark.parametrize("origin", ["http://localhost:4173", "http://127.0.0.1:4173"])
def test_dev_cors_allows_vite_preview_origin(origin):
    # `vite preview` serves the production build on port 4173 and proxies the API and
    # Socket.IO to this backend, so both CORS and the Socket.IO handshake must accept it.
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app") as socketio_init:
        app = create_app(TestingConfig)

    assert origin in socketio_init.call_args.kwargs["cors_allowed_origins"]
    res = app.test_client().get("/server/health", headers={"Origin": origin})
    assert res.headers["Access-Control-Allow-Origin"] == origin


def test_dev_cors_still_rejects_unlisted_origin():
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app") as socketio_init:
        app = create_app(TestingConfig)

    assert "http://localhost:4174" not in socketio_init.call_args.kwargs["cors_allowed_origins"]
    res = app.test_client().get("/server/health", headers={"Origin": "http://localhost:4174"})
    assert "Access-Control-Allow-Origin" not in res.headers


def test_create_app_dev_schema_drift():
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        with patch.dict(os.environ, {"FLASK_ENV": "development"}):
            with patch("application.check_for_schema_drift"):
                app = create_app(DevelopmentConfig)
                assert app is not None


def test_create_app_users_table_missing():
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        with patch("sqlalchemy.inspect") as mock_inspect:
            mock_inspector = MagicMock()
            mock_inspector.has_table.return_value = False
            mock_inspect.return_value = mock_inspector

            app = create_app(TestingConfig)
            assert app is not None


def test_load_user_and_context_processor(test_app, sample_user):
    # Test context processor directly
    from flask import g
    with test_app.test_request_context():
        g.user = sample_user
        session["user"] = sample_user.id
        merged_ctx = {}
        for fn in test_app.template_context_processors.get(None, []):
            merged_ctx.update(fn())
        assert merged_ctx["user"].id == sample_user.id

    client = test_app.test_client()

    # Session with valid user
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id
    res = client.get("/server/live")
    assert res.status_code == 200

    # Session with invalid user ID
    with client.session_transaction() as sess:
        sess["user"] = 999999
    res = client.get("/server/live")
    assert res.status_code == 200

    # Session without user
    with client.session_transaction() as sess:
        sess.pop("user", None)
    res = client.get("/server/live")
    assert res.status_code == 200


def test_error_handlers(test_app):
    with test_app.test_request_context():
        handlers_413 = test_app.error_handler_spec.get(None, {}).get(413, {})
        assert handlers_413
        for func in handlers_413.values():
            res, code = func(RequestEntityTooLarge())
            assert code == 413
            assert res.get_json() == {"error": "Request body too large"}

        handlers_429 = test_app.error_handler_spec.get(None, {}).get(429, {})
        assert handlers_429
        err = RateLimitExceeded(
            SimpleNamespace(error_message=None, limit=parse_limit("5 per minute"))
        )
        for func in handlers_429.values():
            res = func(err)
            assert res.status_code == 429
            assert res.get_json()["error"] == "Rate limit exceeded"
            assert res.get_json()["retry_after"] == 60
            assert res.headers["Retry-After"] == "60"


def test_template_filter_format_number(test_app):
    filter_fn = test_app.jinja_env.filters["format_number"]
    assert filter_fn(1234) == "1,234"


def test_ensure_default_configuration(test_app):
    with test_app.app_context():
        Configuration.query.delete()
        db.session.commit()
        ensure_default_configuration()
        config = Configuration.query.first()
        assert config is not None
        assert config.message_sending_enabled is True

        # Calling again when configuration already exists
        ensure_default_configuration()
        assert Configuration.query.count() == 1


def test_seed_global_data_sys_argv_db(test_app, caplog):
    with test_app.app_context(), patch.object(sys, "argv", ["flask", "db", "upgrade"]):
        with patch.object(db.session, "add") as add, patch.object(db.session, "commit") as commit:
            with caplog.at_level("INFO"):
                seed_global_data()

    add.assert_not_called()
    commit.assert_not_called()
    assert "skipping" in caplog.text


def test_seed_global_data_keeps_an_edited_template_chapter(test_app):
    """Start-up seeding backfills an empty chapter but never overwrites an admin's edit."""
    with test_app.app_context():
        tpl = ProjectTemplate.query.filter_by(name="Text-Based Adventure").first()
        if not tpl:
            tpl = ProjectTemplate(name="Text-Based Adventure", description="desc", chapter="Old Chapter")
            db.session.add(tpl)
        else:
            tpl.chapter = "Old Chapter"
        db.session.commit()

        seed_global_data()

        assert ProjectTemplate.query.filter_by(name="Text-Based Adventure").first().chapter == "Old Chapter"

        tpl = ProjectTemplate.query.filter_by(name="Text-Based Adventure").first()
        tpl.chapter = None
        db.session.commit()

        seed_global_data()

        assert ProjectTemplate.query.filter_by(name="Text-Based Adventure").first().chapter == "Computer Science 2"


def test_seed_global_data_removes_the_stray_quote_from_the_roblox_description(test_app):
    with test_app.app_context():
        seed_global_data()
        tpl = ProjectTemplate.query.filter_by(name="Group Roblox Game").one()
        assert "\u201d" not in tpl.description

        tpl.description = "Our first group project '\u201d their very own Roblox game!"
        db.session.commit()
        seed_global_data()

        tpl = ProjectTemplate.query.filter_by(name="Group Roblox Game").one()
        assert tpl.description == "Our first group project: their very own Roblox game!"


def test_seed_global_data_repoints_converted_project_images(init_db, sample_user):
    """Rows saved before proj_16-23 became WebP must not keep pointing at the deleted PNGs."""
    old_url = "/images/standard_projects/proj_16.png"
    new_url = "/images/standard_projects/proj_16.webp"
    uploaded_url = "/user/project_images/" + "a" * 32 + ".png"
    db.session.add(ProjectTemplate(name="Legacy PNG template", description="d", image_url=old_url))
    db.session.add(Project(name="Legacy PNG project", user_id=sample_user.id, image_url=old_url))
    db.session.add(Project(name="Uploaded cover", user_id=sample_user.id, image_url=uploaded_url))
    db.session.commit()

    seed_global_data()

    assert ProjectTemplate.query.filter_by(name="Legacy PNG template").one().image_url == new_url
    assert Project.query.filter_by(name="Legacy PNG project").one().image_url == new_url
    assert Project.query.filter_by(name="Uploaded cover").one().image_url == uploaded_url
    assert ProjectTemplate.query.filter_by(name="Game Dev 3").one().image_url == new_url


def test_seed_global_data_skips_while_the_schema_is_not_ready(test_app):
    import sqlalchemy
    error = sqlalchemy.exc.OperationalError(
        "INSERT", params=None, orig=Exception("table classrooms has no column named language")
    )
    with test_app.app_context(), patch.object(db.session, "commit", side_effect=error):
        seed_global_data()


def test_seed_global_data_reports_a_locked_database(test_app):
    import sqlalchemy
    error = sqlalchemy.exc.OperationalError("INSERT", params=None, orig=Exception("database is locked"))
    with test_app.app_context(), patch.object(db.session, "commit", side_effect=error):
        with pytest.raises(sqlalchemy.exc.OperationalError):
            seed_global_data()


def test_seed_global_data_generic_exception(test_app):
    with test_app.app_context(), patch.object(db.session, "commit", side_effect=RuntimeError("Unexpected error")):
        with pytest.raises(RuntimeError):
            seed_global_data()


# Tests for application/commands/seed.py

def test_generate_kebab_slug():
    assert generate_kebab_slug("") == ""
    assert generate_kebab_slug(None) == ""
    assert generate_kebab_slug("Level 1 - Locked") == "level-1"
    assert generate_kebab_slug("Level 2 - In Progress") == "level-2"
    assert generate_kebab_slug("   Hello World!  -- ") == "hello-world"
    assert generate_kebab_slug("Ozaria_Level__3") == "ozaria-level-3"


def test_seed_command_missing_files(test_app):
    runner = test_app.test_cli_runner()
    with patch("os.path.exists", return_value=False):
        result = runner.invoke(seed_command)
        assert result.exit_code == 0
        assert "File not found" in result.output


_LEVEL_CSV_HEADER = "name,slug,domain,course_id,description,difficulty,value\n"
_INSTANCE_CSV_HEADER = "id,classroom_id,course_id\n"
_COURSE_CSV_HEADER = "id,name,domain,description\n"
_ACHIEVEMENT_CSV_HEADER = "slug,name,description,type,requirement_value,reward,source\n"


def _run_seed(
    test_app,
    challenges_csv=_LEVEL_CSV_HEADER,
    instances_csv=_INSTANCE_CSV_HEADER,
    courses_csv=_COURSE_CSV_HEADER,
    achievements_csv=_ACHIEVEMENT_CSV_HEADER,
    overwrite=False,
    exit_code=0,
):
    """Run `flask seed` with its seed files replaced by the given CSV text.

    The default for each file is a header with no rows. A file given as None is
    read from the repository as it is. ``overwrite`` passes ``--overwrite``.
    ``exit_code`` is the status the command must end with.
    """
    from io import StringIO

    replaced = {
        "level_seed_data.csv": challenges_csv,
        "course_instances_seed.csv": instances_csv,
        "courses_seed.csv": courses_csv,
        "achievements_seed.csv": achievements_csv,
    }
    real_open = open

    def mock_open(path, *args, **kwargs):
        text = replaced.get(os.path.basename(str(path)))
        if text is None:
            return real_open(path, *args, **kwargs)
        return StringIO(text)

    with patch("os.path.exists", return_value=True), patch("builtins.open", side_effect=mock_open):
        result = test_app.test_cli_runner().invoke(
            seed_command, ["--overwrite"] if overwrite else []
        )
    assert result.exit_code == exit_code, result.output
    return result.output


def test_seed_command_success(test_app):
    with test_app.app_context():
        db.session.add(Classroom(id="class_1", name="Class 1", language="python"))
        db.session.add(Course(id="course_1", name="Course 1", domain="codecombat.com"))
        db.session.add(Course(id="course_2", name="Course 2", domain="ozaria.com"))
        db.session.commit()

    instances_csv_content = (
        "id,classroom_id,course_id\n"
        "inst_test_1,class_1,course_1\n"
        "inst_test_2,class_1,course_2\n"
        ",class_3,course_3\n"
    )

    challenges_csv_content = (
        "name,domain,slug,difficulty,value,description,course_id\n"
        "Test Challenge - In Progress,codecombat.com,test-challenge,medium,10,A test challenge,course_1\n"
        "New Challenge,ozaria.com,,hard,20,Another challenge,course_2\n"
        ",codecombat.com,invalid-no-name,easy,5,desc,course_1\n"
    )

    # Run first time (inserts)
    out1 = _run_seed(test_app, challenges_csv_content, instances_csv_content)
    assert "Successfully inserted 2 and updated 0 challenges (0 unchanged)." in out1
    assert "Successfully inserted 2 new course instances (skipped 0 orphan rows)" in out1

    # Run second time (the existing challenges are left as they are)
    out2 = _run_seed(test_app, challenges_csv_content, instances_csv_content)
    assert "Successfully inserted 0 and updated 0 challenges (2 unchanged)." in out2
    assert "Successfully inserted 0 new course instances (skipped 0 orphan rows)" in out2

    with test_app.app_context():
        assert {i.id for i in CourseInstance.query.all()} == {"inst_test_1", "inst_test_2"}
        slugs = {c.slug: c.name for c in Challenge.query.filter(Challenge.course_id.like("course_%"))}
        assert slugs == {"test-challenge": "Test Challenge", "new-challenge": "New Challenge"}
        db.session.rollback()


def test_seed_command_skips_orphan_course_instances(test_app):
    with test_app.app_context():
        db.session.add(Classroom(id="class_1", name="Class 1", language="python"))
        db.session.add(Course(id="course_1", name="Course 1", domain="codecombat.com"))
        db.session.add(CourseInstance(id="inst_existing", classroom_id="class_1", course_id="course_1"))
        db.session.commit()

    instances_csv_content = (
        "id,classroom_id,course_id\n"
        "inst_ok,class_1,course_1\n"
        "inst_no_course,class_1,\n"
        "inst_bad_classroom,class_missing,course_1\n"
        "inst_empty_classroom,,course_1\n"
        "inst_bad_course,class_1,course_missing\n"
        "inst_existing,class_missing,course_missing\n"
    )

    output = _run_seed(test_app, instances_csv=instances_csv_content)

    assert "Successfully inserted 2 new course instances (skipped 3 orphan rows)" in output
    assert "Skipping orphan course instance inst_bad_classroom: unknown classroom 'class_missing'." in output
    assert "Skipping orphan course instance inst_empty_classroom: unknown classroom ''." in output
    assert "Skipping orphan course instance inst_bad_course: unknown course 'course_missing'." in output
    # An instance that already exists is left alone, not reported as an orphan.
    assert "inst_existing" not in output

    with test_app.app_context():
        instances = {i.id: i for i in CourseInstance.query.all()}
        assert set(instances) == {"inst_existing", "inst_ok", "inst_no_course"}
        # An empty course_id is stored as NULL (the column is nullable), not "".
        assert instances["inst_no_course"].course_id is None
        assert instances["inst_ok"].course_id == "course_1"
        db.session.rollback()


def test_seed_command_keeps_fractional_challenge_values(test_app):
    challenges_csv = (
        _LEVEL_CSV_HEADER
        + "Half Step,half-step,www.ozaria.com,course_1,desc,Medium,1.5\n"
        + "Whole Step,whole-step,www.ozaria.com,course_1,desc,Medium,2\n"
        + "No Value,no-value,www.ozaria.com,course_1,desc,Medium,\n"
    )

    # --overwrite takes the update path, which must not round the value either
    for expected, overwrite in (
        ("inserted 3 and updated 0 challenges (0 unchanged)", False),
        ("inserted 0 and updated 0 challenges (3 unchanged)", False),
        ("inserted 0 and updated 0 challenges (3 unchanged)", True),
    ):
        assert f"Successfully {expected}." in _run_seed(
            test_app, challenges_csv, overwrite=overwrite
        )

        with test_app.app_context():
            values = {c.slug: c.value for c in Challenge.query.filter_by(course_id="course_1")}
            assert values == {"half-step": 1.5, "whole-step": 2, "no-value": 1}
            db.session.rollback()


_SAME_NAME_LEVELS_CSV = (
    _LEVEL_CSV_HEADER
    + "Salazar,salazar-part-1,www.ozaria.com,course_1,first,Medium,2\n"
    + "Salazar - In Progress,salazar-part-2,www.ozaria.com,course_1,second,Medium,2\n"
    + "Salazar,salazar-part-3,www.ozaria.com,course_1,third,Hard,3\n"
    + "Crossing,crossing,www.ozaria.com,course_1,alone,Easy,1\n"
)


def test_seed_command_keeps_levels_that_share_a_name_apart(test_app):
    """The slug identifies a level. Three levels called Salazar are three rows, and
    seeding again must not fold them into one or move a slug from one to another."""
    assert "Successfully inserted 4 and updated 0 challenges (0 unchanged)." in _run_seed(
        test_app, _SAME_NAME_LEVELS_CSV
    )

    with test_app.app_context():
        first_run = {
            c.slug: (c.id, c.name, c.description, c.value)
            for c in Challenge.query.filter_by(course_id="course_1")
        }
        db.session.rollback()
    assert {slug: row[1:] for slug, row in first_run.items()} == {
        "salazar-part-1": ("Salazar", "first", 2),
        "salazar-part-2": ("Salazar", "second", 2),
        "salazar-part-3": ("Salazar", "third", 3),
        "crossing": ("Crossing", "alone", 1),
    }

    assert "Successfully inserted 0 and updated 0 challenges (4 unchanged)." in _run_seed(
        test_app, _SAME_NAME_LEVELS_CSV
    )

    with test_app.app_context():
        second_run = {
            c.slug: (c.id, c.name, c.description, c.value)
            for c in Challenge.query.filter_by(course_id="course_1")
        }
        db.session.rollback()
    assert second_run == first_run


def test_seed_command_does_not_take_over_a_row_with_the_same_name(test_app):
    with test_app.app_context():
        db.session.add(
            Challenge(
                name="Salazar",
                slug="made-by-hand",
                domain="www.ozaria.com",
                course_id="course_1",
                description="kept",
                difficulty="Easy",
                value=0.5,
            )
        )
        db.session.commit()

    assert "Successfully inserted 4 and updated 0 challenges (0 unchanged)." in _run_seed(
        test_app, _SAME_NAME_LEVELS_CSV
    )

    with test_app.app_context():
        kept =Challenge.query.filter_by(slug="made-by-hand").one()
        assert (kept.name, kept.description, kept.difficulty, kept.value) == (
            "Salazar",
            "kept",
            "Easy",
            0.5,
        )
        assert Challenge.query.filter_by(name="Salazar").count() == 4
        db.session.rollback()


def test_seed_command_skips_only_the_rows_the_database_rejects(test_app):
    """A database that has not been migrated yet still refuses a second level with
    the same name. Those rows are skipped and reported; the rest are seeded."""
    with test_app.app_context():
        db.session.execute(
            sa.text("CREATE UNIQUE INDEX uq_test_name_domain ON challenges (name, domain)")
        )
        db.session.commit()

    for expected in (
        "inserted 2 and updated 0 challenges (0 unchanged)",
        "inserted 0 and updated 0 challenges (2 unchanged)",
    ):
        output = _run_seed(test_app, _SAME_NAME_LEVELS_CSV)

        assert f"Successfully {expected}. Skipped 2 rows" in output
        assert "its schema is older than the models" in output
        # `flask db upgrade` alone is wrong for a database create_all built
        assert "`flask db upgrade`, or for a development database" in output
        assert "delete it or stamp it and then upgrade" in output
        assert "Skipping challenge 'salazar-part-2': UNIQUE constraint failed" in output
        assert "Skipping challenge 'salazar-part-3': UNIQUE constraint failed" in output
        assert "Error seeding challenges" not in output
        with test_app.app_context():
            slugs = {c.slug for c in Challenge.query.filter_by(course_id="course_1")}
            assert slugs == {"salazar-part-1", "crossing"}
            db.session.rollback()


def test_seed_command_skips_only_the_unreadable_rows_and_still_fails(test_app):
    csv_text = (
        _LEVEL_CSV_HEADER
        + "Alpha,alpha,www.ozaria.com,course_1,first,Easy,1\n"
        + "Short,short\n"
        + 'Comma,comma,www.ozaria.com,course_1,third,Easy,"1,5"\n'
        + "Beta,beta,www.ozaria.com,course_1,second,Easy,2\n"
    )

    output = _run_seed(test_app, csv_text, exit_code=1)

    assert "Skipping challenge on line 3: fewer cells than the header" in output
    assert "Skipping challenge on line 4: could not convert string to float" in output
    assert "Skipped 2 unreadable rows." in output
    assert "Seeding failed: challenges." in output
    with test_app.app_context():
        assert {c.slug for c in Challenge.query.all()} >= {"alpha", "beta"}
        assert Challenge.query.filter(Challenge.slug.in_(["short", "comma"])).count() == 0
        db.session.rollback()


def test_seed_command_reports_a_repeated_slug(test_app):
    csv_text = (
        _LEVEL_CSV_HEADER
        + "Alpha,alpha,www.ozaria.com,course_1,first,Easy,1\n"
        + "Other,alpha,www.ozaria.com,course_1,second,Easy,2\n"
    )

    output = _run_seed(test_app, csv_text)

    assert "Skipping challenge on line 3: slug 'alpha' is already used on line 2." in output
    assert "(0 unchanged). Skipped 1 rows with a repeated slug." in output
    with test_app.app_context():
        assert Challenge.query.filter_by(slug="alpha").one().name == "Alpha"
        db.session.rollback()


_SEED_V1_CSV = (
    _LEVEL_CSV_HEADER
    + "Alpha,alpha,www.ozaria.com,course_1,from the file,Easy,1\n"
    + "Beta,beta,www.ozaria.com,course_1,second level,Medium,2\n"
)
# The same file after someone changed it: both levels differ, and one is new
_SEED_V2_CSV = (
    _LEVEL_CSV_HEADER
    + "Alpha Renamed,alpha,codecombat.com,course_2,new wording,Hard,5\n"
    + "Beta,beta,www.ozaria.com,course_1,second level,Medium,2\n"
    + "Gamma,gamma,www.ozaria.com,course_1,third level,Medium,3\n"
)


def _challenge_fields(slug):
    challenge = Challenge.query.filter_by(slug=slug).one()
    return (
        challenge.name,
        challenge.domain,
        challenge.course_id,
        challenge.description,
        challenge.difficulty,
        challenge.value,
    )


def test_seed_command_leaves_admin_edited_challenges_alone(test_app):
    assert "inserted 2 and updated 0 challenges (0 unchanged)." in _run_seed(
        test_app, _SEED_V1_CSV
    )
    with test_app.app_context():
        # What an admin does in the UI to the first level, and to its sequence
        alpha = Challenge.query.filter_by(slug="alpha").one()
        alpha.name = "Edited in the admin UI"
        alpha.value = 7.5
        alpha.description = "edited description"
        alpha.sequence = 9
        db.session.commit()

    # Deploy again with a changed file: the new level is added, nothing else moves
    output = _run_seed(test_app, _SEED_V2_CSV)

    assert "Successfully inserted 1 and updated 0 challenges (2 unchanged)." in output
    with test_app.app_context():
        assert _challenge_fields("alpha") == (
            "Edited in the admin UI",
            "www.ozaria.com",
            "course_1",
            "edited description",
            "Easy",
            7.5,
        )
        assert Challenge.query.filter_by(slug="alpha").one().sequence == 9
        assert _challenge_fields("beta") == (
            "Beta",
            "www.ozaria.com",
            "course_1",
            "second level",
            "Medium",
            2,
        )
        assert _challenge_fields("gamma") == (
            "Gamma",
            "www.ozaria.com",
            "course_1",
            "third level",
            "Medium",
            3,
        )
        assert Challenge.query.filter(
            Challenge.slug.in_(["alpha", "beta", "gamma"])
        ).count() == 3
        db.session.rollback()


def test_seed_command_overwrite_makes_the_file_win_again(test_app):
    _run_seed(test_app, _SEED_V1_CSV)
    with test_app.app_context():
        alpha = Challenge.query.filter_by(slug="alpha").one()
        alpha.name = "Edited in the admin UI"
        alpha.value = 7.5
        alpha.sequence = 9
        db.session.commit()

    output = _run_seed(test_app, _SEED_V2_CSV, overwrite=True)

    # Alpha is rewritten, Beta already matches the file, Gamma is new
    assert "Successfully inserted 1 and updated 1 challenges (1 unchanged)." in output
    with test_app.app_context():
        assert _challenge_fields("alpha") == (
            "Alpha Renamed",
            "codecombat.com",
            "course_2",
            "new wording",
            "Hard",
            5,
        )
        # Not a column of the seed file, so --overwrite does not reset it either
        assert Challenge.query.filter_by(slug="alpha").one().sequence == 9
        assert _challenge_fields("gamma")[0] == "Gamma"
        assert Challenge.query.filter(
            Challenge.slug.in_(["alpha", "beta", "gamma"])
        ).count() == 3
        db.session.rollback()

    # A second --overwrite run has nothing left to change
    assert "inserted 0 and updated 0 challenges (3 unchanged)." in _run_seed(
        test_app, _SEED_V2_CSV, overwrite=True
    )


def test_seed_command_leaves_admin_edited_project_templates_alone(test_app):
    from application.commands.projects_data import PROJECT_SEED_DATA

    name, seeded_description, seeded_chapter = PROJECT_SEED_DATA[0]
    total = len(PROJECT_SEED_DATA)

    def template_fields():
        template = ProjectTemplate.query.filter_by(name=name).one()
        return template.description, template.chapter

    # --overwrite on a fresh run puts every standard template as the file has it
    _run_seed(test_app, overwrite=True)
    with test_app.app_context():
        assert template_fields() == (seeded_description, seeded_chapter)
        template = ProjectTemplate.query.filter_by(name=name).one()
        template.description = "Rewritten by a teacher"
        template.chapter = "A different chapter"
        db.session.commit()

    # The deploy default: the template keeps what the teacher wrote
    output = _run_seed(test_app)
    assert (
        f"Successfully inserted 0 and updated 0 project templates ({total} unchanged)."
        in output
    )
    with test_app.app_context():
        assert template_fields() == ("Rewritten by a teacher", "A different chapter")
        db.session.rollback()

    # --overwrite restores the file's wording for that template only
    output = _run_seed(test_app, overwrite=True)
    assert (
        f"Successfully inserted 0 and updated 1 project templates ({total - 1} unchanged)."
        in output
    )
    with test_app.app_context():
        assert template_fields() == (seeded_description, seeded_chapter)
        db.session.rollback()


def test_seed_command_adds_a_project_template_that_is_missing(test_app):
    from application.commands.projects_data import PROJECT_SEED_DATA

    name = PROJECT_SEED_DATA[0][0]
    with test_app.app_context():
        ProjectTemplate.query.filter_by(name=name).delete()
        db.session.commit()

    output = _run_seed(test_app)

    assert "Successfully inserted 1 and updated 0 project templates" in output
    with test_app.app_context():
        assert ProjectTemplate.query.filter_by(name=name).count() == 1
        db.session.rollback()


def test_seed_command_help_explains_overwrite(test_app):
    result = test_app.test_cli_runner().invoke(seed_command, ["--help"])

    assert result.exit_code == 0
    text = " ".join(result.output.split())  # Click wraps the help text
    assert "--overwrite" in text
    assert "discards edits made in the admin UI" in text


def _seed_file_rows(filename):
    """The rows of a seed file as it is in the repository."""
    path = Path(__file__).resolve().parents[2] / "instance" / "migration" / filename
    with open(path, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def test_seed_command_gives_a_new_database_its_courses_and_achievements(test_app):
    courses = _seed_file_rows("courses_seed.csv")
    achievements = _seed_file_rows("achievements_seed.csv")
    assert courses and achievements

    output = _run_seed(test_app, courses_csv=None, achievements_csv=None)

    assert f"Successfully inserted {len(courses)} new courses" in output
    assert f"Successfully inserted {len(achievements)} new achievements" in output
    with test_app.app_context():
        stored_courses = {c.id: c for c in Course.query.all()}
        for row in courses:
            course = stored_courses[row["id"]]
            assert (course.name, course.domain, course.description) == (
                row["name"],
                row["domain"],
                row["description"],
            )
            assert course.is_active is True

        # Same order as the file, so a new database numbers them the same way
        stored = Achievement.query.order_by(Achievement.id).all()
        assert [a.slug for a in stored] == [row["slug"] for row in achievements]
        for achievement, row in zip(stored, achievements, strict=True):
            assert achievement.to_dict() == {
                "id": achievement.id,
                "slug": row["slug"],
                "name": row["name"],
                "type": row["type"],
                "reward": int(row["reward"]),
                "description": row["description"] or None,
                "requirement_value": row["requirement_value"] or None,
                "source": row["source"] or None,
            }
        db.session.rollback()

    # Seeding again adds nothing
    output = _run_seed(test_app, courses_csv=None, achievements_csv=None)

    assert "Successfully inserted 0 new courses" in output
    assert "Successfully inserted 0 new achievements" in output
    with test_app.app_context():
        assert Achievement.query.count() == len(achievements)
        db.session.rollback()


def test_seed_command_never_changes_an_existing_course_or_achievement(test_app):
    with test_app.app_context():
        db.session.add(
            Course(
                id="course_1",
                name="Renamed by an admin",
                domain="codecombat.com",
                description="Edited",
                is_active=False,
            )
        )
        db.session.add(
            Achievement(
                slug="first-duck",
                name="Renamed by an admin",
                type="ducks",
                reward=7,
                description="Edited",
                requirement_value="2",
                source="edited",
            )
        )
        db.session.commit()

    output = _run_seed(
        test_app,
        courses_csv=_COURSE_CSV_HEADER
        + "course_1,CS1,codecombat.com,No description provided.\n"
        + "course_2,Chapter3,www.ozaria.com,\n",
        achievements_csv=_ACHIEVEMENT_CSV_HEADER
        + "first-duck,First Duck,Earn your first duck,ducks,1,1,\n"
        + "duckling,Duckling,Earn 10 ducks,ducks,10,5,\n",
    )

    assert "Successfully inserted 1 new courses (existing ones are left as they are)." in output
    assert "Successfully inserted 1 new achievements (existing ones are left as they are)." in output
    with test_app.app_context():
        edited = db.session.get(Course, "course_1")
        assert (edited.name, edited.description, edited.is_active) == (
            "Renamed by an admin",
            "Edited",
            False,
        )
        added = db.session.get(Course, "course_2")
        # A blank description falls back to the default of the model
        assert (added.name, added.description) == (
            "Chapter3",
            "No description provided.",
        )

        kept = Achievement.query.filter_by(slug="first-duck").one()
        assert (kept.name, kept.reward, kept.description, kept.requirement_value, kept.source) == (
            "Renamed by an admin",
            7,
            "Edited",
            "2",
            "edited",
        )
        new = Achievement.query.filter_by(slug="duckling").one()
        assert (new.name, new.type, new.reward, new.requirement_value, new.source) == (
            "Duckling",
            "ducks",
            5,
            "10",
            None,
        )
        db.session.rollback()


def test_seed_command_skips_blank_and_repeated_definition_rows(test_app):
    output = _run_seed(
        test_app,
        courses_csv=_COURSE_CSV_HEADER
        + ",No Id,codecombat.com,\n"
        + "course_1,First,codecombat.com,\n"
        + "course_1,Again,codecombat.com,\n",
        achievements_csv=_ACHIEVEMENT_CSV_HEADER
        + ",No Slug,,ducks,1,1,\n"
        + "twice,First,,ducks,1,,\n"
        + "twice,Again,,ducks,1,9,\n",
    )

    assert "Successfully inserted 1 new courses" in output
    assert "Successfully inserted 1 new achievements" in output
    with test_app.app_context():
        assert db.session.get(Course, "course_1").name == "First"
        only = Achievement.query.filter_by(slug="twice").one()
        # A blank reward means the default of 1
        assert (only.name, only.reward) == ("First", 1)
        db.session.rollback()


def test_a_definition_file_that_cannot_be_used_does_not_stop_the_rest(test_app):
    output = _run_seed(
        test_app,
        challenges_csv=_LEVEL_CSV_HEADER + "Level,level,www.ozaria.com,course_1,desc,Easy,1\n",
        courses_csv=_COURSE_CSV_HEADER + "course_1,First,codecombat.com,\n",
        achievements_csv=_ACHIEVEMENT_CSV_HEADER
        + "fine,Fine,,ducks,1,1,\n"
        + "broken,Broken,,ducks,1,many,\n",
        exit_code=1,
    )

    assert "Seeding failed: achievements." in output
    assert "Successfully inserted 1 new courses" in output
    assert "Error seeding achievements: invalid literal for int()" in output
    assert "Successfully inserted 1 and updated 0 challenges (0 unchanged)." in output
    with test_app.app_context():
        # Nothing from the file that failed is kept
        assert Achievement.query.count() == 0
        db.session.rollback()


def test_the_seed_files_in_the_repository_fit_together():
    courses = _seed_file_rows("courses_seed.csv")
    achievements = _seed_file_rows("achievements_seed.csv")
    levels = _seed_file_rows("level_seed_data.csv")

    course_ids = [row["id"] for row in courses]
    slugs = [row["slug"] for row in achievements]
    assert len(set(course_ids)) == len(course_ids)
    assert len(set(slugs)) == len(slugs)
    assert all(row["id"] and row["name"] and row["domain"] for row in courses)

    # Every seeded level belongs to a seeded course
    assert {row["course_id"] for row in levels} <= set(course_ids)

    # The types the achievement engine knows how to check
    known_types = {
        "ducks",
        "project",
        "progress",
        "chat",
        "consistency",
        "community",
        "session",
        "trade",
        "certificate",
    }
    domains = {row["domain"] for row in courses}
    for row in achievements:
        assert row["name"] and row["type"] in known_types, row["slug"]
        assert int(row["reward"]) >= 0, row["slug"]
        assert int(row["requirement_value"]) >= 1, row["slug"]
        if row["type"] == "certificate":
            # A certificate is found through the course it is for
            assert row["slug"] in course_ids, row["slug"]
        if row["type"] == "progress":
            assert row["source"] in domains, row["slug"]


def test_the_shipped_course_instances_are_skipped_on_a_fresh_database(test_app):
    """Its classrooms are made by an admin, so a fresh install gets none of them."""
    instances = _seed_file_rows("course_instances_seed.csv")
    ids = [row["id"] for row in instances]
    assert ids and len(set(ids)) == len(ids)

    output = _run_seed(
        test_app,
        challenges_csv=None,
        instances_csv=None,
        courses_csv=None,
        achievements_csv=None,
    )

    assert (
        f"Successfully inserted 0 new course instances (skipped {len(instances)} orphan rows)"
        in output
    )
    with test_app.app_context():
        assert CourseInstance.query.count() == 0
        db.session.rollback()


def test_seed_command_csv_exception(test_app):
    runner = test_app.test_cli_runner()
    with patch("os.path.exists", return_value=True), patch("builtins.open", side_effect=IOError("Disk read error")):
        result = runner.invoke(seed_command)
        assert result.exit_code == 1
        assert "Error seeding" in result.output
        assert "Seeding failed: " in result.output

    with test_app.app_context():
        db.session.rollback()


# --- Scheduler gate (T1) -------------------------------------------------------

_BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
_RELOADER_ENV = ("FLASK_ENV", "FLASK_USE_RELOADER", "WERKZEUG_RUN_MAIN", "FLASK_RUN_FROM_CLI")


@contextmanager
def _process_env(**env):
    """Run with exactly these reloader-related variables set (others removed)."""
    with patch.dict(os.environ, env):
        for key in _RELOADER_ENV:
            if key not in env:
                os.environ.pop(key, None)
        yield


def _app_config(**config):
    return SimpleNamespace(config={"TESTING": False, "SCHEDULER_ENABLED": True, **config})


@pytest.mark.parametrize(
    ("env", "config", "argv", "expected"),
    [
        # gunicorn in production: the single worker runs the cleanup
        ({"FLASK_ENV": "production"}, {}, ["gunicorn", "main:app"], True),
        # production never counts as a reloader parent, whatever FLASK_USE_RELOADER says
        ({"FLASK_ENV": "production", "FLASK_USE_RELOADER": "True"}, {}, ["gunicorn"], True),
        # development: the reloader child runs it, the reloader parent does not
        ({"FLASK_ENV": "development", "WERKZEUG_RUN_MAIN": "true"}, {}, ["main.py"], True),
        ({"FLASK_ENV": "development"}, {}, ["main.py"], False),
        ({"FLASK_ENV": "development", "FLASK_USE_RELOADER": "1"}, {}, ["main.py"], False),
        # development without the reloader: the one process runs it
        ({"FLASK_ENV": "development", "FLASK_USE_RELOADER": "False"}, {}, ["main.py"], True),
        # explicit off switch, for all workers but one
        ({"FLASK_ENV": "production"}, {"SCHEDULER_ENABLED": False}, ["gunicorn"], False),
        ({"FLASK_ENV": "development", "WERKZEUG_RUN_MAIN": "true"}, {"SCHEDULER_ENABLED": False}, ["main.py"], False),
        # tests and 'flask db ...' never start it
        ({"FLASK_ENV": "production"}, {"TESTING": True}, ["pytest"], False),
        ({"FLASK_ENV": "production"}, {}, ["flask", "db", "upgrade"], False),
        # a one-off command has no sockets, so its cleanup would close everyone's session
        ({"FLASK_ENV": "production", "FLASK_RUN_FROM_CLI": "true"}, {}, ["flask", "shell"], False),
        ({"FLASK_ENV": "production", "FLASK_RUN_FROM_CLI": "true"}, {}, ["flask", "two-factor-reset", "x"], False),
        ({"FLASK_ENV": "production", "FLASK_RUN_FROM_CLI": "true"}, {}, ["flask", "run"], True),
        ({"FLASK_ENV": "production"}, {}, [os.path.join(_BACKEND_DIR, "reports", "student_cards", "x.py")], False),
        ({"FLASK_ENV": "production"}, {}, [os.path.join(_BACKEND_DIR, "tools", "x.py")], False),
        ({"FLASK_ENV": "production"}, {}, [os.path.join(_BACKEND_DIR, "main.py")], True),
    ],
)
def test_should_start_scheduler_matrix(env, config, argv, expected):
    with _process_env(**env), patch.object(sys, "argv", argv):
        assert _should_start_scheduler(_app_config(**config)) is expected


def test_should_start_scheduler_defaults_to_on_without_config_key():
    with _process_env(FLASK_ENV="production"), patch.object(sys, "argv", ["gunicorn"]):
        assert _should_start_scheduler(SimpleNamespace(config={})) is True


def test_reloader_enabled_follows_main_defaults():
    with _process_env(FLASK_ENV="development"):
        assert reloader_enabled() is True
    with _process_env(FLASK_ENV="production"):
        assert reloader_enabled() is False
    with _process_env():
        assert reloader_enabled() is False  # unset is production
    for value in ("false", "0", "f", "no"):
        with _process_env(FLASK_ENV="development", FLASK_USE_RELOADER=value):
            assert reloader_enabled() is False
    with _process_env(FLASK_ENV="development"), patch.object(sys, "frozen", True, create=True):
        assert reloader_enabled() is False


def test_create_app_starts_scheduler_under_production_defaults():
    with patch.object(scheduler, "start") as start, patch.object(socketio, "init_app"):
        with _process_env(FLASK_ENV="production"), patch.object(sys, "argv", ["gunicorn"]):
            create_app(ProductionConfig)
    start.assert_called_once()


def test_create_app_leaves_scheduler_to_the_reloader_child():
    with patch.object(scheduler, "start") as start, patch.object(socketio, "init_app"):
        with _process_env(FLASK_ENV="development"), patch.object(sys, "argv", ["main.py"]):
            create_app(DevelopmentConfig)
        start.assert_not_called()

        with _process_env(FLASK_ENV="development", WERKZEUG_RUN_MAIN="true"), patch.object(sys, "argv", ["main.py"]):
            create_app(DevelopmentConfig)
        start.assert_called_once()


def test_create_app_does_not_start_scheduler_when_disabled_or_testing():
    class SchedulerOff(ProductionConfig):
        SCHEDULER_ENABLED = False

    with patch.object(scheduler, "start") as start, patch.object(socketio, "init_app"):
        with _process_env(FLASK_ENV="production"), patch.object(sys, "argv", ["gunicorn"]):
            create_app(SchedulerOff)
            create_app(TestingConfig)
    start.assert_not_called()


# --- Configuration from the environment (T1, T2b, T4b, T7) ----------------------

_CONFIG_ENV = (
    "FRONTEND_URL",
    "RATELIMIT_STORAGE_URI",
    "SCHEDULER_ENABLED",
    "SESSION_STALE_TIMEOUT_MINUTES",
    "TRUSTED_PROXY_COUNT",
)


def _load_config(**env):
    """Evaluate application/config.py afresh under the given environment."""
    spec = importlib.util.spec_from_file_location("config_under_test", config_module.__file__)
    module = importlib.util.module_from_spec(spec)
    with patch.dict(os.environ, env), patch("dotenv.load_dotenv"):
        for key in _CONFIG_ENV:
            if key not in env:
                os.environ.pop(key, None)
        spec.loader.exec_module(module)
    return module


def test_config_defaults_keep_todays_production_behaviour():
    cfg = _load_config()

    assert cfg.Config.RATELIMIT_STORAGE_URI == "memory://"
    assert cfg.ProductionConfig.RATELIMIT_STORAGE_URI == "memory://"
    assert cfg.DevelopmentConfig.RATELIMIT_STORAGE_URI == "memory://"
    assert cfg.ProductionConfig.SCHEDULER_ENABLED is True
    assert cfg.ProductionConfig.SESSION_STALE_TIMEOUT_MINUTES == 10
    # nginx is the one proxy in production; nothing is trusted elsewhere
    assert cfg.ProductionConfig.TRUSTED_PROXY_COUNT == 1
    assert cfg.Config.TRUSTED_PROXY_COUNT == 0
    assert cfg.DevelopmentConfig.TRUSTED_PROXY_COUNT == 0
    assert cfg.TestingConfig.TRUSTED_PROXY_COUNT == 0


def test_config_reads_overrides_from_the_environment():
    cfg = _load_config(
        RATELIMIT_STORAGE_URI="redis://localhost:6379/1",
        SESSION_STALE_TIMEOUT_MINUTES="25",
        TRUSTED_PROXY_COUNT="2",
    )

    assert cfg.ProductionConfig.RATELIMIT_STORAGE_URI == "redis://localhost:6379/1"
    assert cfg.ProductionConfig.SESSION_STALE_TIMEOUT_MINUTES == 25
    assert cfg.ProductionConfig.TRUSTED_PROXY_COUNT == 2
    assert _load_config(TRUSTED_PROXY_COUNT="0").ProductionConfig.TRUSTED_PROXY_COUNT == 0


def test_config_frontend_url_defaults_to_the_site_in_production_and_vite_elsewhere():
    cfg = _load_config()

    assert cfg.ProductionConfig.FRONTEND_URL == "https://blossom.benmega.com"
    assert cfg.DevelopmentConfig.FRONTEND_URL == "http://localhost:5173"
    assert cfg.TestingConfig.FRONTEND_URL == "http://localhost:5173"


def test_config_frontend_url_can_be_set_from_the_environment():
    cfg = _load_config(FRONTEND_URL=" https://app.example.test/ ")

    # Whitespace and the trailing slash are dropped
    assert cfg.ProductionConfig.FRONTEND_URL == "https://app.example.test"
    assert cfg.DevelopmentConfig.FRONTEND_URL == "https://app.example.test"
    # A blank value counts as unset
    assert _load_config(FRONTEND_URL="  ").ProductionConfig.FRONTEND_URL == "https://blossom.benmega.com"


def test_frontend_url_joins_the_setting_and_a_page_path(test_app):
    with patch.dict(test_app.config, {"FRONTEND_URL": "https://spa.example.test/"}):
        with test_app.app_context():
            assert frontend_url("profile/jane") == "https://spa.example.test/profile/jane"
            assert frontend_url("/join-class?code=AB3C9") == "https://spa.example.test/join-class?code=AB3C9"
            assert frontend_url() == "https://spa.example.test/"


@pytest.mark.parametrize(
    ("value", "enabled"),
    [
        ("0", False),
        ("false", False),
        ("No", False),
        (" FALSE ", False),
        ("1", True),
        ("true", True),
        ("", True),
    ],
)
def test_config_scheduler_enabled_flag(value, enabled):
    assert _load_config(SCHEDULER_ENABLED=value).Config.SCHEDULER_ENABLED is enabled


def test_create_app_exposes_the_new_settings():
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        app = create_app(TestingConfig)

    assert app.config["RATELIMIT_STORAGE_URI"] == "memory://"
    assert app.config["SESSION_STALE_TIMEOUT_MINUTES"] == 10


# --- Rate limit key (T2c) ---------------------------------------------------------


def test_rate_limit_key_is_per_user_when_logged_in_and_per_address_otherwise():
    app = Flask(__name__)
    app.secret_key = "test"

    with app.test_request_context(environ_base={"REMOTE_ADDR": "10.1.2.3"}):
        assert rate_limit_key() == "10.1.2.3"
        session["user"] = 7
        assert rate_limit_key() == "user:7"
        session["user"] = 8
        assert rate_limit_key() == "user:8"
        session.pop("user")
        assert rate_limit_key() == "10.1.2.3"


def test_global_limiter_uses_the_rate_limit_key():
    assert limiter._key_func is rate_limit_key


def test_users_on_one_address_get_independent_buckets():
    app = Flask(__name__)
    app.secret_key = "test"
    own_limiter = Limiter(rate_limit_key, app=app, storage_uri="memory://")

    @app.route("/limited")
    @own_limiter.limit("2 per minute")
    def limited():
        return "ok"

    def hit(client):
        return client.get("/limited", environ_base={"REMOTE_ADDR": "10.0.0.1"}).status_code

    def logged_in_client(user_id):
        client = app.test_client()
        with client.session_transaction() as sess:
            sess["user"] = user_id
        return client

    user_1, user_2, anonymous = logged_in_client(1), logged_in_client(2), app.test_client()

    assert [hit(user_1) for _ in range(3)] == [200, 200, 429]
    # Same address, but user 2 has a bucket of their own
    assert [hit(user_2) for _ in range(3)] == [200, 200, 429]
    # Anonymous requests are still bucketed by address, apart from both users
    assert [hit(anonymous) for _ in range(3)] == [200, 200, 429]
    other_address = anonymous.get("/limited", environ_base={"REMOTE_ADDR": "10.0.0.2"})
    assert other_address.status_code == 200


@pytest.mark.parametrize(
    ("path", "limit"),
    [
        ("/user/login", 10),
        ("/user/signup", 5),
        ("/api/auth/cognito/register", 10),
        ("/api/auth/cognito/verify", 10),
        ("/api/auth/cognito/login", 20),
        ("/api/auth/cognito/forgot-password", 5),
        ("/api/auth/cognito/confirm-forgot-password", 10),
    ],
)
def test_credential_routes_stay_keyed_by_address(rate_limited_app, path, limit):
    # An open session must not buy extra attempts: every user on one address
    # shares the bucket of the login/signup/Cognito routes.
    def post_as(user_id):
        client = rate_limited_app.test_client()
        if user_id is not None:
            with client.session_transaction() as sess:
                sess["user"] = user_id
        return client.post(path, json={}).status_code

    assert all(post_as(1) != 429 for _ in range(limit))
    assert post_as(1) == 429
    assert post_as(2) == 429
    assert post_as(None) == 429


def test_rate_limit_response_is_neutral_and_says_when_to_retry(rate_limited_app):
    client = rate_limited_app.test_client()
    for _ in range(10):
        client.post("/user/login", json={"username": "nobody", "password": "wrong-password"})
    throttled = client.post("/user/login", json={"username": "nobody", "password": "wrong-password"})

    assert throttled.status_code == 429
    body = throttled.get_json()
    assert "messages" not in body["message"]
    assert isinstance(body["retry_after"], int)
    assert 1 <= body["retry_after"] <= 60
    assert throttled.headers["Retry-After"] == str(body["retry_after"])


def test_api_errors_are_json_and_other_errors_keep_their_page(rate_limited_app):
    @rate_limited_app.route("/api/_test_boom")
    def boom():
        raise RuntimeError("secret detail")

    @rate_limited_app.route("/_test_page_boom")
    def page_boom():
        raise RuntimeError("secret detail")

    client = rate_limited_app.test_client()

    failed = client.get("/api/_test_boom")
    assert failed.status_code == 500
    assert failed.get_json() == {"error": "Internal server error"}

    # Only the catch-all page answers an unknown path, and it takes GET alone
    wrong_method = client.post("/api/_test_nothing_here")
    assert wrong_method.status_code == 405
    assert "error" in wrong_method.get_json()

    # Outside /api the exception still propagates (and is a 500 page in production)
    with pytest.raises(RuntimeError):
        client.get("/_test_page_boom")


def test_an_id_no_row_can_have_is_a_404_on_every_route(client, sample_admin, test_app):
    with client.session_transaction() as sess:
        sess["user"] = sample_admin.id

    answers = {}
    for rule in test_app.url_map.iter_rules():
        if "<int:" in rule.rule:
            url = re.sub(r"<int:\w+>", str(SQLITE_MAX_INT + 1), rule.rule)
            url = re.sub(r"<[^>]+>", "x", url)
            for method in rule.methods - {"HEAD", "OPTIONS"}:
                answers[method, url] = client.open(url, method=method).status_code

    assert {"GET", "POST", "PUT", "DELETE"} <= {method for method, _url in answers}
    assert {call: status for call, status in answers.items() if status != 404} == {}

    # The largest id a row can have still reaches the view, which knows no such attempt
    last = client.get(f"/api/quizzes/attempts/{SQLITE_MAX_INT}")
    assert (last.status_code, last.get_json()["error"]) == (404, "Attempt not found")


@pytest.mark.parametrize("length, warned", [(8, True), (31, True), (32, False), (64, False)])
def test_production_boot_warns_about_a_short_secret_key(caplog, length, warned):
    class KeyConfig(ProductionConfig):
        SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"
        SECRET_KEY = "k" * length

    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        with patch.dict(os.environ, {"FLASK_ENV": "production"}):
            create_app(KeyConfig)

    assert ("SECRET_KEY is shorter than" in caplog.text) is warned
    assert "kkkkkkkk" not in caplog.text
