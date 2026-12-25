import os
from unittest.mock import patch

import pytest
from application import create_app
from application.config import ProductionConfig, TestingConfig
from application.extensions import db, scheduler, socketio
from application.models.user import User
from application.routes.dev_login_routes import _is_dev_environment


@pytest.fixture
def make_agent_users(init_db):
    admin = User(username="ben", role="admin", is_approved=True)
    admin.set_password("pass123")
    student = User(username="blossomstudent01", role="student", is_approved=True)
    student.set_password("pass123")
    parent = User(username="test_parent", role="parent", is_approved=True)
    parent.set_password("pass123")
    db.session.add_all([admin, student, parent])
    db.session.commit()
    return admin, student, parent


def test_dev_login_disabled_in_production(client, make_agent_users):
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=False
    ):
        resp = client.get("/dev-login?role=admin")
        assert resp.status_code == 403
        assert "disabled in production" in resp.json["error"]

        resp = client.get("/api/dev-login?role=admin")
        assert resp.status_code == 403
        assert "disabled in production" in resp.json["error"]


def test_dev_login_non_local_blocked(client, make_agent_users):
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.get(
            "/dev-login?role=admin", environ_overrides={"REMOTE_ADDR": "192.168.1.10"}
        )
        assert resp.status_code == 403
        assert "only accessible from localhost" in resp.json["error"]

        resp = client.get(
            "/api/dev-login?role=admin",
            environ_overrides={"REMOTE_ADDR": "192.168.1.10"},
        )
        assert resp.status_code == 403
        assert "only accessible from localhost" in resp.json["error"]


def test_dev_login_unknown_role(client, make_agent_users):
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.get("/api/dev-login?role=unknown")
        assert resp.status_code == 400
        assert "Unknown role" in resp.json["error"]


def test_dev_login_missing_user_in_db(client, init_db):
    # No users seeded in DB
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.get("/api/dev-login?role=admin")
        assert resp.status_code == 404
        assert "not found in the database" in resp.json["error"]


def test_dev_login_success_get_and_post(client, make_agent_users):
    _admin, _student, _parent = make_agent_users
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.get("/api/dev-login?role=admin")
        assert resp.status_code == 200
        # Should render HTML template for GET /api/dev-login or /dev-login
        assert b"admin" in resp.data or b"5173" in resp.data

        resp = client.post("/api/dev-login", json={"role": "student"})
        assert resp.status_code == 200
        assert resp.json["success"] is True
        assert resp.json["role"] == "student"
        assert resp.json["user"]["username"] == "blossomstudent01"

        resp = client.get("/dev-login?role=parent")
        assert resp.status_code == 200


@pytest.mark.parametrize("url", ["/dev-login", "/api/dev-login"])
@pytest.mark.parametrize(
    "role, page",
    [
        ("admin", "admin/dashboard"),
        ("parent", "parent/dashboard"),
        ("student", "chat"),
    ],
)
def test_dev_login_get_redirects_to_role_page(client, make_agent_users, url, role, page):
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.get(f"{url}?role={role}")

    assert resp.status_code == 200
    assert f'const redirectUrl = "http://localhost:5173/{page}";'.encode() in resp.data
    assert b"const error = null;" in resp.data


def test_dev_login_redirect_follows_the_vite_dev_url(client, make_agent_users):
    with (
        patch(
            "application.routes.dev_login_routes._is_dev_environment",
            return_value=True,
        ),
        patch("application.routes.dev_login_routes.VITE_DEV_URL", "http://localhost:5199"),
    ):
        resp = client.get("/dev-login?role=student")

    assert b'const redirectUrl = "http://localhost:5199/chat";' in resp.data


@pytest.mark.parametrize("role", [5, ["admin"], {"role": "admin"}, True, 1.5])
def test_dev_login_post_with_a_non_string_role_is_a_400(client, make_agent_users, role):
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.post("/api/dev-login", json={"role": role})

    assert resp.status_code == 400
    assert "Unknown role" in resp.json["error"]
    with client.session_transaction() as sess:
        assert "user" not in sess


@pytest.mark.parametrize("body", [{}, {"role": None}, [1, 2], "student", 7, None])
def test_dev_login_post_without_a_usable_role_defaults_to_admin(
    client, make_agent_users, body
):
    """A body without a role (or not even an object) never raises; it means 'admin'."""
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.post("/api/dev-login", json=body)

    assert resp.status_code == 200
    assert resp.json["role"] == "admin"


