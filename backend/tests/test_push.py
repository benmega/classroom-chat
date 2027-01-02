"""
A parent's phone is told that there is news about a child: what marks a child, when the
messages go, to whom, and what Firebase is asked for.
"""

import base64
import io
import json
import logging
from datetime import timedelta

import pytest
import requests
from application.extensions import db
from application.models.achievements import UserAchievement
from application.models.challenge_log import ChallengeLog
from application.models.note import Note
from application.models.parent_device import ParentDevice
from application.models.project import Project
from application.models.user import User
from application.routes.challenge_routes import _log_challenge
from application.services import push
from application.services.achievement_engine import evaluate_user
from application.services.challenge_completion import grant_challenge_completion
from application.tasks import scheduled_push, set_app_instance
from application.utilities.helper_functions import utcnow_naive
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from google.auth.exceptions import RefreshError
from sqlalchemy import text, update
from tests.factories import (
    AchievementFactory,
    AdminFactory,
    ChallengeFactory,
    CourseInstanceFactory,
    ParentFactory,
    UserAchievementFactory,
    UserFactory,
)
from tests.image_helpers import png_bytes

ROUTE = "/api/parents/devices/push"
SENT, FAILED, GONE, DOWN = push.Outcome.SENT, push.Outcome.FAILED, push.Outcome.GONE, push.Outcome.DOWN


def _client_of(app, user_id):
    client = app.test_client()
    with client.session_transaction() as sess:
        sess["user"] = user_id
    return client


def _device(parent, address):
    """A device of ``parent`` with a push address; returns it and its token."""
    token = ParentDevice.register(parent)
    db.session.flush()
    device = ParentDevice.with_token(token).one()
    device.push_address = address
    db.session.commit()
    return device, token


def _child_of(*parents):
    child = UserFactory()
    for parent in parents:
        parent.children.append(child)
    db.session.commit()
    return child


def _family(address="phone-1"):
    """A child, their parent and the parent's device."""
    parent = ParentFactory()
    device, _ = _device(parent, address)
    return _child_of(parent), parent, device


def _news(child, minutes):
    """Gives ``child`` news that is ``minutes`` old."""
    child.news_at = utcnow_naive() - timedelta(minutes=minutes)
    db.session.commit()


def _news_of(child):
    return db.session.execute(db.select(User.news_at).where(User.id == child.id)).scalar_one()


# ---- What marks a child -----------------------------------------------------------


def _a_level():
    instance = CourseInstanceFactory()
    return ChallengeFactory(course_id=instance.course_id), instance


def _a_granted_level(app, child):
    challenge, _ = _a_level()
    grant_challenge_completion(child, challenge, evaluate=False)


def _a_claimed_level(app, child):
    challenge, instance = _a_level()
    claim = {"challenge_slug": challenge.slug, "course_instance": instance.id}
    assert _log_challenge(claim, child)["success"]
    db.session.commit()


def _an_earned_achievement(app, child):
    AchievementFactory(type="ducks", requirement_value="10", reward=0)
    child.earned_ducks = 10
    assert evaluate_user(child, force=True)


def _their_own_project(app, child):
    response = _client_of(app, child.id).post("/user/project/new", data={"name": "A maze"})
    assert response.status_code == 200, response.get_json()


def _an_assigned_project(app, child):
    admin = _client_of(app, AdminFactory().id)
    response = admin.post("/api/admin/assign-project", json={"user_id": child.id, "name": "A maze"})
    assert response.status_code == 200, response.get_json()


def _a_note(app, child):
    data = {"note_image": (io.BytesIO(png_bytes()), "note.png")}
    client = _client_of(app, child.id)
    response = client.post("/notes/upload", data=data, content_type="multipart/form-data")
    assert response.status_code == 200, response.get_json()


def _added_by_hand(app, child):
    admin = _client_of(app, AdminFactory().id)
    record = {"user_id": child.id, "achievement_id": AchievementFactory().id}
    response = admin.post("/api/admin/crud/userachievement", json=record)
    assert response.status_code == 200, response.get_json()


@pytest.fixture
def uploads_stay_local(test_app, tmp_path, monkeypatch):
    monkeypatch.setitem(test_app.config, "UPLOAD_FOLDER", str(tmp_path))
    monkeypatch.setitem(test_app.config, "USE_S3", False)


