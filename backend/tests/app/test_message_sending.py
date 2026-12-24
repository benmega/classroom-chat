"""
File: test_message_sending.py
Summary: Tests for the message-sending rules enforced by the Socket.IO
         'send_message' handler (the single send path). Rejections are
         reported to the sender through the handler's acknowledgement.
"""

import pytest
from application.constants import GLOBAL_CLASSROOM_ID
from application.extensions import db, socketio
from application.models.banned_words import BannedWords
from application.models.classroom import Classroom
from application.models.configuration import Configuration
from application.models.message import Message
from application.services import moderation_service
from tests.factories import UserFactory


@pytest.fixture(autouse=True)
def setup_socketio(app):
    from application import tasks
    tasks.set_app_instance(app)


@pytest.fixture
def connect(app):
    """Return a factory that opens a socket for a user; sockets are closed on teardown."""
    clients = []

    def _connect(user):
        flask_client = app.test_client()
        with flask_client.session_transaction() as sess:
            sess["user"] = user.id
        socket_client = socketio.test_client(app, flask_test_client=flask_client)
        assert socket_client.is_connected()
        clients.append(socket_client)
        socket_client.get_received()  # drop connect-time events
        return socket_client

    yield _connect

    for socket_client in clients:
        if socket_client.is_connected():
            socket_client.disconnect()


def _set_sending(enabled):
    config = Configuration.query.first()
    if config is None:
        config = Configuration()
        db.session.add(config)
    config.message_sending_enabled = enabled
    db.session.commit()
    return config


def _classroom(classroom_id, user=None):
    classroom = db.session.get(Classroom, classroom_id)
    if not classroom:
        classroom = Classroom(id=classroom_id, name=classroom_id, language="Python")
        db.session.add(classroom)
    if user is not None and user not in classroom.users:
        classroom.users.append(user)
    db.session.commit()
    return classroom


def _send(socket_client, payload):
    """Emit 'send_message' and return the handler's acknowledgement."""
    return socket_client.emit("send_message", payload, callback=True)


def test_configuration_defaults_to_sending_enabled(init_db):
    config = Configuration()
    db.session.add(config)
    db.session.commit()
    assert config.message_sending_enabled is True


def test_student_can_send_without_configuration_row(connect, sample_user):
    Configuration.query.delete()
    db.session.commit()
    classroom = _classroom("cs_101", sample_user)

    socket_client = connect(sample_user)
    ack = _send(
        socket_client, {"content": "hello", "target_classrooms": [classroom.id]}
    )

    assert ack["success"] is True
    assert Message.query.filter_by(user_id=sample_user.id, content="hello").count() == 1


def test_student_gets_error_ack_when_sending_disabled(connect, sample_user):
    _set_sending(False)
    classroom = _classroom("cs_101", sample_user)

    socket_client = connect(sample_user)
    ack = _send(
        socket_client, {"content": "hello", "target_classrooms": [classroom.id]}
    )

    assert ack["success"] is False
    assert "disabled" in ack["error"]
    received = socket_client.get_received()
    assert not any(e["name"] == "message_received" for e in received)
    assert Message.query.filter_by(user_id=sample_user.id).count() == 0


def test_admin_exempt_when_sending_disabled(connect, sample_admin):
    _set_sending(False)

    socket_client = connect(sample_admin)
    ack = _send(socket_client, {"content": "admin msg", "is_global": True})

    assert ack["success"] is True
    assert (
        Message.query.filter_by(user_id=sample_admin.id, content="admin msg").count()
        == 1
    )


