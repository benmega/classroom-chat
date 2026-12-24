from unittest.mock import patch

import pytest
from application.extensions import db
from application.models.challenge import Challenge
from application.models.challenge_log import ChallengeLog
from application.models.classroom import Classroom
from application.models.course import Course
from application.models.level_game import LevelGame
from application.models.message import Message, message_classrooms, message_users
from application.models.project_template import ProjectTemplate
from application.models.user import User
from application.routes.admin import advanced_ops
from application.utilities.db_helpers import resolve_course_id
from sqlalchemy import func, select
from tests.factories import ClassroomFactory, UserFactory


def login_as_admin(client, admin_user):
    with client.session_transaction() as sess:
        sess["_user_id"] = str(admin_user.id)
        sess["_fresh"] = True
        sess["user"] = admin_user.id


CS1_ID = "560f1a9f22961295f9427742"


@pytest.fixture
def cs1_course(init_db):
    db.session.add(Course(id=CS1_ID, name="CS1", domain="codecombat.com"))
    db.session.commit()


def test_crud_schema(client, sample_admin):
    login_as_admin(client, sample_admin)

    resp = client.get("/api/admin/crud/schema/challenge")
    assert resp.status_code == 200
    assert resp.json["resource"] == "challenge"
    assert len(resp.json["fields"]) > 0

    resp = client.get("/api/admin/crud/schema/nonexistent")
    assert resp.status_code == 404


def test_crud_list_and_one(client, sample_admin):
    login_as_admin(client, sample_admin)

    resp = client.get("/api/admin/crud/challenge")
    assert resp.status_code == 200
    assert "data" in resp.json
    assert "total" in resp.json

    resp = client.get("/api/admin/crud/nonexistent")
    assert resp.status_code == 404

    c = Challenge(
        name="Test Chall",
        slug="test-chall",
        domain="domain",
        difficulty="easy",
        value=5,
    )
    db.session.add(c)
    db.session.commit()

    resp = client.get(f"/api/admin/crud/challenge/{c.id}")
    assert resp.status_code == 200
    assert resp.json["data"]["name"] == "Test Chall"

    resp = client.get("/api/admin/crud/challenge/99999")
    assert resp.status_code == 404


def test_crud_create_update_delete(client, sample_admin):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/crud/challenge",
        json={
            "name": "New Chall",
            "slug": "new-chall",
            "domain": "test-domain",
            "difficulty": "hard",
            "value": 15,
        },
    )
    assert resp.status_code == 200
    assert resp.json["data"]["name"] == "New Chall"
    new_id = resp.json["data"]["id"]

    resp = client.put(
        f"/api/admin/crud/challenge/{new_id}", json={"name": "Updated Chall Name"}
    )
    assert resp.status_code == 200
    assert resp.json["data"]["name"] == "Updated Chall Name"

    resp = client.delete(f"/api/admin/crud/challenge/{new_id}")
    assert resp.status_code == 200
    assert resp.json["data"]["id"] == str(new_id)

    resp = client.get(f"/api/admin/crud/challenge/{new_id}")
    assert resp.status_code == 404


def test_crud_classroom(client, sample_admin):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/crud/classroom",
        json={
            "id": "TEST_CLS_101",
            "name": "Test Classroom 101",
            "language": "Python",
        },
    )
    assert resp.status_code == 200
    assert resp.json["data"]["id"] == "TEST_CLS_101"
    assert resp.json["data"]["name"] == "Test Classroom 101"

    del_resp = client.delete("/api/admin/crud/classroom/TEST_CLS_101")
    assert del_resp.status_code == 200