@pytest.mark.parametrize(
    ("event", "model"),
    [
        (_a_granted_level, ChallengeLog),
        (_a_claimed_level, ChallengeLog),
        (_an_earned_achievement, UserAchievement),
        (_their_own_project, Project),
        (_an_assigned_project, Project),
        (_a_note, Note),
        (_added_by_hand, UserAchievement),
    ],
)
def test_an_event_marks_its_child_and_nobody_else(app, init_db, uploads_stay_local, event, model):
    child, sibling = UserFactory(), UserFactory()
    before = utcnow_naive()

    event(app, child)

    assert model.query.filter_by(user_id=child.id).count() == 1
    assert before <= _news_of(child) <= utcnow_naive()
    assert _news_of(sibling) is None


def test_a_level_entered_a_second_time_is_not_news(app, init_db):
    child = UserFactory()
    challenge, instance = _a_level()
    claim = {"challenge_slug": challenge.slug, "course_instance": instance.id}
    _log_challenge(claim, child)
    db.session.commit()
    child.news_at = None
    db.session.commit()
    assert _news_of(child) is None

    assert not _log_challenge(claim, child)["success"]
    assert not grant_challenge_completion(child, challenge)
    db.session.commit()

    assert _news_of(child) is None


def test_an_event_that_is_rolled_back_leaves_no_mark(app, init_db):
    child = UserFactory()
    db.session.add(Note(user_id=child.id, filename="note.png"))
    db.session.flush()
    assert _news_of(child) is not None

    db.session.rollback()

    assert _news_of(child) is None


def test_a_mark_that_fails_does_not_fail_the_event(app, init_db, caplog):
    child = UserFactory()
    db.session.execute(text(
        "CREATE TRIGGER no_news BEFORE UPDATE OF news_at ON users BEGIN SELECT RAISE(ABORT, 'no'); END"
    ))
    db.session.commit()
    try:
        _a_granted_level(app, child)

        assert ChallengeLog.query.filter_by(user_id=child.id).count() == 1
        assert _news_of(child) is None
        assert "News not marked: IntegrityError" in caplog.text
    finally:
        db.session.execute(text("DROP TRIGGER no_news"))
        db.session.commit()


def test_a_bulk_grant_is_history_and_not_news(app, init_db):
    child = UserFactory()
    instance = CourseInstanceFactory()
    ChallengeFactory(course_id=instance.course_id, value=10)
    ChallengeFactory(course_id=instance.course_id, value=10)
    AchievementFactory(type="ducks", requirement_value="10", reward=0)
    admin = _client_of(app, AdminFactory().id)

    response = admin.post(f"/api/admin/user/{child.id}/pass_chapter", json={"course_id": instance.course_id})

    assert response.status_code == 200, response.get_json()
    assert ChallengeLog.query.filter_by(user_id=child.id).count() == 2
    assert UserAchievement.query.filter_by(user_id=child.id).count() == 1
    assert _news_of(child) is None

    _a_granted_level(app, child)

    assert _news_of(child) is not None


# ---- The messages -----------------------------------------------------------------


class Phones:
    """Stands in for the sender: keeps the addresses it is given and answers as told."""

    def __init__(self):
        self.sent = []
        self.answers = {}
        self.during_the_send = lambda: None

    def send(self, address):
        self.sent.append(address)
        self.during_the_send()
        return self.answers.get(address, SENT)


@pytest.fixture
def phones(monkeypatch):
    stand_in = Phones()
    monkeypatch.setattr(push, "sender_for", lambda config: stand_in)
    return stand_in


def test_news_goes_out_once_it_has_been_quiet_for_half_an_hour(app, init_db, phones):
    child, _, _ = _family()
    _news(child, 29)

    assert push.send_news() == 0
    assert phones.sent == []
    assert _news_of(child) is not None

    _news(child, 31)

    assert push.send_news() == 1
    assert phones.sent == ["phone-1"]
    assert _news_of(child) is None
    assert push.send_news() == 0
    assert phones.sent == ["phone-1"]


def test_a_run_tells_each_device_once_however_many_children_have_news(app, init_db, phones):
    first, parent, _ = _family()
    _device(parent, "tablet-1")
    other_parent = ParentFactory()
    _device(other_parent, "phone-2")
    second = _child_of(parent, other_parent)
    _news(first, 31)
    _news(second, 40)

    assert push.send_news() == 3

    assert sorted(phones.sent) == ["phone-1", "phone-2", "tablet-1"]
    assert (_news_of(first), _news_of(second)) == (None, None)


def _unlinked(child, parent, device):
    parent.children.remove(child)