def test_only_active_banned_words_block_messages(connect, sample_user):
    _set_sending(True)
    classroom = _classroom("cs_101", sample_user)
    word = BannedWords(word="badword", active=True)
    db.session.add(word)
    db.session.commit()

    socket_client = connect(sample_user)
    ack = _send(
        socket_client,
        {"content": "this is a BadWord", "target_classrooms": [classroom.id]},
    )
    assert ack["success"] is False
    assert ack["error"]
    assert Message.query.filter_by(user_id=sample_user.id).count() == 0

    word.active = False
    db.session.commit()
    # The admin routes do this after changing a word; the banned words are cached
    moderation_service.clear_cache()
    ack = _send(
        socket_client,
        {"content": "this is a badword", "target_classrooms": [classroom.id]},
    )
    assert ack["success"] is True
    assert Message.query.filter_by(user_id=sample_user.id).count() == 1


def test_invalid_payloads_are_rejected(connect, sample_user):
    _set_sending(True)
    _classroom("cs_101", sample_user)

    socket_client = connect(sample_user)
    for payload in ("not-a-dict", {}, {"content": "   "}, {"content": 12345}):
        ack = _send(socket_client, payload)
        assert ack["success"] is False, payload
        assert ack["error"]

    assert Message.query.filter_by(user_id=sample_user.id).count() == 0


def test_message_length_caps(connect, sample_user, sample_admin):
    _set_sending(True)
    classroom = _classroom("cs_101", sample_user)

    student_socket = connect(sample_user)
    ack = _send(
        student_socket, {"content": "x" * 501, "target_classrooms": [classroom.id]}
    )
    assert ack["success"] is False
    assert "too long" in ack["error"].lower()

    admin_socket = connect(sample_admin)
    ack = _send(admin_socket, {"content": "x" * 4001, "is_global": True})
    assert ack["success"] is False

    assert Message.query.filter_by(user_id=sample_user.id).count() == 0
    assert Message.query.filter_by(user_id=sample_admin.id).count() == 0


def test_student_cannot_target_unenrolled_classroom(connect, sample_user):
    _set_sending(True)
    own = _classroom("cs_101", sample_user)
    other = _classroom("cs_202")

    socket_client = connect(sample_user)
    ack = _send(socket_client, {"content": "sneaky", "target_classrooms": [other.id]})

    assert ack["success"] is False
    assert "your classes" in ack["error"]
    assert Message.query.filter_by(user_id=sample_user.id).count() == 0

    ack = _send(
        socket_client, {"content": "mixed", "target_classrooms": [other.id, own.id]}
    )

    assert ack["success"] is True
    msg = Message.query.filter_by(user_id=sample_user.id, content="mixed").one()
    assert [c.id for c in msg.target_classrooms] == [own.id]
    assert msg.is_global is False


def test_student_in_no_class_is_told_to_join_one(connect, sample_user):
    _set_sending(True)
    socket_client = connect(sample_user)

    ack = _send(socket_client, {"content": "hi", "is_global": True})

    assert ack == {"success": False, "error": "Join a class before posting."}
    assert Message.query.filter_by(user_id=sample_user.id).count() == 0
    assert not any(e["name"] == "message_received" for e in socket_client.get_received())


@pytest.mark.parametrize("targets", [[GLOBAL_CLASSROOM_ID], []])
def test_the_global_classroom_is_not_a_class_a_student_can_post_to(connect, sample_user, targets):
    _set_sending(True)
    _classroom(GLOBAL_CLASSROOM_ID, sample_user)
    bystander = connect(UserFactory())

    ack = _send(connect(sample_user), {"content": "hi", "target_classrooms": targets})

    assert ack == {"success": False, "error": "Join a class before posting."}
    assert Message.query.filter_by(user_id=sample_user.id).count() == 0
    assert not any(e["name"] == "message_received" for e in bystander.get_received())


def test_a_post_without_a_target_goes_to_the_students_own_classes_only(connect, sample_user):
    _set_sending(True)
    _classroom(GLOBAL_CLASSROOM_ID, sample_user)
    own = _classroom("cs_101", sample_user)

    ack = _send(connect(sample_user), {"content": "hi"})

    assert ack["success"] is True
    msg = Message.query.filter_by(user_id=sample_user.id).one()
    assert [c.id for c in msg.target_classrooms] == [own.id]