@pytest.mark.usefixtures("cs1_course")
def test_bulk_add_challenges(client, sample_admin):
    login_as_admin(client, sample_admin)

    resp = client.post("/api/admin/challenges/bulk_add", json={})
    assert resp.status_code == 400

    resp = client.post(
        "/api/admin/challenges/bulk_add",
        json={"challenges": [{"name": "A", "slug": "a"}]},
    )
    assert resp.status_code == 200
    assert resp.json["data"]["skipped"] == 1

    resp = client.post(
        "/api/admin/challenges/bulk_add",
        json={"course_id": "1", "domain": "domain", "challenges": []},
    )
    assert resp.status_code == 400

    resp = client.post(
        "/api/admin/challenges/bulk_add",
        json={
            "course_id": "CS1",
            "domain": "domain",
            "challenges": [
                {"name": "Bulk 1", "slug": "bulk-1"},
                {"name": "Bulk 2", "slug": "bulk-2"},
                {"name": "Invalid"},
            ],
        },
    )
    assert resp.status_code == 200
    data = resp.json["data"]
    assert data["added"] == 2
    assert data["skipped"] == 1



@pytest.mark.usefixtures("cs1_course")
def test_bulk_add_challenges_keeps_fractional_values(client, sample_admin):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/challenges/bulk_add",
        json={
            "course_id": "CS1",
            "domain": "domain",
            "challenges": [
                {"name": "Half", "slug": "bulk-half", "value": 1.5},
                {"name": "Text", "slug": "bulk-text", "value": "2.5"},
                {"name": "Default", "slug": "bulk-default"},
                {"name": "Words", "slug": "bulk-words", "value": "lots"},
                {"name": "Endless", "slug": "bulk-endless", "value": "inf"},
            ],
        },
    )

    assert resp.status_code == 200
    data = resp.json["data"]
    assert data["added"] == 3
    assert data["skipped"] == 2
    assert data["errors"] == [
        "Invalid value for challenge: Words",
        "Invalid value for challenge: Endless",
    ]
    values = {
        c.slug: c.value
        for c in Challenge.query.filter(Challenge.slug.like("bulk-%")).all()
    }
    assert values == {"bulk-half": 1.5, "bulk-text": 2.5, "bulk-default": 1}


@pytest.mark.usefixtures("cs1_course")
def test_add_and_edit_challenge_keep_fractional_values(client, sample_admin):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/challenges/add",
        json={"name": "Fraction", "slug": "fraction", "course_id": "CS1", "value": 1.5},
    )
    assert resp.status_code == 200
    challenge_id = resp.json["data"]["id"]
    assert db.session.get(Challenge, challenge_id).value == 1.5

    resp = client.put(f"/api/admin/challenges/edit/{challenge_id}", json={"value": "0.5"})
    assert resp.status_code == 200
    db.session.expire_all()
    assert db.session.get(Challenge, challenge_id).value == 0.5

    # An empty value still means the default of 1
    resp = client.put(f"/api/admin/challenges/edit/{challenge_id}", json={"value": ""})
    assert resp.status_code == 200
    db.session.expire_all()
    assert db.session.get(Challenge, challenge_id).value == 1


@pytest.mark.parametrize("value", ["lots", "nan", "inf", -1, "-0.5", [1], {"a": 1}])
def test_add_and_edit_challenge_reject_a_value_that_is_not_a_number(
    client, sample_admin, value
):
    login_as_admin(client, sample_admin)
    existing = Challenge(name="Kept", slug="kept", domain="domain", value=2)
    db.session.add(existing)
    db.session.commit()

    resp = client.post(
        "/api/admin/challenges/add",
        json={"name": "Bad", "slug": "bad", "course_id": "CS1", "value": value},
    )
    assert resp.status_code == 400
    assert resp.json["error"] == "value must be a number"
    assert Challenge.query.filter_by(slug="bad").first() is None

    resp = client.put(
        f"/api/admin/challenges/edit/{existing.id}",
        json={"name": "Renamed", "value": value},
    )
    assert resp.status_code == 400
    db.session.expire_all()
    kept = db.session.get(Challenge, existing.id)
    assert (kept.name, kept.value) == ("Kept", 2)


# ---------------------------------------------------------------- course ids
# A claim compares the challenge's course_id with the course instance's course id.


