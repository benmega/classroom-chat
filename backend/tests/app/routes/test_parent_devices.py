"""
A device token starts a parent's session without the password, until something
ends it: ninety days unused, the account changing, or the device signing out.
"""

import hashlib
import json
from datetime import timedelta
from unittest.mock import patch

import pytest
from application.extensions import db
from application.models.parent_device import ParentDevice
from application.models.session_log import SessionLog
from application.models.user import User
from application.services import two_factor
from application.utilities.helper_functions import utcnow_naive
from botocore.exceptions import ClientError
from tests.factories import AdminFactory, ParentFactory, UserFactory

REGISTER = "/api/parents/devices"
EXCHANGE = "/api/parents/devices/session"
DROP = "/api/parents/devices/drop"
PUSH = "/api/parents/devices/push"

# The routes a token opens, each with its method
TOKEN_ROUTES = [("POST", EXCHANGE), ("POST", DROP), ("PUT", PUSH)]
# Those that ask for a token that still works
WORKING_TOKEN_ROUTES = [("POST", EXCHANGE, {}), ("PUT", PUSH, {"push_address": "phone-1"})]

SIGN_IN_AGAIN = {"status": "error", "data": None, "error": "Sign in again."}


def _sign_in(client, user_id):
    with client.session_transaction() as sess:
        sess["user"] = user_id


def _client_of(app, user_id):
    client = app.test_client()
    _sign_in(client, user_id)
    return client


def _register(app, parent_id):
    response = _client_of(app, parent_id).post(REGISTER, json={})
    assert response.status_code == 201, response.get_json()
    return response.get_json()["data"]["token"]


def _exchange(app, token):
    return app.test_client().post(EXCHANGE, json={"token": token})


def _phone_with(app, token):
    """A phone whose session was started with its device token."""
    phone = app.test_client()
    assert phone.post(EXCHANGE, json={"token": token}).status_code == 200
    return phone


def _is_signed_in(client):
    return client.get("/api/parents/children").status_code == 200


def _device_count(parent_id):
    return ParentDevice.query.filter_by(parent_id=parent_id).count()


def _devices_oldest_first():
    return ParentDevice.query.order_by(ParentDevice.id).all()


def test_a_token_is_returned_and_only_its_hash_is_stored(app, init_db):
    token = _register(app, ParentFactory().id)

    device = ParentDevice.query.one()
    assert len(token) >= 43  # 32 random bytes
    assert device.token_hash == hashlib.sha256(token.encode()).hexdigest()
    assert token not in [getattr(device, column.key) for column in ParentDevice.__table__.columns]
    assert device.expires_at - device.last_used_at == timedelta(days=90)


def test_an_exchanged_session_reads_the_children(app, init_db):
    parent, child = ParentFactory(), UserFactory()
    parent.children.append(child)
    db.session.commit()
    parent_id, child_id = parent.id, child.id
    token = _register(app, parent_id)

    device = app.test_client()
    response = device.post(EXCHANGE, json={"token": token})

    assert response.status_code == 200
    assert response.get_json() == {"status": "success", "data": {"role": "parent"}, "error": None}
    children = device.get("/api/parents/children").get_json()["data"]["children"]
    assert [c["id"] for c in children] == [child_id]
    with device.session_transaction() as sess:
        assert sess["user"] == parent_id
        assert sess.permanent


def test_an_exchange_drops_a_half_finished_two_factor_sign_in(app, client, init_db):
    token = _register(app, ParentFactory().id)
    with client.session_transaction() as sess:
        sess[two_factor.PENDING_KEY] = {"user": 1}

    assert client.post(EXCHANGE, json={"token": token}).status_code == 200

    with client.session_transaction() as sess:
        assert two_factor.PENDING_KEY not in sess


def test_an_exchange_renews_the_device_but_is_not_a_visit(app, init_db):
    parent_id = ParentFactory().id
    token = _register(app, parent_id)
    device = ParentDevice.query.one()
    device.last_used_at = utcnow_naive() - timedelta(days=89)
    device.expires_at = utcnow_naive() + timedelta(days=1)
    db.session.commit()

    before = utcnow_naive()
    assert _exchange(app, token).status_code == 200

    device = ParentDevice.query.one()
    assert device.last_used_at >= before
    assert device.expires_at - device.last_used_at == timedelta(days=90)
    assert not db.session.get(User, parent_id).is_online
    assert SessionLog.query.count() == 0


def _past_its_expiry(parent):
    ParentDevice.query.update({"expires_at": utcnow_naive()})


def _unapproved_without_the_event(parent):
    User.query.filter_by(id=parent.id).update({"is_approved": False})


def _other_role_without_the_event(parent):
    User.query.filter_by(id=parent.id).update({"role": "observer"})


