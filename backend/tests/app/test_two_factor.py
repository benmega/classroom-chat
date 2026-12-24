"""Admin two-factor sign-in (application/services/two_factor.py).

TestingConfig turns the requirement off, because most tests sign in by writing
the session; every test here turns it back on.
"""

import time
from urllib.parse import unquote

import pyotp
import pytest
from application.config import Config, DevelopmentConfig, ProductionConfig, TestingConfig
from application.extensions import db, socketio
from application.models.user import User
from application.services import two_factor

ADMIN_PAGE = "/api/admin/crud/schema/user"
RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # RFC 6238's SHA-1 key, "12345678901234567890"


@pytest.fixture(autouse=True)
def two_factor_on(test_app, monkeypatch):
    monkeypatch.setitem(test_app.config, "ADMIN_TWO_FACTOR_REQUIRED", True)


@pytest.fixture
def admin(init_db):
    user = User(username="teacher", role="admin", is_approved=True)
    user.set_password("admin-password")
    db.session.add(user)
    db.session.commit()
    return user


@pytest.fixture
def enrolled_admin(admin):
    admin.totp_secret = pyotp.random_base32()
    db.session.commit()
    return admin


def _password(client, username="teacher", password="admin-password"):
    return client.post("/user/login", json={"username": username, "password": password})


def _code(client, code):
    return client.post("/user/login/two-factor", json={"code": code})


def _signed_in_user(client):
    with client.session_transaction() as sess:
        return sess.get("user")


# ---- The codes ----------------------------------------------------------------------


def test_codes_follow_rfc_6238():
    # RFC 6238 appendix B, SHA-1, last six digits
    assert two_factor.matching_step(RFC_SECRET, "287082", now=59) == 1
    assert two_factor.matching_step(RFC_SECRET, "081804", now=1111111109) == 37037036


def test_a_code_from_the_step_either_side_passes_but_not_two_away():
    totp = pyotp.TOTP(RFC_SECRET)
    now = 1_700_000_000
    step = now // 30
    for offset in (-1, 0, 1):
        assert two_factor.matching_step(RFC_SECRET, totp.generate_otp(step + offset), now=now) == step + offset
    for offset in (-2, 2):
        assert two_factor.matching_step(RFC_SECRET, totp.generate_otp(step + offset), now=now) is None


