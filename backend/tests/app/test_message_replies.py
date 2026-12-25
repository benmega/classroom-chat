"""
File: test_message_replies.py
Summary: Replying to a chat message. A reply must reach nobody who could not see the
         original, whatever targeting the client sends, and its quote must disappear
         with the original.
"""

import pytest
from application.constants import GLOBAL_CLASSROOM_ID
from application.extensions import db, socketio
from application.models.classroom import Classroom
from application.models.message import Message
from application.services.reply_service import QUOTE_LENGTH
from application.utilities.db_helpers import save_message_to_db
from application.utilities.helper_functions import utcnow_naive
from tests.factories import ClassroomFactory, UserFactory


@pytest.fixture(autouse=True)
def setup_socketio(app):
    from application import socket_events, tasks

    tasks.set_app_instance(app)
    socket_events._active_sessions.clear()
    socket_events._sid_users.clear()
    yield
    socket_events._active_sessions.clear()
    socket_events._sid_users.clear()


def login(app, user):
    client = app.test_client()
    with client.session_transaction() as sess:
        sess["user"] = user.id
    return client


@pytest.fixture
def connect(app):
    clients = []

    def _connect(user):
        socket_client = socketio.test_client(app, flask_test_client=login(app, user))
        assert socket_client.is_connected()
        clients.append(socket_client)
        socket_client.get_received()
        return socket_client

    yield _connect

    for socket_client in clients:
        if socket_client.is_connected():
            socket_client.disconnect()


@pytest.fixture
def school(init_db):
    """A teacher, two students sharing a class, and a student in another class."""
    room = ClassroomFactory(name="Room A")
    other_room = ClassroomFactory(name="Room B")
    admin = UserFactory(role="admin")
    ada = UserFactory(role="student")
    bo = UserFactory(role="student")
    cy = UserFactory(role="student")
    room.users.extend([ada, bo])
    other_room.users.append(cy)
    db.session.commit()
    return {
        "admin": admin,
        "ada": ada,
        "bo": bo,
        "cy": cy,
        "room": room,
        "other_room": other_room,
    }


def post(user, text="original", **targets):
    result = save_message_to_db(user.id, message=text, **targets)
    assert result["success"], result
    return result["message_id"]


def send(socket_client, reply_to_id, **extra):
    return socket_client.emit(
        "send_message",
        {"content": "the reply", "reply_to_id": reply_to_id, **extra},
        callback=True,
    )


def received(socket_client):
    return [
        e["args"][0] for e in socket_client.get_received() if e["name"] == "message_received"
    ]


def feed(app, user):
    return login(app, user).get("/message/api/feed").get_json()["messages"]


def newest_reply():
    return db.session.query(Message).order_by(Message.id.desc()).first()


def test_class_message_is_answered_in_that_class_with_a_quote(app, connect, school):
    original = post(school["admin"], target_classrooms=[school["room"].id])
    ada, bo, cy = (connect(school[n]) for n in ("ada", "bo", "cy"))

    assert send(ada, original)["success"]

    (payload,) = {m["id"]: m for m in received(bo)}.values()
    assert payload["reply_to"] == {
        "id": original,
        "user_name": school["admin"].nickname or school["admin"].username,
        "content": "original",
        "is_deleted": False,
    }
    assert payload["target_classroom_ids"] == [school["room"].id]
    assert received(cy) == []
    assert feed(app, school["bo"])[0]["reply_to"] == payload["reply_to"]


def test_reply_to_private_message_stays_private(app, connect, school):
    original = post(school["admin"], "for ada only", target_user_ids=[school["ada"].id])
    ada, bo, admin = (connect(school[n]) for n in ("ada", "bo", "admin"))

    assert send(ada, original, target_classrooms=[school["room"].id])["success"]

    reply = newest_reply()
    assert reply.target_classrooms == []
    assert [u.id for u in reply.target_users] == [school["admin"].id]
    assert received(bo) == []
    assert received(admin)
    assert [m["id"] for m in feed(app, school["bo"])] == []


def test_admin_answering_a_direct_message_ignores_broader_targeting(connect, school):
    original = post(school["ada"], "just us")
    reply_targets = {"is_global": True, "target_live": True}
    # Ada's message targets nobody, as a student without a class would send it
    bo = connect(school["bo"])

    assert send(connect(school["admin"]), original, **reply_targets)["success"]

    reply = newest_reply()
    assert not reply.is_global and not reply.target_live
    assert [u.id for u in reply.target_users] == [school["ada"].id]
    assert received(bo) == []


def test_reply_to_own_private_message_goes_to_the_same_people(connect, school):
    original = post(school["admin"], target_user_ids=[school["bo"].id])

    assert send(connect(school["admin"]), original)["success"]

    assert [u.id for u in newest_reply().target_users] == [school["bo"].id]


def test_global_message_is_answered_by_a_student_in_their_classes(connect, school):
    original = post(school["admin"], is_global=True)

    assert send(connect(school["ada"]), original)["success"]

    reply = newest_reply()
    assert not reply.is_global
    assert [c.id for c in reply.target_classrooms] == [school["room"].id]


def test_a_students_reply_to_a_global_message_never_goes_to_the_global_classroom(
    connect, school
):
    lobby = db.session.get(Classroom, GLOBAL_CLASSROOM_ID) or ClassroomFactory(
        id=GLOBAL_CLASSROOM_ID
    )
    lobby.users.append(school["ada"])
    db.session.commit()
    original = post(school["admin"], is_global=True)
    stranger = connect(school["cy"])

    assert send(connect(school["ada"]), original)["success"]

    assert [c.id for c in newest_reply().target_classrooms] == [school["room"].id]
    assert received(stranger) == []


@pytest.mark.parametrize("reply_to_id", [999999, "1", True])
def test_reply_to_nothing_is_refused(connect, school, reply_to_id):
    post(school["admin"], is_global=True)

    ack = send(connect(school["ada"]), reply_to_id)

    assert ack["success"] is False
    assert db.session.query(Message).count() == 1


@pytest.mark.parametrize("hidden", ["another class", "deleted"])
def test_reply_to_a_message_the_user_cannot_see_is_refused(connect, school, hidden):
    original = post(school["admin"], target_classrooms=[school["other_room"].id])
    replier = school["ada"]
    if hidden == "deleted":
        replier = school["cy"]
        db.session.get(Message, original).deleted_at = utcnow_naive()
        db.session.commit()

    ack = send(connect(replier), original)

    assert ack["success"] is False
    assert db.session.query(Message).count() == 1


def test_quote_of_a_deleted_message_has_no_text_or_author(app, connect, school):
    original = post(school["admin"], "oops", is_global=True)
    assert send(connect(school["ada"]), original)["success"]
    db.session.get(Message, original).deleted_at = utcnow_naive()
    db.session.commit()

    (reply,) = feed(app, school["bo"])

    assert reply["reply_to"] == {
        "id": original,
        "user_name": None,
        "content": None,
        "is_deleted": True,
    }


def test_quote_is_cut_short(app, school):
    original = post(school["admin"], "x" * 1000, is_global=True)
    post(school["admin"], "reply", is_global=True, reply_to_id=original)

    assert len(feed(app, school["bo"])[0]["reply_to"]["content"]) == QUOTE_LENGTH


def test_message_that_is_not_a_reply_has_none(app, school):
    post(school["admin"], is_global=True)

    assert feed(app, school["bo"])[0]["reply_to"] is None