def _unapproved(child, parent, device):
    # Without the event that would sign the device out
    db.session.execute(update(User).where(User.id == parent.id).values(is_approved=False))


def _no_longer_a_parent(child, parent, device):
    db.session.execute(update(User).where(User.id == parent.id).values(role="observer"))


def _expired(child, parent, device):
    device.expires_at = utcnow_naive()


def _without_an_address(child, parent, device):
    device.push_address = None


@pytest.mark.parametrize(
    "change", [_unlinked, _unapproved, _no_longer_a_parent, _expired, _without_an_address]
)
def test_nobody_else_is_told_and_the_news_is_dropped(app, init_db, phones, change):
    child, parent, device = _family()
    _news(child, 31)
    change(child, parent, device)
    db.session.commit()

    assert push.send_news() == 0

    assert phones.sent == []
    assert _news_of(child) is None


def test_news_that_arrives_during_a_send_stays(app, init_db, phones):
    child, _, _ = _family()
    _news(child, 31)
    later = utcnow_naive()

    def another_event():
        db.session.execute(update(User).where(User.id == child.id).values(news_at=later))
        db.session.commit()

    phones.during_the_send = another_event

    push.send_news()

    assert _news_of(child) == later


def test_an_address_that_is_gone_is_forgotten(app, init_db, phones):
    child, parent, device = _family()
    other, _ = _device(parent, "tablet-1")
    _news(child, 31)
    phones.answers = {"phone-1": GONE}

    assert push.send_news() == 1

    assert (device.push_address, other.push_address) == (None, "tablet-1")


def test_an_address_renewed_during_the_send_is_kept(app, init_db, phones):
    child, _, device = _family()
    _news(child, 31)
    phones.answers = {"phone-1": GONE}

    def a_new_address():
        device.set_push_address("phone-new")
        db.session.commit()

    phones.during_the_send = a_new_address

    push.send_news()

    assert device.push_address == "phone-new"


def test_a_message_that_fails_is_not_sent_again(app, init_db, phones):
    child, _, device = _family()
    _news(child, 31)
    phones.answers = {"phone-1": FAILED}

    assert push.send_news() == 0
    assert push.send_news() == 0

    assert phones.sent == ["phone-1"]
    assert device.push_address == "phone-1"
    assert _news_of(child) is None


def test_a_sender_that_is_down_is_not_asked_again_in_that_run(app, init_db, phones):
    child, parent, _ = _family()
    _device(parent, "tablet-1")
    _news(child, 31)
    phones.answers = {"phone-1": DOWN, "tablet-1": DOWN}

    assert push.send_news() == 0

    assert len(phones.sent) == 1
    assert _news_of(child) is None


# ---- The timed job and the flush --------------------------------------------------


def test_the_job_sends_what_is_due(app, init_db, phones):
    child, _, _ = _family()
    _news(child, 31)
    set_app_instance(app)

    scheduled_push()

    assert phones.sent == ["phone-1"]


def test_the_job_survives_a_missing_schema(app, caplog):
    set_app_instance(app)
    db.session.execute(text("DROP TABLE parent_devices"))
    db.session.commit()

    with caplog.at_level(logging.INFO, logger="application.tasks"):
        scheduled_push()

    assert "News push skipped (schema not ready)" in caplog.text
    assert "Error in scheduled push" not in caplog.text


@pytest.fixture
def waits(monkeypatch):
    slept = []
    monkeypatch.setattr(push, "sleep", slept.append)
    return slept


def test_a_flush_sends_news_that_is_not_quiet_yet_and_waits_for_the_phones(app, init_db, phones, waits):
    child, _, _ = _family()
    _news(child, 0)

    result = app.test_cli_runner().invoke(args=["push-flush"])

    assert (result.exit_code, result.output) == (0, "News push: 1 sent\n")
    assert phones.sent == ["phone-1"]
    assert waits == [45]


def test_a_flush_with_nothing_to_send_does_not_wait(app, init_db, phones, waits):
    result = app.test_cli_runner().invoke(args=["push-flush"])

    assert (result.exit_code, result.output) == (0, "News push: 0 sent\n")
    assert waits == []


# ---- Firebase ---------------------------------------------------------------------


class Firebase:
    """Stands in for the authorized HTTP session: one answer, or the error it raises."""

    def __init__(self, status=200, body=None, error=None):
        self.requests = []
        self.error = error
        self.response = requests.Response()
        self.response.status_code = status
        self.response._content = body if isinstance(body, bytes) else json.dumps(body or {}).encode()

    def post(self, url, **kwargs):
        self.requests.append((url, kwargs))
        if self.error:
            raise self.error
        return self.response