def _unapproved(parent):
    parent.is_approved = False


def _other_role(parent):
    parent.role = "student"


def _deleted(parent):
    db.session.delete(parent)


@pytest.mark.parametrize(("method", "path", "more"), WORKING_TOKEN_ROUTES)
@pytest.mark.parametrize(
    "ends_it",
    [
        _past_its_expiry,
        _unapproved_without_the_event,
        _other_role_without_the_event,
        _unapproved,
        _other_role,
        _deleted,
    ],
)
def test_every_token_that_no_longer_works_is_answered_alike(
    app, client, init_db, ends_it, method, path, more
):
    parent = ParentFactory()
    token = _register(app, parent.id)
    ends_it(parent)
    db.session.commit()

    for attempt in (token, "never-issued"):
        response = client.open(path, method=method, json={"token": attempt, **more})
        assert (response.status_code, response.get_json()) == (401, SIGN_IN_AGAIN)
    with client.session_transaction() as sess:
        assert "user" not in sess


@pytest.mark.parametrize(("method", "path", "more"), WORKING_TOKEN_ROUTES)
def test_an_expired_device_is_deleted_when_it_is_used(app, init_db, method, path, more):
    parent_id = ParentFactory().id
    token = _register(app, parent_id)
    _past_its_expiry(None)
    db.session.commit()

    app.test_client().open(path, method=method, json={"token": token, **more})

    assert _device_count(parent_id) == 0


@pytest.mark.parametrize(
    "who",
    [
        {"role": "student"},
        {"role": "observer"},
        {"role": "admin"},
        {"role": "parent", "is_approved": False},
    ],
)
def test_only_an_approved_parent_registers_a_device(app, init_db, who):
    response = _client_of(app, UserFactory(**who).id).post(REGISTER, json={})

    assert response.status_code == 403
    assert response.get_json()["error"] == "Access denied. Parent account required."
    assert ParentDevice.query.count() == 0


def test_registering_needs_a_session(client, init_db):
    assert client.post(REGISTER, json={}).status_code == 401


@pytest.mark.parametrize(("method", "path"), TOKEN_ROUTES)
@pytest.mark.parametrize(
    ("body", "content_type"),
    [
        ("{not json", "application/json"),
        ('["x"]', "application/json"),
        ("{}", "application/json"),
        ('{"token": 5}', "application/json"),
        ('{"token": ""}', "application/json"),
    ],
)
def test_a_body_without_a_token_is_a_400(client, init_db, method, path, body, content_type):
    response = client.open(path, method=method, data=body, content_type=content_type)

    assert response.status_code == 400
    assert response.get_json()["error"] == "Missing token"


@pytest.mark.parametrize(("method", "path"), TOKEN_ROUTES)
def test_a_token_counts_only_in_a_json_request(app, client, init_db, method, path):
    """Another site can post plain text without asking the browser first."""
    parent_id = ParentFactory().id
    token = _register(app, parent_id)

    body = json.dumps({"token": token, "push_address": None})
    response = client.open(path, method=method, data=body, content_type="text/plain")

    assert response.status_code == 400
    assert _device_count(parent_id) == 1


def test_a_token_that_is_not_valid_text_is_just_unknown(client, init_db):
    assert client.post(EXCHANGE, json={"token": "\ud800"}).status_code == 401
    assert client.post(DROP, json={"token": "\ud800"}).status_code == 200


def test_drop_forgets_that_device_only_and_answers_alike_for_any_token(app, client, init_db):
    parent_id = ParentFactory().id
    dropped, kept = _register(app, parent_id), _register(app, parent_id)

    for token in (dropped, dropped, "never-issued"):
        response = client.post(DROP, json={"token": token})
        assert response.status_code == 200
        assert response.get_json() == {"status": "success", "data": {}, "error": None}

    assert _exchange(app, dropped).status_code == 401
    assert _exchange(app, kept).status_code == 200


def test_the_eleventh_device_drops_the_least_recently_used_one(app, init_db):
    parent_id = ParentFactory().id
    tokens = [_register(app, parent_id) for _ in range(10)]
    for age, device in enumerate(reversed(_devices_oldest_first()), start=1):
        device.last_used_at = utcnow_naive() - timedelta(days=age)
    db.session.commit()
    assert _exchange(app, tokens[0]).status_code == 200  # the first one is in use again

    tokens.append(_register(app, parent_id))

    assert _device_count(parent_id) == 10
    assert _exchange(app, tokens[1]).status_code == 401
    assert all(_exchange(app, token).status_code == 200 for token in tokens[:1] + tokens[2:])