def _write_course(client, path, slug, course_id, challenge=None):
    """Save a challenge's course through one of the four write paths."""
    fields = {"name": slug, "slug": slug, "domain": "domain", "course_id": course_id}
    if path == "add":
        return client.post("/api/admin/challenges/add", json=fields)
    if path == "bulk":
        return client.post("/api/admin/challenges/bulk_add", json={"challenges": [fields]})
    if path == "crud_create":
        return client.post("/api/admin/crud/challenge", json=fields)
    url = "/api/admin/challenges/edit/" if path == "edit" else "/api/admin/crud/challenge/"
    return client.put(f"{url}{challenge.id}", json={"course_id": course_id})


def _challenge_in(course_id):
    challenge = Challenge(name="Old", slug="old", domain="domain", course_id=course_id)
    db.session.add(challenge)
    db.session.commit()
    return challenge


@pytest.mark.usefixtures("cs1_course")
@pytest.mark.parametrize("course_id", ["cs1", " CS-1 ", CS1_ID])
@pytest.mark.parametrize("path", ["add", "bulk", "edit", "crud_create", "crud_update"])
def test_challenge_writes_store_the_course_id(client, sample_admin, path, course_id):
    login_as_admin(client, sample_admin)
    existing = _challenge_in("cs-1")

    resp = _write_course(client, path, "typed", course_id, existing)

    assert resp.status_code == 200
    db.session.expire_all()
    slug = "old" if path in ("edit", "crud_update") else "typed"
    assert Challenge.query.filter_by(slug=slug).one().course_id == CS1_ID


@pytest.mark.parametrize("path", ["add", "bulk", "edit", "crud_create", "crud_update"])
def test_challenge_writes_refuse_an_unknown_course(client, sample_admin, path):
    login_as_admin(client, sample_admin)
    existing = _challenge_in(None)

    resp = _write_course(client, path, "typed", "nowhere", existing)

    if path == "bulk":
        assert resp.json["data"]["added"] == 0
        assert resp.json["data"]["errors"] == ["Unknown course: nowhere (challenge: typed)"]
    else:
        assert resp.status_code == 400
        assert resp.json["error"] == "Unknown course: nowhere"
    db.session.expire_all()
    assert [(c.slug, c.course_id) for c in Challenge.query.all()] == [("old", None)]


@pytest.mark.parametrize("path", ["edit", "crud_update"])
def test_challenge_edit_keeps_a_stored_course_that_has_no_row(client, sample_admin, path):
    login_as_admin(client, sample_admin)
    existing = _challenge_in("retired")

    resp = _write_course(client, path, "old", "retired", existing)

    assert resp.status_code == 200
    db.session.expire_all()
    assert existing.course_id == "retired"


# ---------------------------------------------------------------- slug renames
# Logs, project templates and level games refer to a challenge by its slug as plain
# text. A rename has to move them, or refuse to leave them pointing at nothing.


def _challenge_with_references(slug="old-slug"):
    """A challenge plus a template and a level game that point at its slug."""
    challenge = Challenge(name="Original", slug=slug, domain="domain", value=1)
    db.session.add_all(
        [
            challenge,
            ProjectTemplate(name=f"Template {slug}", description="d", challenge_slug=slug),
            LevelGame(
                assigned_lesson="1.1",
                progression_order=1,
                game_name="Game",
                game_url="https://example.com/game",
                challenge_slug=slug,
            ),
        ]
    )
    db.session.commit()
    return challenge


def _log(user, slug, instance="inst-1"):
    db.session.add(
        ChallengeLog(
            user_id=user.id,
            domain="domain",
            challenge_slug=slug,
            course_instance=instance,
        )
    )
    db.session.commit()


def _logs():
    """Every log as (username, slug, course instance), whatever order they were made in."""
    db.session.expire_all()
    return sorted(
        (
            (db.session.get(User, log.user_id).username, log.challenge_slug, log.course_instance)
            for log in ChallengeLog.query.all()
        ),
        key=str,
    )


def _rename(client, challenge, slug, **fields):
    return client.put(
        f"/api/admin/challenges/edit/{challenge.id}", json={"slug": slug, **fields}
    )