def _google_error(status, name, fcm_code=None):
    error = {"code": status, "message": "not repeated in the log", "status": name}
    if fcm_code:
        detail_type = "type.googleapis.com/google.firebase.fcm.v1.FcmError"
        error["details"] = [{"@type": detail_type, "errorCode": fcm_code}]
    return {"error": error}


def test_the_message_says_only_to_look(app):
    firebase = Firebase()

    assert push.FcmSender("a-project", firebase).send("phone-1") is SENT

    assert firebase.requests == [(
        "https://fcm.googleapis.com/v1/projects/a-project/messages:send",
        {
            "json": {"message": {
                "fid": "phone-1",
                "data": {"do": "look"},
                "android": {"priority": "HIGH", "ttl": "86400s", "collapse_key": "look"},
            }},
            "timeout": 10,
        },
    )]


@pytest.mark.parametrize(
    ("firebase", "outcome", "logged"),
    [
        (Firebase(404, _google_error(404, "NOT_FOUND", "UNREGISTERED")), GONE, "404 UNREGISTERED"),
        (Firebase(404, _google_error(404, "NOT_FOUND")), FAILED, "404 NOT_FOUND"),
        (Firebase(400, _google_error(400, "INVALID_ARGUMENT", "INVALID_ARGUMENT")), FAILED, "400 INVALID_ARGUMENT"),
        (Firebase(429, _google_error(429, "RESOURCE_EXHAUSTED", "QUOTA_EXCEEDED")), FAILED, "429 QUOTA_EXCEEDED"),
        (Firebase(403, _google_error(403, "PERMISSION_DENIED", "SENDER_ID_MISMATCH")), FAILED,
         "403 SENDER_ID_MISMATCH"),
        (Firebase(401, _google_error(401, "UNAUTHENTICATED")), DOWN, "401 UNAUTHENTICATED"),
        (Firebase(403, _google_error(403, "PERMISSION_DENIED")), DOWN, "403 PERMISSION_DENIED"),
        (Firebase(500, _google_error(500, "INTERNAL", "INTERNAL")), DOWN, "500 INTERNAL"),
        (Firebase(503, b"<html>no JSON</html>"), DOWN, "503 None"),
        (Firebase(400, b'"not an object"'), FAILED, "400 None"),
        (Firebase(error=requests.Timeout("too slow")), DOWN, "Timeout"),
        (Firebase(error=requests.ConnectionError("no route")), DOWN, "ConnectionError"),
        (Firebase(error=RefreshError("bad key")), DOWN, "RefreshError"),
    ],
)
def test_what_an_answer_means(app, caplog, firebase, outcome, logged):
    assert push.FcmSender("a-project", firebase).send("secret-address") is outcome

    assert [r.getMessage() for r in caplog.records] == [f"Push not sent: {logged}"]