def test_a_code_is_refused_once_its_step_is_used():
    totp = pyotp.TOTP(RFC_SECRET)
    now = 1_700_000_000
    code = totp.generate_otp(now // 30)
    assert two_factor.matching_step(RFC_SECRET, code, after_step=now // 30, now=now) is None
    assert two_factor.matching_step(RFC_SECRET, code, after_step=now // 30 - 1, now=now) == now // 30


@pytest.mark.parametrize("code", [None, "", "12345", "1234567", "12a456", 123456])
def test_anything_but_six_digits_is_refused(code):
    assert two_factor.matching_step(RFC_SECRET, code, now=59) is None


def test_spaces_in_a_code_are_ignored():
    assert two_factor.matching_step(RFC_SECRET, " 287 082 ", now=59) == 1


def test_only_testing_turns_the_requirement_off():
    assert Config.ADMIN_TWO_FACTOR_REQUIRED is True
    assert DevelopmentConfig.ADMIN_TWO_FACTOR_REQUIRED is True
    assert ProductionConfig.ADMIN_TWO_FACTOR_REQUIRED is True
    assert TestingConfig.ADMIN_TWO_FACTOR_REQUIRED is False


# ---- Setting up an authenticator ------------------------------------------------------


def test_an_admin_without_an_authenticator_gets_a_qr_code_and_no_session(client, admin):
    response = _password(client)

    assert response.status_code == 200
    body = response.get_json()
    assert body["two_factor"] == "setup"
    assert len(body["secret"]) == 32
    assert body["qr"].startswith("data:image/svg+xml")
    # Its own white ground, so it scans whatever the page behind it
    assert "<path fill='#fff' d='M0 0h" in unquote(body["qr"])
    assert "user" not in body
    assert _signed_in_user(client) is None
    assert client.get("/user/api/auth/status").get_json()["data"]["logged_in"] is False
    db.session.refresh(admin)
    assert admin.totp_secret is None


def test_the_first_right_code_saves_the_authenticator_and_signs_in(client, admin):
    secret = _password(client).get_json()["secret"]

    response = _code(client, pyotp.TOTP(secret).now())

    assert response.status_code == 200
    assert response.get_json()["user"]["username"] == "teacher"
    assert _signed_in_user(client) == admin.id
    db.session.refresh(admin)
    assert admin.totp_secret == secret
    assert admin.totp_last_step is not None
    assert client.get(ADMIN_PAGE).status_code == 200


def test_a_wrong_setup_code_saves_nothing(client, admin):
    secret = _password(client).get_json()["secret"]
    wrong = "000000" if pyotp.TOTP(secret).now() != "000000" else "111111"

    response = _code(client, wrong)

    assert response.status_code == 401
    assert response.get_json() == {"error": "Wrong code."}
    assert _signed_in_user(client) is None
    db.session.refresh(admin)
    assert admin.totp_secret is None
    # The code step stays open for another try
    assert _code(client, pyotp.TOTP(secret).now()).status_code == 200


def test_a_setup_cannot_replace_an_authenticator_saved_meanwhile(client, admin):
    secret = _password(client).get_json()["secret"]
    admin.totp_secret = pyotp.random_base32()
    db.session.commit()

    response = _code(client, pyotp.TOTP(secret).now())

    assert response.status_code == 401
    assert response.get_json()["expired"] is True
    db.session.refresh(admin)
    assert admin.totp_secret != secret


# ---- Signing in with one ----------------------------------------------------------


def test_an_enrolled_admin_is_asked_for_a_code_only(client, enrolled_admin):
    response = _password(client)

    assert response.get_json() == {"two_factor": "verify"}
    assert _signed_in_user(client) is None

    response = _code(client, pyotp.TOTP(enrolled_admin.totp_secret).now())
    assert response.status_code == 200
    assert _signed_in_user(client) == enrolled_admin.id
    assert client.get(ADMIN_PAGE).status_code == 200


def test_a_wrong_password_never_reaches_the_code_step(client, enrolled_admin):
    assert _password(client, password="nope").status_code == 401
    response = _code(client, pyotp.TOTP(enrolled_admin.totp_secret).now())
    assert response.status_code == 401
    assert response.get_json()["expired"] is True


def test_a_code_works_once(test_app, enrolled_admin):
    code = pyotp.TOTP(enrolled_admin.totp_secret).now()
    first, second = test_app.test_client(), test_app.test_client()
    _password(first)
    _password(second)

    assert _code(first, code).status_code == 200
    response = _code(second, code)

    assert response.status_code == 401
    assert response.get_json() == {"error": "Wrong code."}
    assert _signed_in_user(second) is None


def test_the_code_step_closes_after_five_minutes(client, enrolled_admin):
    _password(client)
    with client.session_transaction() as sess:
        pending = sess[two_factor.PENDING_KEY]
        pending["since"] = int(time.time()) - two_factor.PENDING_SECONDS - 1
        sess[two_factor.PENDING_KEY] = pending

    response = _code(client, pyotp.TOTP(enrolled_admin.totp_secret).now())

    assert response.status_code == 401
    assert response.get_json() == {"error": "Log in again.", "expired": True}
    assert _signed_in_user(client) is None


def test_an_admin_demoted_during_the_code_step_must_log_in_again(client, enrolled_admin):
    _password(client)
    enrolled_admin.role = "student"
    db.session.commit()

    response = _code(client, pyotp.TOTP(enrolled_admin.totp_secret).now())

    assert response.status_code == 401
    assert response.get_json()["expired"] is True


def test_students_sign_in_with_a_password_alone(client, init_db):
    student = User(username="pupil", role="student", is_approved=True)
    student.set_password("student-password")
    db.session.add(student)
    db.session.commit()

    response = _password(client, "pupil", "student-password")

    assert response.status_code == 200
    assert response.get_json()["user"]["username"] == "pupil"
    assert _signed_in_user(client) == student.id


def test_logout_forgets_the_code_step(client, enrolled_admin):
    _password(client)
    _code(client, pyotp.TOTP(enrolled_admin.totp_secret).now())

    client.post("/user/logout", headers={"Accept": "application/json"})

    with client.session_transaction() as sess:
        assert two_factor.VERIFIED_KEY not in sess
        assert two_factor.PENDING_KEY not in sess
        assert "user" not in sess


# ---- Sessions without the code step ---------------------------------------------------


def test_an_admin_session_without_the_code_step_is_signed_out(client, enrolled_admin):
    # A session from before admins needed a code
    with client.session_transaction() as sess:
        sess["user"] = enrolled_admin.id

    assert client.get(ADMIN_PAGE).status_code == 401
    assert _signed_in_user(client) is None
    assert client.get("/user/api/auth/status").get_json()["data"]["logged_in"] is False


def test_the_code_step_counts_only_for_the_user_who_passed_it(client, enrolled_admin):
    with client.session_transaction() as sess:
        sess["user"] = enrolled_admin.id
        sess[two_factor.VERIFIED_KEY] = enrolled_admin.id + 1

    assert client.get(ADMIN_PAGE).status_code == 401


def test_student_sessions_need_no_code_step(client, init_db):
    student = User(username="pupil", role="student", is_approved=True)
    student.set_password("student-password")
    db.session.add(student)
    db.session.commit()
    with client.session_transaction() as sess:
        sess["user"] = student.id

    status = client.get("/user/api/auth/status").get_json()["data"]
    assert status["logged_in"] is True


def test_a_socket_without_the_code_step_is_refused(test_app, enrolled_admin):
    flask_client = test_app.test_client()
    with flask_client.session_transaction() as sess:
        sess["user"] = enrolled_admin.id

    socket_client = socketio.test_client(test_app, flask_test_client=flask_client)

    assert not socket_client.is_connected()


def test_a_socket_after_the_code_step_connects(test_app, enrolled_admin):
    flask_client = test_app.test_client()
    _password(flask_client)
    _code(flask_client, pyotp.TOTP(enrolled_admin.totp_secret).now())

    socket_client = socketio.test_client(test_app, flask_test_client=flask_client)

    assert socket_client.is_connected()
    socket_client.disconnect()


# ---- Rate limit -------------------------------------------------------------------


def test_codes_are_limited_per_account_whatever_the_address(rate_limited_app):
    client = rate_limited_app.test_client()

    def attempt(n):
        # The same pending login each time, as a replayed session cookie would carry
        with client.session_transaction() as sess:
            sess[two_factor.PENDING_KEY] = {"user": 5, "since": int(time.time()), "ducks": 1}
        return client.post(
            "/user/login/two-factor",
            json={"code": "000000"},
            environ_base={"REMOTE_ADDR": f"10.0.1.{n}"},
        ).status_code

    assert [attempt(n) for n in range(10)] == [401] * 10
    assert attempt(10) == 429


# ---- Losing the phone -----------------------------------------------------------------


def test_the_reset_command_removes_the_authenticator(test_app, enrolled_admin):
    enrolled_admin.totp_last_step = 1
    db.session.commit()

    result = test_app.test_cli_runner().invoke(two_factor.two_factor_reset_command, ["Teacher"])

    assert result.exit_code == 0, result.output
    db.session.refresh(enrolled_admin)
    assert enrolled_admin.totp_secret is None
    assert enrolled_admin.totp_last_step is None


def test_the_reset_command_names_an_unknown_user(test_app, init_db):
    result = test_app.test_cli_runner().invoke(two_factor.two_factor_reset_command, ["nobody"])

    assert result.exit_code != 0
    assert "No user nobody" in result.output


# ---- The secret stays out of the admin CRUD ------------------------------------------


def test_the_admin_crud_neither_shows_nor_sets_the_secret(client, enrolled_admin):
    secret = enrolled_admin.totp_secret
    _password(client)
    _code(client, pyotp.TOTP(secret).now())

    record = client.get(f"/api/admin/crud/user/{enrolled_admin.id}").get_json()
    assert "totp_secret" not in record
    assert "totp_last_step" not in record
    names = {field["name"] for field in client.get(ADMIN_PAGE).get_json()["fields"]}
    assert not names & {"totp_secret", "totp_last_step"}

    response = client.put(
        f"/api/admin/crud/user/{enrolled_admin.id}", json={**record, "totp_secret": "A" * 32}
    )
    assert response.status_code == 200
    db.session.refresh(enrolled_admin)
    assert enrolled_admin.totp_secret == secret


@pytest.mark.parametrize("body", [["x"], "123", 5])
def test_a_body_that_is_not_an_object_is_refused_not_a_crash(client, admin, body):
    assert client.post("/user/login", json=body).status_code == 400
    assert client.post("/user/login/two-factor", json=body).status_code == 401


def test_digits_of_another_script_are_a_wrong_code(client, enrolled_admin):
    _password(client)

    response = _code(client, "\u00b9\u00b2\u00b3\u2074\u2075\u2076")

    assert response.status_code == 401
    assert response.get_json() == {"error": "Wrong code."}


def test_an_authenticator_reset_during_the_code_step_means_log_in_again(client, enrolled_admin):
    _password(client)
    enrolled_admin.totp_secret = None
    db.session.commit()

    response = _code(client, "123456")

    assert response.status_code == 401
    assert response.get_json() == {"error": "Log in again.", "expired": True}
    with client.session_transaction() as sess:
        assert two_factor.PENDING_KEY not in sess
