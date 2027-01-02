"""
A parent deletes their account with their password, and nothing of theirs stays.
The children's own data, and every other account's, is left alone.
"""

import base64
import json
import os
from unittest.mock import MagicMock, patch

import pytest
from application.extensions import db, socketio
from application.models.challenge_log import ChallengeLog
from application.models.message import Message
from application.models.note import Note
from application.models.parent_device import ParentDevice
from application.models.parent_message import ParentMessage
from application.models.user import User
from application.services.account_mark import MARK_KEY
from application.utilities.db_helpers import remove_user_account
from botocore.exceptions import ClientError, EndpointConnectionError
from sqlalchemy import func, select
from tests.app.routes.test_parent_devices import (
    _admin_client,
    _client_of,
    _exchange,
    _is_signed_in,
    _phone_with,
    _register,
)
from tests.factories import ChallengeLogFactory, ParentFactory, UserFactory

DELETE = "/api/parents/account/delete"
SIGN_IN = "/api/auth/cognito/login"

PASSWORD = "Password123!"
EMAIL = "rowan@example.com"

DELETED = (200, {"status": "success", "data": {"deleted": True}, "error": None})


def _refused(status, text):
    return status, {"status": "error", "data": None, "error": text}


MISSING = _refused(400, "Enter your sign-in and password.")
WRONG = _refused(401, "Wrong sign-in or password.")
NOT_A_PARENT = _refused(403, "Not a parent account.")
USE_EMAIL = _refused(409, "Use your email to delete this account.")
UNFINISHED = _refused(503, "Not finished. Try again.")


def _cognito_error(code):
    return ClientError({"Error": {"Code": code, "Message": "from the pool"}}, "operation")


def _id_token(email):
    def segment(data):
        return base64.urlsafe_b64encode(json.dumps(data).encode()).rstrip(b"=").decode()

    return ".".join([segment({"alg": "RS256"}), segment({"sub": f"sub-{email}", "email": email}), "sig"])


def _pool_sign_in(**request):
    email = request["AuthParameters"]["USERNAME"].lower()
    if request["AuthParameters"]["PASSWORD"] != PASSWORD:
        raise _cognito_error("NotAuthorizedException")
    return {"AuthenticationResult": {"IdToken": _id_token(email), "AccessToken": f"access-{email}"}}


@pytest.fixture(autouse=True)
def cognito():
    """The pool: it knows every address, with one password."""
    with patch("application.routes.cognito_routes.boto3.client") as make:
        pool = MagicMock()
        pool.initiate_auth.side_effect = _pool_sign_in
        make.return_value = pool
        yield pool


def _delete(client, login=EMAIL, password=PASSWORD):
    response = client.post(DELETE, json={"login": login, "password": password})
    return response.status_code, response.get_json()


def _sign_in(app, email=EMAIL):
    """A browser signed in through Cognito, which makes the parent's account the first time."""
    client = app.test_client()
    assert client.post(SIGN_IN, json={"email": email, "password": PASSWORD}).status_code == 200
    return client


def _account(email=EMAIL):
    return User.query.filter_by(email=email).one_or_none()


def _local_user(username, factory=UserFactory, **fields):
    user = factory(username=username, **fields)
    user.set_password(PASSWORD)
    db.session.commit()
    return user


def _child(*parents):
    child = UserFactory(role="student")
    for parent in parents:
        parent.children.append(child)
    db.session.commit()
    return child


def _message(author, to=(), reply_to=None):
    message = Message(user_id=author.id, content="Hello", reply_to_id=reply_to, target_users=list(to))
    db.session.add(message)
    db.session.commit()
    return message.id


def _rows_pointing_at(user_id):
    """How many rows of each column that refers to users.id hold this number."""
    counts = {}
    for table in db.metadata.tables.values():
        for column in table.columns:
            if any(key.target_fullname == "users.id" for key in column.foreign_keys):
                counts[f"{table.name}.{column.name}"] = db.session.scalar(
                    select(func.count()).select_from(table).where(column == user_id)
                )
    return counts