def test_renaming_a_challenge_moves_its_logs_templates_and_level_games(
    client, sample_admin
):
    login_as_admin(client, sample_admin)
    challenge = _challenge_with_references()
    other = _challenge_with_references("other-slug")
    first, second = UserFactory(username="first"), UserFactory(username="second")
    db.session.commit()
    _log(first, "old-slug", "inst-1")
    _log(first, "old-slug", "inst-2")
    _log(second, "old-slug", None)
    _log(first, "other-slug", "inst-1")

    resp = _rename(client, challenge, "new-slug", name="Renamed")

    assert resp.status_code == 200
    assert resp.json["data"] == {
        "message": "Challenge updated successfully",
        "logs_moved": 3,
    }
    db.session.expire_all()
    assert (challenge.slug, challenge.name) == ("new-slug", "Renamed")
    assert _logs() == [
        ("first", "new-slug", "inst-1"),
        ("first", "new-slug", "inst-2"),
        ("first", "other-slug", "inst-1"),
        ("second", "new-slug", None),
    ]
    assert ProjectTemplate.query.filter_by(challenge_slug="new-slug").count() == 1
    assert LevelGame.query.filter_by(challenge_slug="new-slug").count() == 1
    assert ProjectTemplate.query.filter_by(challenge_slug="old-slug").count() == 0
    assert LevelGame.query.filter_by(challenge_slug="old-slug").count() == 0
    # The other challenge's references stay where they were
    assert other.slug == "other-slug"
    assert ProjectTemplate.query.filter_by(challenge_slug="other-slug").count() == 1
    assert LevelGame.query.filter_by(challenge_slug="other-slug").count() == 1


def test_a_rename_that_would_duplicate_a_log_is_refused_and_changes_nothing(
    client, sample_admin
):
    login_as_admin(client, sample_admin)
    challenge = _challenge_with_references()
    student = UserFactory(username="student")
    db.session.commit()
    # Logs under the new slug can exist without a challenge of that slug
    _log(student, "old-slug", "inst-1")
    _log(student, "new-slug", "inst-1")

    resp = _rename(client, challenge, "new-slug", name="Renamed", value=9)

    assert resp.status_code == 409
    assert resp.json["status"] == "error"
    assert "Cannot rename 'old-slug' to 'new-slug'" in resp.json["error"]
    assert "1 completion log under the old slug would duplicate" in resp.json["error"]
    db.session.expire_all()
    # The other fields of the same request were not applied either
    assert (challenge.slug, challenge.name, challenge.value) == ("old-slug", "Original", 1)
    assert _logs() == [
        ("student", "new-slug", "inst-1"),
        ("student", "old-slug", "inst-1"),
    ]
    assert ProjectTemplate.query.filter_by(challenge_slug="old-slug").count() == 1
    assert LevelGame.query.filter_by(challenge_slug="old-slug").count() == 1


def test_a_rename_is_refused_when_two_logs_without_a_course_instance_would_meet(
    client, sample_admin
):
    login_as_admin(client, sample_admin)
    challenge = _challenge_with_references()
    student = UserFactory(username="student")
    db.session.commit()
    _log(student, "old-slug", None)
    _log(student, "new-slug", None)

    resp = _rename(client, challenge, "new-slug")

    assert resp.status_code == 409
    db.session.expire_all()
    assert challenge.slug == "old-slug"
    assert _logs() == [("student", "new-slug", None), ("student", "old-slug", None)]


def test_a_rename_goes_through_when_the_logs_do_not_overlap(client, sample_admin):
    login_as_admin(client, sample_admin)
    challenge = _challenge_with_references()
    first, second = UserFactory(username="first"), UserFactory(username="second")
    db.session.commit()
    # Same student in another course instance, another student in the same one, and a
    # log without an instance next to one with an instance: none of them is a duplicate
    _log(first, "old-slug", "inst-1")
    _log(first, "new-slug", "inst-2")
    _log(second, "new-slug", "inst-1")
    _log(second, "old-slug", None)
    _log(first, "new-slug", None)

    resp = _rename(client, challenge, "new-slug")

    assert resp.status_code == 200
    assert resp.json["data"]["logs_moved"] == 2
    assert _logs() == [
        ("first", "new-slug", "inst-1"),
        ("first", "new-slug", "inst-2"),
        ("first", "new-slug", None),
        ("second", "new-slug", "inst-1"),
        ("second", "new-slug", None),
    ]