def test_dev_login_post_role_is_case_insensitive(client, make_agent_users):
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.post("/api/dev-login", json={"role": "STUDENT"})

    assert resp.status_code == 200
    assert resp.json["role"] == "student"


@pytest.mark.parametrize("url", ["/dev-login", "/api/dev-login"])
def test_dev_login_get_establishes_session(client, make_agent_users, url):
    admin, _student, _parent = make_agent_users
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.get(f"{url}?role=admin")

    assert resp.status_code == 200
    with client.session_transaction() as sess:
        assert sess["user"] == admin.id
        # Left over from the removed Conversation model; nothing reads it any more
        assert "conversation_id" not in sess


def test_browser_dev_login_shows_errors_on_the_page(client, make_agent_users):
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.get("/dev-login?role=unknown")
        assert resp.status_code == 200
        assert b"Unknown role" in resp.data

    with client.session_transaction() as sess:
        assert "user" not in sess


def test_browser_dev_login_missing_user_shows_error_on_the_page(client, init_db):
    with patch(
        "application.routes.dev_login_routes._is_dev_environment", return_value=True
    ):
        resp = client.get("/dev-login?role=admin")

    assert resp.status_code == 200
    assert b"not found in DB" in resp.data
    with client.session_transaction() as sess:
        assert "user" not in sess


# --- the real guard: nothing below patches _is_dev_environment -------------------


def _set_environment(monkeypatch, test_app, flask_env, debug):
    if flask_env is None:
        monkeypatch.delenv("FLASK_ENV", raising=False)
    else:
        monkeypatch.setenv("FLASK_ENV", flask_env)
    monkeypatch.setitem(test_app.config, "DEBUG", debug)


def _assert_nobody_logged_in(client):
    with client.session_transaction() as sess:
        assert "user" not in sess


def test_testing_config_does_not_turn_debug_on():
    assert getattr(TestingConfig, "DEBUG", False) is not True


@pytest.mark.parametrize("url", ["/dev-login", "/api/dev-login"])
def test_dev_login_get_is_refused_by_the_real_guard_when_debug_is_off(
    client, test_app, make_agent_users, monkeypatch, url
):
    _set_environment(monkeypatch, test_app, "development", False)

    resp = client.get(f"{url}?role=admin")

    assert resp.status_code == 403
    assert "disabled in production" in resp.json["error"]
    _assert_nobody_logged_in(client)


def test_dev_login_post_is_refused_by_the_real_guard_when_debug_is_off(
    client, test_app, make_agent_users, monkeypatch
):
    _set_environment(monkeypatch, test_app, "development", False)

    resp = client.post("/api/dev-login", json={"role": "admin"})

    assert resp.status_code == 403
    assert "disabled in production" in resp.json["error"]
    _assert_nobody_logged_in(client)


def test_dev_login_stays_refused_in_production_even_with_debug_on(
    client, test_app, make_agent_users, monkeypatch
):
    _set_environment(monkeypatch, test_app, "production", True)

    for resp in (
        client.get("/dev-login?role=admin"),
        client.get("/api/dev-login?role=admin"),
        client.post("/api/dev-login", json={"role": "admin"}),
    ):
        assert resp.status_code == 403
        assert "disabled in production" in resp.json["error"]
    _assert_nobody_logged_in(client)


def test_dev_login_works_when_the_real_guard_sees_a_local_development_request(
    client, test_app, make_agent_users, monkeypatch
):
    _admin, student, _parent = make_agent_users
    _set_environment(monkeypatch, test_app, "development", True)

    resp = client.post("/api/dev-login", json={"role": "student"})

    assert resp.status_code == 200
    assert resp.json["success"] is True
    with client.session_transaction() as sess:
        assert sess["user"] == student.id


def test_dev_login_refuses_a_remote_request_even_in_development(
    client, test_app, make_agent_users, monkeypatch
):
    _set_environment(monkeypatch, test_app, "development", True)

    resp = client.post(
        "/api/dev-login",
        json={"role": "admin"},
        environ_overrides={"REMOTE_ADDR": "203.0.113.9"},
    )

    assert resp.status_code == 403
    assert "only accessible from localhost" in resp.json["error"]
    _assert_nobody_logged_in(client)