def test_expired_devices_go_before_any_that_still_works(app, init_db):
    parent_id = ParentFactory().id
    tokens = [_register(app, parent_id) for _ in range(10)]
    last = _devices_oldest_first()[-1]
    last.expires_at = utcnow_naive()
    db.session.commit()

    _register(app, parent_id)

    assert _device_count(parent_id) == 10
    assert all(_exchange(app, token).status_code == 200 for token in tokens[:-1])


def _admin_client(app):
    return _client_of(app, AdminFactory().id)


def _admin_resets_the_password(app, parent):
    return _admin_client(app).post(
        "/api/admin/reset_password",
        json={"username": parent.username, "new_password": "another-password"},
    )


def _parent_changes_the_password(app, parent):
    return _client_of(app, parent.id).post(
        "/user/edit_profile",
        json={"password": "another-password", "confirm_password": "another-password"},
    )


def _admin_changes_the_role(app, parent):
    return _admin_client(app).put(f"/api/admin/user/{parent.id}", json={"role": "observer"})


def _admin_withdraws_approval(app, parent):
    return _admin_client(app).put(f"/api/admin/user/{parent.id}", json={"is_approved": False})


def _admin_panel_withdraws_approval(app, parent):
    return _admin_client(app).put(f"/api/admin/crud/user/{parent.id}", json={"is_approved": False})


def _admin_unlinks_a_child(app, parent):
    child = parent.children[0]
    return _admin_client(app).post(f"/api/admin/parents/{parent.id}/unlink/{child.id}")


def _admin_deletes_the_account(app, parent):
    return _admin_client(app).post(f"/api/admin/reject_user/{parent.id}")


def _cognito_reset(app, email, error=None):
    body = {"email": email, "code": "123456", "new_password": "another-password"}
    settings = {"COGNITO_CLIENT_ID": "test-client", "COGNITO_CLIENT_SECRET": None}
    with (
        patch.dict(app.config, settings),
        patch("application.routes.cognito_routes.boto3.client") as cognito,
    ):
        cognito.return_value.confirm_forgot_password.side_effect = error
        return app.test_client().post("/api/auth/cognito/confirm-forgot-password", json=body)


def _parent_resets_the_cognito_password(app, parent):
    # Typed with other capitals than the account has
    return _cognito_reset(app, parent.email.upper())


@pytest.fixture
def two_families(app, init_db):
    """Two parents with a child and a device each."""
    parents = []
    for name in ("first", "second"):
        child = UserFactory()
        parent = ParentFactory(email=f"{name}@example.com")
        parent.children.append(child)
        db.session.commit()
        parents.append((parent, _register(app, parent.id)))
    return parents


@pytest.mark.parametrize(
    "revoke",
    [
        _admin_resets_the_password,
        _parent_changes_the_password,
        _admin_changes_the_role,
        _admin_withdraws_approval,
        _admin_panel_withdraws_approval,
        _admin_unlinks_a_child,
        _admin_deletes_the_account,
        _parent_resets_the_cognito_password,
    ],
)
def test_an_account_change_signs_out_that_parents_devices(app, two_families, revoke):
    (parent, token), (other, other_token) = two_families
    parent_id, other_id = parent.id, other.id
    new_phone = _client_of(app, parent_id)
    new_phone.post(REGISTER, json={})
    phone, other_phone = _phone_with(app, token), _phone_with(app, other_token)

    response = revoke(app, parent)

    assert response.status_code == 200, response.get_json()
    assert (_device_count(parent_id), _device_count(other_id)) == (0, 1)
    assert _exchange(app, token).status_code == 401
    assert _exchange(app, other_token).status_code == 200
    assert not _is_signed_in(new_phone)
    assert phone.post(REGISTER, json={}).status_code == 401
    assert _is_signed_in(other_phone)


def test_a_password_change_leaves_a_web_session_alone(app, two_families):
    (parent, _), _ = two_families
    web = _client_of(app, parent.id)

    _admin_resets_the_password(app, parent)

    assert _is_signed_in(web)


def test_a_dropped_device_takes_only_its_own_session_along(app, two_families):
    (parent, token), _ = two_families
    phone = _phone_with(app, token)
    tablet = _phone_with(app, _register(app, parent.id))

    phone.post(DROP, json={"token": token})

    assert not _is_signed_in(phone)
    assert _is_signed_in(tablet)


def test_the_next_device_does_not_bring_a_revoked_session_back(app, init_db):
    parent = ParentFactory()
    db.session.commit()
    lost_phone = _phone_with(app, _register(app, parent.id))
    lost_id = _devices_oldest_first()[0].id
    _admin_resets_the_password(app, parent)

    _register(app, parent.id)

    # SQLite gave the id out again, so a session must not go by it
    assert _devices_oldest_first()[0].id == lost_id
    assert not _is_signed_in(lost_phone)