def test_no_row_of_a_deleted_parent_stays_after_a_real_use_of_the_account(app, cognito):
    teacher = UserFactory(role="admin")
    child = UserFactory(role="student")
    child_id, code = child.id, child.get_connection_code()
    db.session.commit()

    browser = _sign_in(app)
    parent_id = _account().id
    assert browser.post("/api/parents/connect/code", json={"code": code}).status_code == 200
    token = browser.post("/api/parents/devices", json={}).get_json()["data"]["token"]
    phone = _phone_with(app, token)
    assert phone.post("/api/parents/contact-teacher", json={"body": "A question"}).status_code == 200
    question = Message.query.filter_by(user_id=parent_id).one().id
    desk = socketio.test_client(app, flask_test_client=_client_of(app, teacher.id))
    assert desk.emit("send_message", {"content": "An answer", "reply_to_id": question}, callback=True)["success"]
    desk.disconnect()
    answer = Message.query.filter_by(user_id=teacher.id).one()
    assert answer.reply_to_id == question
    used = {column for column, count in _rows_pointing_at(parent_id).items() if count}
    assert used >= {
        "parent_students.parent_id",
        "parent_devices.parent_id",
        "messages.user_id",
        "message_users.user_id",
        "parent_messages.parent_id",
        "connection_attempts.parent_id",
        "session_logs.user_id",
    }

    assert _delete(app.test_client()) == DELETED

    assert set(_rows_pointing_at(parent_id).values()) == {0}
    assert db.session.get(User, parent_id) is None
    assert db.session.get(User, child_id) is not None
    assert Message.query.filter_by(user_id=teacher.id).one().reply_to_id is None
    cognito.delete_user.assert_called_once_with(AccessToken=f"access-{EMAIL}")


def test_another_parent_of_the_same_child_keeps_everything(app):
    teacher = UserFactory(role="admin")
    leaving = _local_user("leaving", ParentFactory)
    staying = _local_user("staying", ParentFactory)
    child = _child(leaving, staying)
    staying_id, child_id = staying.id, child.id
    token = _register(app, staying_id)
    _register(app, leaving.id)
    kept = _message(staying, to=[teacher])
    reply = _message(teacher, to=[staying], reply_to=kept)
    _message(leaving, to=[teacher])
    db.session.add(ParentMessage(parent_id=staying_id, body="Mine", status="pending"))
    db.session.commit()

    assert _delete(app.test_client(), "leaving") == DELETED

    staying = db.session.get(User, staying_id)
    assert [kid.id for kid in staying.children] == [child_id]
    assert ParentDevice.query.one().parent_id == staying_id
    assert ParentMessage.query.one().parent_id == staying_id
    assert [message.id for message in Message.query.order_by(Message.id)] == [kept, reply]
    assert db.session.get(Message, reply).reply_to_id == kept
    assert _exchange(app, token).status_code == 200


def test_the_deleted_parents_phone_is_signed_out_by_its_cookie_and_its_token(app):
    parent = _local_user("leaving", ParentFactory)
    token = _register(app, parent.id)
    phone = _phone_with(app, token)

    assert _delete(app.test_client(), "leaving") == DELETED

    assert not _is_signed_in(phone)
    assert _exchange(app, token).status_code == 401


def test_a_local_account_is_found_by_its_email_when_cognito_is_not_linked_yet(app):
    _local_user("leaving", ParentFactory, email=EMAIL)

    assert _delete(app.test_client()) == DELETED

    assert _account() is None


@pytest.mark.parametrize("body", [{}, {"login": EMAIL}, {"password": PASSWORD}, {"login": 1, "password": PASSWORD}, []])
def test_both_fields_are_needed(app, cognito, body):
    response = app.test_client().post(DELETE, json=body)

    assert (response.status_code, response.get_json()) == MISSING
    assert not cognito.method_calls


@pytest.mark.parametrize(
    "answer",
    [
        _cognito_error("NotAuthorizedException"),
        _cognito_error("UserNotFoundException"),
        _cognito_error("UserNotConfirmedException"),
        _cognito_error("PasswordResetRequiredException"),
        [{"ChallengeName": "NEW_PASSWORD_REQUIRED"}],
    ],
    ids=["wrong password", "unknown", "unconfirmed", "reset required", "new password required"],
)
def test_every_refused_email_sign_in_answers_alike_and_deletes_nothing(app, cognito, answer):
    ParentFactory(email=EMAIL)
    cognito.initiate_auth.side_effect = answer

    assert _delete(app.test_client()) == WRONG

    assert _account() is not None
    cognito.delete_user.assert_not_called()