def _one_challenge(slug="guarded-level"):
    challenge = Challenge(name="Guarded", slug=slug, domain="codecombat.com", value=1, sequence=1)
    db.session.add(challenge)
    db.session.commit()
    return challenge


@pytest.mark.parametrize(
    "fields",
    [{"slug": "   "}, {"slug": ["a"]}, {"slug": None}, {"sequence": "abc"}, {"sequence": 1.5}, {"name": 5}],
)
def test_challenge_edit_refuses_a_bad_field(client, sample_admin, fields):
    login_as_admin(client, sample_admin)
    challenge = _one_challenge()

    resp = client.put(f"/api/admin/challenges/edit/{challenge.id}", json=fields)

    assert resp.status_code == 400
    db.session.refresh(challenge)
    assert (challenge.name, challenge.slug, challenge.sequence) == ("Guarded", "guarded-level", 1)


@pytest.mark.parametrize(
    "updates",
    ["x", ["x"], [{"id": 1, "sequence": "abc"}], [{"id": [1], "sequence": 2}]],
)
def test_reorder_refuses_a_bad_update_and_changes_nothing(client, sample_admin, updates):
    login_as_admin(client, sample_admin)
    challenge = _one_challenge()
    if isinstance(updates, list) and isinstance(updates[0], dict):
        updates = [{"id": challenge.id, "sequence": 7}, *updates]

    resp = client.put("/api/admin/challenges/reorder", json={"updates": updates})

    assert resp.status_code == 400
    db.session.refresh(challenge)
    assert challenge.sequence == 1


@pytest.mark.parametrize("body", [["x"], "x", 5])
def test_challenge_writes_refuse_a_body_that_is_not_an_object(client, sample_admin, body):
    login_as_admin(client, sample_admin)
    challenge = _one_challenge()

    responses = [
        client.post("/api/admin/challenges/add", json=body),
        client.post("/api/admin/challenges/bulk_add", json=body),
        client.put("/api/admin/challenges/reorder", json=body),
        client.put(f"/api/admin/challenges/edit/{challenge.id}", json=body),
    ]

    assert [r.status_code for r in responses] == [400, 400, 400, 400]


def test_bulk_add_reports_a_malformed_row_and_adds_the_rest(client, sample_admin):
    login_as_admin(client, sample_admin)
    good = {"name": "Good", "slug": "good-level", "domain": "codecombat.com", "course_id": "cs-1"}
    db.session.add(Course(id=resolve_course_id("cs-1"), name="CS 1", domain="codecombat.com"))
    db.session.commit()

    resp = client.post(
        "/api/admin/challenges/bulk_add",
        json={"challenges": ["Kithgard", {**good, "slug": ["a"]}, {**good, "slug": "b", "sequence": "x"}, good]},
    )

    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert (data["added"], data["skipped"], len(data["errors"])) == (1, 3, 3)
    assert [c.slug for c in Challenge.query.all()] == ["good-level"]


def test_saving_a_challenge_with_its_own_slug_moves_nothing(client, sample_admin):
    login_as_admin(client, sample_admin)
    challenge = _challenge_with_references()
    student = UserFactory(username="student")
    db.session.commit()
    _log(student, "old-slug")

    resp = _rename(client, challenge, "old-slug", value=3)

    assert resp.status_code == 200
    assert resp.json["data"] == {"message": "Challenge updated successfully"}
    assert _logs() == [("student", "old-slug", "inst-1")]