@pytest.mark.parametrize("url", ["/dev-login", "/api/dev-login"])
@pytest.mark.parametrize(
    "headers",
    [
        {"X-Forwarded-For": "192.168.1.10"},
        {"X-Forwarded-For": "::ffff:192.168.1.10"},
        # The caller sent the header itself; the proxy added the address it saw
        {"X-Forwarded-For": "127.0.0.1,192.168.1.10"},
        # Two proxies on this machine: the second one saw the first, not the caller
        {"X-Forwarded-For": "192.168.1.10, 127.0.0.1"},
        {"X-Real-IP": "192.168.1.10"},
        {"Forwarded": "for=192.168.1.10"},
    ],
)
def test_dev_login_refuses_a_remote_caller_behind_a_proxy_on_this_machine(
    client, test_app, make_agent_users, monkeypatch, url, headers
):
    """The Vite dev server connects from 127.0.0.1 for every caller it forwards."""
    _set_environment(monkeypatch, test_app, "development", True)

    resp = client.get(
        f"{url}?role=admin", headers=headers, environ_overrides={"REMOTE_ADDR": "127.0.0.1"}
    )

    assert resp.status_code == 403
    assert "only accessible from localhost" in resp.json["error"]
    _assert_nobody_logged_in(client)


@pytest.mark.parametrize("address", ["127.0.0.1", "::1", "::ffff:127.0.0.1"])
def test_dev_login_works_for_a_local_caller_behind_a_proxy_on_this_machine(
    client, test_app, make_agent_users, monkeypatch, address
):
    _admin, student, _parent = make_agent_users
    _set_environment(monkeypatch, test_app, "development", True)

    resp = client.post(
        "/api/dev-login",
        json={"role": "student"},
        headers={"X-Forwarded-For": address},
        environ_overrides={"REMOTE_ADDR": "127.0.0.1"},
    )

    assert resp.status_code == 200
    with client.session_transaction() as sess:
        assert sess["user"] == student.id


@pytest.mark.parametrize(
    "flask_env, debug, expected",
    [
        ("development", True, True),
        (None, True, False),  # FLASK_ENV unset fails closed
        ("devel", True, False),
        ("Development", True, True),
        ("testing", True, True),
        ("production", True, False),
        ("PRODUCTION", True, False),
        ("development", False, False),
        (None, False, False),
        ("development", None, False),
        # Only the real True counts, not any truthy value
        ("development", 1, False),
        ("development", "true", False),
    ],
)
def test_is_dev_environment_needs_debug_and_a_non_production_env(
    test_app, monkeypatch, flask_env, debug, expected
):
    _set_environment(monkeypatch, test_app, flask_env, debug)

    with test_app.test_request_context("/"):
        assert _is_dev_environment() is expected


def _build_app(config_class, flask_env):
    with (
        patch.object(scheduler, "start"),
        patch.object(socketio, "init_app"),
        patch.dict(os.environ, {} if flask_env is None else {"FLASK_ENV": flask_env}),
    ):
        if flask_env is None:
            os.environ.pop("FLASK_ENV", None)
        return create_app(config_class)


def test_dev_login_blueprint_is_not_registered_in_a_production_app():
    class InMemoryProduction(ProductionConfig):
        SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"

    app = _build_app(InMemoryProduction, "production")

    assert "dev_login" not in app.blueprints
    rules = {rule.rule for rule in app.url_map.iter_rules()}
    assert not rules & {"/dev-login", "/api/dev-login"}


@pytest.mark.parametrize("flask_env", [None, "", "prod", "stagign"])
def test_dev_login_blueprint_is_not_registered_when_flask_env_is_unset_or_unknown(flask_env):
    class InMemory(ProductionConfig):
        SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"

    app = _build_app(InMemory, flask_env)

    assert "dev_login" not in app.blueprints


@pytest.mark.parametrize("flask_env", ["development", "testing"])
def test_dev_login_blueprint_is_registered_outside_production(flask_env):
    app = _build_app(TestingConfig, flask_env)

    assert "dev_login" in app.blueprints
    rules = {rule.rule for rule in app.url_map.iter_rules()}
    assert {"/dev-login", "/api/dev-login"} <= rules