@pytest.mark.parametrize(("login", "password"), [("leaving", "not-it"), ("nobody", PASSWORD)])
def test_a_wrong_password_and_an_unknown_username_answer_alike(app, cognito, login, password):
    _local_user("leaving", ParentFactory)

    assert _delete(app.test_client(), login, password) == WRONG

    assert User.query.filter_by(username="leaving").one()
    assert not cognito.method_calls


def test_a_username_deletes_without_asking_cognito(app, cognito):
    _local_user("leaving", ParentFactory)

    assert _delete(app.test_client(), "Leaving") == DELETED

    assert User.query.filter_by(username="leaving").count() == 0
    assert not cognito.method_calls


def test_a_cognito_account_is_not_deleted_by_its_username(app, cognito):
    _sign_in(app)
    cognito.reset_mock()

    assert _delete(app.test_client(), "rowan") == USE_EMAIL

    assert _account() is not None
    assert not cognito.method_calls


@pytest.mark.parametrize("role", ["admin", "student", "observer"])
@pytest.mark.parametrize("login", [EMAIL, "somebody"], ids=["email", "username"])
def test_no_other_role_is_deleted_even_with_the_right_password(app, cognito, role, login):
    user_id = _local_user("somebody", role=role, email=EMAIL).id

    assert _delete(app.test_client(), login) == NOT_A_PARENT

    assert db.session.get(User, user_id) is not None
    cognito.delete_user.assert_not_called()


@pytest.mark.parametrize("login", [EMAIL, "somebody"], ids=["email", "username"])
def test_a_wrong_password_does_not_tell_that_an_account_is_not_a_parents(app, login):
    _local_user("somebody", role="admin", email=EMAIL)

    assert _delete(app.test_client(), login, "not-it") == WRONG


@pytest.mark.parametrize(
    "error",
    [_cognito_error("TooManyRequestsException"), EndpointConnectionError(endpoint_url="https://pool.invalid")],
    ids=["refusing", "unreachable"],
)
def test_nothing_is_deleted_when_cognito_cannot_check_the_password(app, cognito, error):
    ParentFactory(email=EMAIL)
    cognito.initiate_auth.side_effect = error

    assert _delete(app.test_client()) == UNFINISHED

    assert _account() is not None
    cognito.delete_user.assert_not_called()


def test_without_cognito_an_email_cannot_be_checked(app, cognito):
    app.config["COGNITO_CLIENT_ID"] = None
    ParentFactory(email=EMAIL)

    assert _delete(app.test_client()) == UNFINISHED

    assert _account() is not None
    assert not cognito.method_calls


FAILED_REMOVALS = pytest.mark.parametrize(
    "error",
    [_cognito_error("NotAuthorizedException"), EndpointConnectionError(endpoint_url="https://pool.invalid")],
    ids=["refusing", "unreachable"],
)


@FAILED_REMOVALS
def test_the_retry_after_a_failed_identity_removal_finishes_the_job(app, cognito, error):
    _sign_in(app)
    cognito.delete_user.side_effect = [error, {}]

    assert _delete(app.test_client()) == UNFINISHED
    assert _account() is None

    assert _delete(app.test_client()) == DELETED
    assert cognito.delete_user.call_count == 2


@FAILED_REMOVALS
def test_the_retry_removes_the_account_a_sign_in_made_in_between(app, cognito, error):
    _sign_in(app)
    cognito.delete_user.side_effect = [error, {}]
    assert _delete(app.test_client()) == UNFINISHED
    _sign_in(app)
    assert _account() is not None

    assert _delete(app.test_client()) == DELETED

    assert _account() is None


def test_an_identity_that_is_gone_already_counts_as_removed(app, cognito):
    _sign_in(app)
    cognito.delete_user.side_effect = _cognito_error("UserNotFoundException")

    assert _delete(app.test_client()) == DELETED


def test_deleting_clears_the_session_of_that_account(app):
    browser = _sign_in(app)

    assert _delete(browser) == DELETED

    with browser.session_transaction() as sess:
        assert "user" not in sess


@pytest.mark.parametrize(("password", "answer"), [(PASSWORD, DELETED), ("not-it", WRONG)], ids=["another", "wrong"])
def test_nobody_else_is_signed_out(app, password, answer):
    _local_user("leaving", ParentFactory)
    browser = _client_of(app, ParentFactory().id)

    assert _delete(browser, "leaving", password) == answer

    assert _is_signed_in(browser)


def test_a_wrong_try_does_not_sign_its_own_account_out(app):
    browser = _sign_in(app)

    assert _delete(browser, password="not-it") == WRONG

    assert _is_signed_in(browser)