def test_a_slug_that_another_challenge_has_cannot_be_taken(client, sample_admin):
    login_as_admin(client, sample_admin)
    challenge = _challenge_with_references()
    _challenge_with_references("taken")
    student = UserFactory(username="student")
    db.session.commit()
    _log(student, "old-slug")

    resp = _rename(client, challenge, "taken")

    assert resp.status_code == 400
    assert resp.json["error"] == "Challenge with this slug already exists"
    assert _logs() == [("student", "old-slug", "inst-1")]


def test_the_generic_admin_editor_moves_logs_on_a_rename_too(client, sample_admin):
    login_as_admin(client, sample_admin)
    challenge = _challenge_with_references()
    clashing = _challenge_with_references("clash-old")
    student = UserFactory(username="student")
    db.session.commit()
    _log(student, "old-slug")
    _log(student, "clash-old")
    _log(student, "clash-new")

    resp = client.put(f"/api/admin/crud/challenge/{challenge.id}", json={"slug": "new-slug"})

    assert resp.status_code == 200
    assert resp.json["data"]["slug"] == "new-slug"
    assert ("student", "new-slug", "inst-1") in _logs()
    assert ProjectTemplate.query.filter_by(challenge_slug="new-slug").count() == 1
    assert LevelGame.query.filter_by(challenge_slug="new-slug").count() == 1

    # The same refusal as the challenge page, in the editor's error format
    resp = client.put(
        f"/api/admin/crud/challenge/{clashing.id}",
        json={"slug": "clash-new", "name": "Renamed"},
    )
    assert resp.status_code == 409
    assert "Cannot rename 'clash-old' to 'clash-new'" in resp.json["error"]
    db.session.expire_all()
    assert (clashing.slug, clashing.name) == ("clash-old", "Original")

    # react-admin sends the whole record back: an unchanged slug is not a rename
    resp = client.put(
        f"/api/admin/crud/challenge/{challenge.id}",
        json={"slug": "new-slug", "name": "Edited"},
    )
    assert resp.status_code == 200
    assert ("student", "new-slug", "inst-1") in _logs()

    resp = client.put(f"/api/admin/crud/challenge/{challenge.id}", json={"slug": ""})
    assert resp.status_code == 400


def _add_messages(user, count, **kwargs):
    messages = [Message(user_id=user.id, content=f"m{i}", **kwargs) for i in range(count)]
    db.session.add_all(messages)
    db.session.commit()
    return messages


def test_advanced_ops(client, sample_admin):
    login_as_admin(client, sample_admin)

    # purge-history with nothing to purge
    resp = client.post("/api/admin/advanced/purge-history")
    assert resp.status_code == 200
    assert resp.json["data"]["deleted_messages"] == 0


def test_purge_history_deletes_every_message(client, sample_admin, sample_user):
    _add_messages(sample_user, 2, is_global=True)
    login_as_admin(client, sample_admin)
    assert Message.query.count() == 2

    resp = client.post("/api/admin/advanced/purge-history")

    assert resp.status_code == 200
    assert resp.json["status"] == "success"
    assert resp.json["data"] == {
        "message": "History purged successfully.",
        "deleted_messages": 2,
    }
    assert Message.query.count() == 0


def test_purge_history_leaves_users_and_classrooms_alone(
    client, sample_admin, sample_user
):
    classroom = ClassroomFactory()
    _add_messages(sample_user, 2, is_global=True)
    users, classrooms = User.query.count(), Classroom.query.count()
    login_as_admin(client, sample_admin)

    resp = client.post("/api/admin/advanced/purge-history")

    assert resp.status_code == 200
    assert User.query.count() == users
    assert Classroom.query.count() == classrooms
    assert db.session.get(Classroom, classroom.id) is not None


def _targeted_message(author, classroom, recipient):
    msg = Message(user_id=author.id, content="targeted")
    msg.target_classrooms.append(classroom)
    msg.target_users.append(recipient)
    db.session.add(msg)
    db.session.commit()
    return msg