def _service_account_key():
    """A made-up service account, base64 encoded as the setting holds it."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
    account = {
        "type": "service_account",
        "project_id": "a-made-up-project",
        "private_key": pem.decode(),
        "client_email": "push@a-made-up-project.iam.gserviceaccount.com",
        "token_uri": "https://oauth2.googleapis.com/token",
    }
    return base64.b64encode(json.dumps(account).encode()).decode()


def test_the_key_setting_chooses_the_sender(app):
    assert isinstance(push.sender_for(app.config), push.LogSender)

    sender = push.sender_for({"FIREBASE_SERVICE_ACCOUNT_B64": _service_account_key()})

    assert sender._url == "https://fcm.googleapis.com/v1/projects/a-made-up-project/messages:send"
    assert sender._session.credentials.scopes == ["https://www.googleapis.com/auth/firebase.messaging"]


def test_without_a_key_nothing_goes_out_and_no_flush_waits(app, init_db, waits):
    child, _, _ = _family()
    _news(child, 0)

    result = app.test_cli_runner().invoke(args=["push-flush"])

    assert result.output == "News push: 0 sent\n"
    assert waits == []
    assert _news_of(child) is None


def test_a_key_that_cannot_be_read_fails_the_job_and_keeps_the_news(app, init_db, monkeypatch, caplog):
    child, _, _ = _family()
    _news(child, 31)
    monkeypatch.setitem(app.config, "FIREBASE_SERVICE_ACCOUNT_B64", base64.b64encode(b"a-secret").decode())
    set_app_instance(app)

    with pytest.raises(ValueError):
        scheduled_push()

    assert _news_of(child) is not None
    assert "a-secret" not in caplog.text


def test_the_log_holds_no_address_token_or_name(app, init_db, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    parent = ParentFactory(_username="made-up-parent", nickname="Made Up Parent")
    _, token = _device(parent, "secret-address")
    child = _child_of(parent)
    child.nickname = "Made Up Child"
    _news(child, 31)
    firebase = Firebase(404, _google_error(404, "NOT_FOUND", "UNREGISTERED"))
    monkeypatch.setattr(push, "sender_for", lambda config: push.FcmSender("a-project", firebase))
    set_app_instance(app)
    caplog.clear()

    scheduled_push()

    assert "News push: 0 of 1 sent" in caplog.text
    for secret in ("secret-address", token, "made-up-parent", "Made Up"):
        assert secret not in caplog.text


# ---- Where to push ----------------------------------------------------------------


def _put(app, token, **body):
    return app.test_client().put(ROUTE, json={"token": token, **body})


@pytest.mark.parametrize("address", ["x", "x" * 255, None])
def test_a_device_sets_and_clears_its_push_address(app, client, init_db, address):
    parent = ParentFactory()
    device, token = _device(parent, "old-address")
    used, expires = device.last_used_at, device.expires_at

    response = client.put(ROUTE, json={"token": token, "push_address": address})

    assert response.status_code == 200
    assert response.get_json() == {"status": "success", "data": {}, "error": None}
    assert device.push_address == address
    # Neither a sign-in nor a use of the device
    assert (device.last_used_at, device.expires_at) == (used, expires)
    with client.session_transaction() as sess:
        assert "user" not in sess


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"push_address": ""},
        {"push_address": "x" * 256},
        {"push_address": 5},
        {"push_address": ["x"]},
        {"push_address": "\ud800"},
    ],
)
def test_anything_but_a_short_text_or_null_is_a_400(app, init_db, body):
    device, token = _device(ParentFactory(), "old-address")

    response = _put(app, token, **body)

    assert response.status_code == 400
    assert response.get_json()["error"] == "push_address must be text of 1 to 255 characters or null."
    assert device.push_address == "old-address"


def test_an_address_belongs_to_one_device(app, init_db):
    old, _ = _device(ParentFactory(), "the-phone")
    other, _ = _device(ParentFactory(), "another-phone")
    new, token = _device(ParentFactory(), None)

    assert _put(app, token, push_address="the-phone").status_code == 200

    assert [old.push_address, other.push_address, new.push_address] == [None, "another-phone", "the-phone"]


def test_a_push_address_that_cannot_be_saved_is_not_logged(app, init_db, caplog):
    caplog.set_level(logging.DEBUG)
    _, token = _device(ParentFactory(), None)
    db.session.execute(text(
        "CREATE TRIGGER no_address BEFORE UPDATE OF push_address ON parent_devices "
        "BEGIN SELECT RAISE(ABORT, 'no'); END"
    ))
    db.session.commit()
    try:
        response = _put(app, token, push_address="secret-address")

        assert response.status_code == 500
        assert response.get_json() == {"status": "error", "data": None, "error": "Internal server error"}
        assert "Push address not saved: IntegrityError" in caplog.text
        assert "secret-address" not in caplog.text
    finally:
        db.session.execute(text("DROP TRIGGER no_address"))
        db.session.commit()


@pytest.mark.parametrize(
    ("resource", "field", "value"),
    [("user", "news_at", "2026-01-01T00:00:00"), ("parentdevice", "push_address", "another")],
)
def test_the_admin_panel_never_shows_or_sets_what_push_keeps(app, init_db, resource, field, value):
    child, _, device = _family()
    _news(child, 5)
    record_id = child.id if resource == "user" else device.id
    admin = _client_of(app, AdminFactory().id)
    url = f"/api/admin/crud/{resource}"
    stored = (_news_of(child), device.push_address)

    listed = admin.get(url).get_json()["data"]
    fields = admin.get(f"/api/admin/crud/schema/{resource}").get_json()["fields"]
    changed = admin.put(f"{url}/{record_id}", json={field: value})

    assert changed.status_code == 200, changed.get_json()
    assert listed and all(field not in record for record in listed)
    assert field not in [f["name"] for f in fields]
    assert field not in changed.get_json()["data"]
    assert (_news_of(child), device.push_address) == stored