def test_the_log_says_that_an_owner_deleted_an_account_and_only_its_number(app, caplog):
    caplog.set_level("DEBUG")
    parent_id = _local_user("quillfeather", ParentFactory, nickname="Marigold", email=EMAIL).id

    assert _delete(app.test_client()) == DELETED

    assert f"Account deleted by its owner: user_id={parent_id}" in caplog.text
    for secret in ("quillfeather", "Marigold", "rowan", PASSWORD, f"access-{EMAIL}"):
        assert secret not in caplog.text


def test_a_failed_removal_logs_the_code_and_nothing_that_was_sent(app, cognito, caplog):
    caplog.set_level("DEBUG")
    cognito.delete_user.side_effect = _cognito_error("TooManyRequestsException")

    assert _delete(app.test_client()) == UNFINISHED

    assert "TooManyRequestsException" in caplog.text
    for secret in ("rowan", PASSWORD, "from the pool"):
        assert secret not in caplog.text


# ---- What rows do not hold ------------------------------------------------------


def _stored(app, folder, name):
    directory = os.path.join(app.config["UPLOAD_FOLDER"], folder)
    os.makedirs(directory, exist_ok=True)
    path = os.path.join(directory, name)
    with open(path, "wb") as file:
        file.write(b"image")
    return path


def _parent_with_files(app, name):
    """A parent with a picture, a wallpaper and a note on disk, and a note in S3."""
    parent = _local_user(
        name, ParentFactory, profile_picture=f"{name}-face.png", profile_wallpaper=f"{name}-wall.png"
    )
    db.session.add_all([
        Note(user_id=parent.id, filename=f"{name}-note.png"),
        Note(user_id=parent.id, filename=f"notes/{name}/scan.png"),
    ])
    db.session.commit()
    files = [
        _stored(app, "profile_pictures", f"{name}-face.png"),
        _stored(app, "profile_wallpapers", f"{name}-wall.png"),
        _stored(app, "notes", f"{name}-note.png"),
    ]
    return parent, files


@pytest.fixture
def s3():
    with patch("application.utilities.db_helpers.get_s3_client") as make:
        yield make.return_value


ADMIN_DELETIONS = {
    "reject": lambda admin, user: admin.post(f"/api/admin/reject_user/{user.id}"),
    "remove": lambda admin, user: admin.post("/api/admin/remove_user", data={"username": user.username}),
    "crud": lambda admin, user: admin.delete(f"/api/admin/crud/user/{user.id}"),
}


@pytest.mark.parametrize("by", ["owner", *ADMIN_DELETIONS])
def test_a_parents_files_and_name_go_whoever_deletes_the_account(app, s3, by):
    parent, files = _parent_with_files(app, "leaving")
    teacher = UserFactory(role="admin")
    question = _message(parent, to=[teacher])
    answer = _message(teacher, to=[parent], reply_to=question)
    helped = ChallengeLogFactory(helper="Leaving").id
    other = ChallengeLogFactory(helper="someone").id

    if by == "owner":
        assert _delete(app.test_client(), "leaving") == DELETED
    else:
        assert ADMIN_DELETIONS[by](_admin_client(app), parent).status_code == 200

    assert not [path for path in files if os.path.exists(path)]
    s3.delete_object.assert_called_once()
    assert s3.delete_object.call_args.kwargs["Key"] == "notes/leaving/scan.png"
    assert db.session.get(Message, answer).reply_to_id is None
    assert db.session.get(ChallengeLog, helped).helper is None
    assert db.session.get(ChallengeLog, other).helper == "someone"


@pytest.mark.parametrize("by", ADMIN_DELETIONS)
def test_an_admin_deleting_another_role_removes_no_more_than_before(app, s3, by):
    pupil, files = _parent_with_files(app, "pupil")
    pupil.role = "student"
    teacher = UserFactory(role="admin")
    question = _message(pupil)
    answer = _message(teacher, reply_to=question)
    helped = ChallengeLogFactory(helper="pupil").id

    assert ADMIN_DELETIONS[by](_admin_client(app), pupil).status_code == 200

    assert all(os.path.exists(path) for path in files)
    assert not s3.method_calls
    assert db.session.get(Message, answer).reply_to_id == question
    assert db.session.get(ChallengeLog, helped).helper == "pupil"