def test_purge_history_removes_the_targets_of_the_purged_messages(
    client, sample_admin, sample_user
):
    _targeted_message(sample_user, ClassroomFactory(), UserFactory())
    login_as_admin(client, sample_admin)

    resp = client.post("/api/admin/advanced/purge-history")

    assert resp.status_code == 200
    assert Message.query.count() == 0
    assert db.session.execute(select(func.count()).select_from(message_classrooms)).scalar() == 0
    assert db.session.execute(select(func.count()).select_from(message_users)).scalar() == 0


def test_message_created_after_a_purge_does_not_inherit_the_old_audience(
    client, sample_admin, sample_user
):
    _targeted_message(sample_user, ClassroomFactory(), UserFactory())
    login_as_admin(client, sample_admin)
    assert client.post("/api/admin/advanced/purge-history").status_code == 200

    fresh = Message(user_id=sample_user.id, content="fresh")
    db.session.add(fresh)
    db.session.commit()
    db.session.expire_all()

    assert fresh.target_classrooms == []
    assert fresh.target_users == []



def test_purge_history_rolls_back_and_hides_nothing_when_the_delete_fails(
    client, sample_admin, sample_user
):
    _add_messages(sample_user, 2, is_global=True)
    login_as_admin(client, sample_admin)

    with patch.object(db.session, "commit", side_effect=RuntimeError("disk full")):
        resp = client.post("/api/admin/advanced/purge-history")

    assert resp.status_code == 500
    assert resp.json["status"] == "error"
    assert "Failed to purge history" in resp.json["error"]
    assert Message.query.count() == 2


@pytest.mark.parametrize("who", ["anonymous", "student"])
def test_purge_history_is_refused_to_non_admins_and_deletes_nothing(
    client, sample_user, who
):
    _add_messages(sample_user, 2, is_global=True)
    if who == "student":
        with client.session_transaction() as sess:
            sess["user"] = sample_user.id

    resp = client.post("/api/admin/advanced/purge-history")

    assert resp.status_code == (401 if who == "anonymous" else 403)
    assert Message.query.count() == 2


def test_every_admin_module_registers_on_the_one_admin_blueprint(test_app):
    import importlib
    import pkgutil

    import application.routes.admin as admin_package
    from application.routes.admin.blueprint import admin_bp
    from application.routes.admin_routes import admin_bp as exported_bp

    assert exported_bp is admin_bp
    assert test_app.blueprints["admin"] is admin_bp

    modules = [
        importlib.import_module(f"{admin_package.__name__}.{info.name}")
        for info in pkgutil.iter_modules(admin_package.__path__)
        if info.name not in {"blueprint", "crud_routes"}
    ]
    assert modules
    assert all(module.admin_bp is admin_bp for module in modules)


@pytest.mark.parametrize("variant", ["Old-Slug", "old slug", "OLD SLUG"])
def test_a_slug_that_differs_only_by_case_or_dashes_is_taken(client, sample_admin, variant):
    login_as_admin(client, sample_admin)
    _challenge_with_references()
    other = _challenge_with_references("other")

    add = client.post(
        "/api/admin/challenges/add",
        json={"name": "Copy", "slug": variant, "course_id": "CS1"},
    )
    bulk = client.post(
        "/api/admin/challenges/bulk_add",
        json={
            "course_id": "CS1",
            "domain": "domain",
            "challenges": [{"name": "Copy", "slug": variant}],
        },
    )
    create = client.post(
        "/api/admin/crud/challenge",
        json={"name": "Copy", "slug": variant, "domain": "domain", "difficulty": "easy"},
    )
    edit = _rename(client, other, variant)

    assert add.status_code == 400
    assert bulk.json["data"]["added"] == 0
    assert create.status_code == 409
    assert edit.status_code == 400
    assert Challenge.query.count() == 2


def test_a_challenge_can_change_the_case_of_its_own_slug(client, sample_admin):
    login_as_admin(client, sample_admin)
    challenge = _challenge_with_references()

    resp = _rename(client, challenge, "Old-Slug")

    assert resp.status_code == 200
    assert db.session.get(Challenge, challenge.id).slug == "Old-Slug"