def test_student_in_no_class_can_still_post_live(connect, sample_user):
    _set_sending(True)
    socket_client = connect(sample_user)

    ack = _send(socket_client, {"content": "hi", "target_live": True})

    assert ack["success"] is True


def test_resend_with_same_request_id_posts_once(connect, sample_user):
    """A double click or a retry after a lost ack is confirmed, not posted again,
    and the cooldown the first send started does not refuse it."""
    _set_sending(True)
    classroom = _classroom("cs_101", sample_user)
    socket_client = connect(sample_user)
    payload = {
        "content": "hello",
        "target_classrooms": [classroom.id],
        "client_request_id": "3f2b8a4e-0c1d-4e5f-9a6b-7c8d9e0f1a2b",
    }

    first = _send(socket_client, payload)
    socket_client.get_received()
    second = _send(socket_client, payload)

    assert first["success"] is True
    assert second["success"] is True
    assert second["duplicate"] is True
    assert Message.query.filter_by(user_id=sample_user.id).count() == 1
    received = socket_client.get_received()
    assert not any(e["name"] == "message_received" for e in received)


def test_new_request_id_is_a_new_message(connect, sample_admin):
    socket_client = connect(sample_admin)

    _send(socket_client, {"content": "hi", "is_global": True, "client_request_id": "aaaaaaaa-1"})
    _send(socket_client, {"content": "hi", "is_global": True, "client_request_id": "aaaaaaaa-2"})
    _send(socket_client, {"content": "hi", "is_global": True})
    _send(socket_client, {"content": "hi", "is_global": True, "client_request_id": "bad id!"})

    assert Message.query.filter_by(user_id=sample_admin.id).count() == 4


def test_request_ids_are_per_user(connect, sample_admin, sample_user):
    _set_sending(True)
    classroom = _classroom("cs_101", sample_user)
    key = "shared-key-123"

    admin_ack = _send(connect(sample_admin), {"content": "a", "is_global": True, "client_request_id": key})
    student_ack = _send(
        connect(sample_user),
        {"content": "b", "target_classrooms": [classroom.id], "client_request_id": key},
    )

    assert admin_ack["success"] is True
    assert student_ack["success"] is True
    assert "duplicate" not in student_ack
    assert Message.query.count() == 2


def test_racing_resend_is_reported_as_duplicate(app, init_db, sample_admin):
    """Two sends of one message racing past the lookup: the unique index keeps one."""
    from application.utilities.db_helpers import save_message_to_db

    first = save_message_to_db(sample_admin.id, "hi", is_global=True, client_request_id="race-key-1")
    second = save_message_to_db(sample_admin.id, "hi", is_global=True, client_request_id="race-key-1")

    assert first["success"] is True
    assert second == {"success": False, "duplicate": True}
    assert Message.query.filter_by(user_id=sample_admin.id).count() == 1


@pytest.mark.parametrize(
    "targeting",
    [
        {"target_classrooms": 5},
        {"target_classrooms": True},
        {"target_classrooms": [["cs_101"]]},
        {"target_users": "7"},
        {"target_users": [10**30]},
        {"is_global": "yes"},
        {"target_live": 1},
    ],
)
def test_badly_typed_targeting_is_refused_with_an_answer(connect, sample_user, targeting):
    _set_sending(True)
    _classroom("cs_101", sample_user)
    socket_client = connect(sample_user)

    ack = _send(socket_client, {"content": "hi", **targeting})

    assert ack == {"success": False, "error": "Invalid message payload"}
    assert Message.query.filter_by(user_id=sample_user.id).count() == 0


def test_a_reply_to_an_id_too_large_for_the_database_is_answered(connect, sample_user):
    _set_sending(True)
    _classroom("cs_101", sample_user)
    socket_client = connect(sample_user)

    ack = _send(socket_client, {"content": "hi", "reply_to_id": 10**30})

    assert ack["success"] is False
    assert "no longer available" in ack["error"]