@pytest.mark.parametrize("by", ADMIN_DELETIONS)
def test_an_admins_deletion_keeps_its_log_line_with_the_name(app, by, caplog):
    caplog.set_level("INFO")
    parent = ParentFactory()
    name = parent.username

    assert ADMIN_DELETIONS[by](_admin_client(app), parent).status_code == 200

    assert f"username={name} role=parent" in caplog.text
    assert "by its owner" not in caplog.text


def test_a_wallpaper_that_someone_else_shows_stays(app, s3):
    parent, files = _parent_with_files(app, "leaving")
    UserFactory(profile_wallpaper=parent.profile_wallpaper)

    assert _delete(app.test_client(), "leaving") == DELETED

    assert [os.path.exists(path) for path in files] == [False, True, False]


def test_no_file_goes_before_the_commit(app, s3):
    parent, files = _parent_with_files(app, "leaving")

    with pytest.raises(RuntimeError):
        remove_user_account(parent, commit=MagicMock(side_effect=RuntimeError))
    db.session.rollback()

    assert all(os.path.exists(path) for path in files)
    assert not s3.method_calls


# ---- The number that comes back ----------------------------------------------------


@pytest.mark.parametrize("deleted_by", ["owner", "admin"])
def test_a_kept_cookie_does_not_open_the_account_that_gets_the_number_next(app, deleted_by):
    # Made first: SQLite gives out the number again only when it was the last one
    admin = _admin_client(app)
    second_browser = _sign_in(app)
    parent = _account()
    parent_id = parent.id
    if deleted_by == "owner":
        assert _delete(app.test_client()) == DELETED
    else:
        assert ADMIN_DELETIONS["remove"](admin, parent).status_code == 200

    newcomer = _sign_in(app, "wren@example.com")
    assert _account("wren@example.com").id == parent_id

    assert not _is_signed_in(second_browser)
    assert _is_signed_in(newcomer)


def test_a_kept_cookie_opens_no_socket_as_the_account_that_gets_the_number_next(app):
    second_browser = _sign_in(app)
    parent_id = _account().id
    assert _delete(app.test_client()) == DELETED
    assert UserFactory().id == parent_id

    socket = socketio.test_client(app, flask_test_client=second_browser)

    assert not socket.is_connected()


@pytest.mark.parametrize("number_taken", [True, False], ids=["taken", "free"])
def test_a_browser_with_a_kept_cookie_can_still_sign_in(app, number_taken):
    browser = _sign_in(app)
    assert _delete(app.test_client()) == DELETED
    if number_taken:
        _sign_in(app, "wren@example.com")
    else:
        assert not _is_signed_in(browser)

    response = browser.post(SIGN_IN, json={"email": "wren@example.com", "password": PASSWORD})

    assert response.status_code == 200
    assert _is_signed_in(browser)


def test_the_answer_to_a_sign_in_marks_the_session(app):
    browser = _sign_in(app)

    with browser.session_transaction() as sess:
        assert sess[MARK_KEY][0] == _account().id


def test_a_session_from_before_the_marks_stays_signed_in_and_gets_one(app):
    parent_id = ParentFactory().id
    browser = _client_of(app, parent_id)

    assert _is_signed_in(browser)

    with browser.session_transaction() as sess:
        assert sess[MARK_KEY][0] == parent_id
    assert _is_signed_in(browser)


# ---- Limits -------------------------------------------------------------------------


def _try(app, login, host):
    return app.test_client().post(
        DELETE, json={"login": login, "password": "not-it"}, environ_base={"REMOTE_ADDR": f"10.0.3.{host}"}
    ).status_code


def test_one_sign_in_is_tried_ten_times_an_hour_however_it_is_typed(rate_limited_app, caplog):
    caplog.set_level("DEBUG")
    spellings = ["quillfeather", " Quillfeather", "QUILLFEATHER "]

    assert [_try(rate_limited_app, spellings[n % 3], n) for n in range(10)] == [401] * 10
    assert _try(rate_limited_app, "quillfeather", 10) == 429
    assert _try(rate_limited_app, "somebody-else", 10) == 401
    # The limiter reports the refusal under a hash
    assert "quillfeather" not in caplog.text.lower()


def test_one_address_tries_five_sign_ins_a_minute(rate_limited_app):
    assert [_try(rate_limited_app, f"login-{n}", 1) for n in range(5)] == [401] * 5
    assert _try(rate_limited_app, "login-5", 1) == 429
    assert _try(rate_limited_app, "login-5", 2) == 401