@pytest.mark.parametrize("steps", [(), ("logout",), ("logout", "drop")])
def test_a_device_left_in_the_session_does_not_end_the_next_sign_in(app, two_families, steps):
    (_, token), (other, _) = two_families
    other.set_password("another-parent-1")
    db.session.commit()
    phone = _phone_with(app, token)
    if "logout" in steps:
        assert phone.post("/user/logout", json={}).status_code == 200
    if "drop" in steps:
        assert phone.post(DROP, json={"token": token}).status_code == 200

    signed_in = phone.post("/user/login", json={"username": other.username, "password": "another-parent-1"})

    assert signed_in.status_code == 200, signed_in.get_json()
    assert [_is_signed_in(phone), _is_signed_in(phone)] == [True, True]


def test_other_changes_keep_the_devices(app, two_families):
    (parent, token), (other, _) = two_families
    parent_id, other_child_id = parent.id, other.children[0].id
    admin = _admin_client(app)

    responses = [
        admin.put(
            f"/api/admin/user/{parent_id}",
            json={"nickname": "Renamed", "role": "parent", "is_approved": True},
        ),
        admin.post(f"/api/admin/approve_user/{parent_id}"),
        admin.post(f"/api/admin/parents/{parent_id}/unlink/{other_child_id}"),
        _client_of(app, parent_id).post("/user/edit_profile", json={"bio": "hello"}),
    ]

    assert [r.status_code for r in responses] == [200, 200, 200, 200]
    assert _exchange(app, token).status_code == 200


def test_a_refused_cognito_reset_keeps_the_devices(app, two_families):
    (parent, token), _ = two_families
    refused = ClientError({"Error": {"Code": "CodeMismatchException"}}, "ConfirmForgotPassword")

    assert _cognito_reset(app, parent.email, error=refused).status_code == 400

    assert _exchange(app, token).status_code == 200


def test_the_admin_panel_never_shows_or_sets_a_token_hash(app, init_db):
    _register(app, ParentFactory().id)
    device = ParentDevice.query.one()
    device_id, stored = device.id, device.token_hash
    admin = _admin_client(app)

    listed = admin.get("/api/admin/crud/parentdevice").get_json()["data"]
    fields = admin.get("/api/admin/crud/schema/parentdevice").get_json()["fields"]
    admin.put(f"/api/admin/crud/parentdevice/{device_id}", json={"token_hash": "0" * 64})

    assert len(listed) == 1
    assert "token_hash" not in listed[0]
    assert "token_hash" not in [field["name"] for field in fields]
    assert db.session.get(ParentDevice, device_id).token_hash == stored


# ---- Rate limits ------------------------------------------------------------------


def _send_from(app, method, path, token, host):
    return app.test_client().open(
        path, method=method, json={"token": token}, environ_base={"REMOTE_ADDR": f"10.0.2.{host}"}
    ).status_code


@pytest.mark.parametrize(("method", "path"), TOKEN_ROUTES)
def test_one_token_is_tried_twenty_times_an_hour_whatever_the_address(rate_limited_app, method, path):
    def send(token, host):
        return _send_from(rate_limited_app, method, path, token, host)

    assert 429 not in [send("one-token", host) for host in range(20)]
    assert send("one-token", 20) == 429
    assert send("another-token", 20) != 429


@pytest.mark.parametrize(("method", "path"), TOKEN_ROUTES)
def test_one_address_tries_thirty_tokens_a_minute(rate_limited_app, method, path):
    def send(token, host):
        return _send_from(rate_limited_app, method, path, token, host)

    assert 429 not in [send(f"token-{n}", 1) for n in range(30)]
    assert send("token-30", 1) == 429
    assert send("token-30", 2) != 429


def test_a_parent_registers_ten_devices_an_hour(rate_limited_app):
    with rate_limited_app.app_context():
        client = _client_of(rate_limited_app, ParentFactory().id)

    assert [client.post(REGISTER, json={}).status_code for _ in range(11)] == [201] * 10 + [429]


def test_no_token_reaches_the_log(rate_limited_app, caplog):
    caplog.set_level("DEBUG")
    with rate_limited_app.app_context():
        parent_id = ParentFactory().id
    token = _register(rate_limited_app, parent_id)

    statuses = [_send_from(rate_limited_app, "POST", EXCHANGE, token, 1) for _ in range(21)]
    _send_from(rate_limited_app, "POST", DROP, token, 1)
    _send_from(rate_limited_app, "PUT", PUSH, token, 1)

    assert statuses == [200] * 20 + [429]
    # The limiter reports the refusal under the hash of the token
    assert f"device:{hashlib.sha256(token.encode()).hexdigest()}" in caplog.text
    assert token not in caplog.text
