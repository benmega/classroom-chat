from unittest.mock import patch

import pytest
from application.extensions import db
from application.models.challenge_log import ChallengeLog
from application.models.classroom import Classroom
from application.models.duck_transaction import DuckTransaction
from application.models.user import User
from application.routes.admin.user_mgmt import (
    MAX_ADMIN_ADJUSTMENT,
    MAX_INITIAL_DUCKS,
)
from sqlalchemy.exc import IntegrityError
from tests.factories import ClassroomFactory, UserFactory


def login_as_admin(client, admin_user):
    with client.session_transaction() as sess:
        sess["_user_id"] = str(admin_user.id)
        sess["_fresh"] = True
        sess["user"] = admin_user.id


def test_pending_users(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)

    pending_user = User(
        username="pendingstudent",
        is_approved=False,
        role="student",
        password_hash="dummy",
    )
    db.session.add(pending_user)
    db.session.commit()

    cl = ChallengeLog(user_id=pending_user.id, domain="python", challenge_slug="slug1")
    db.session.add(cl)
    db.session.commit()

    response = client.get("/api/admin/pending_users")
    assert response.status_code == 200
    data = response.get_json()
    assert "users" in data["data"]
    usernames = [u["username"] for u in data["data"]["users"]]
    assert "pendingstudent" in usernames


def test_approve_and_reject_user(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)

    u1 = User(
        username="approvestudent",
        is_approved=False,
        role="student",
        password_hash="dummy",
    )
    u2 = User(
        username="rejectstudent",
        is_approved=False,
        role="student",
        password_hash="dummy",
    )
    db.session.add_all([u1, u2])
    db.session.commit()

    resp = client.post(f"/api/admin/approve_user/{u1.id}")
    assert resp.status_code == 200
    assert u1.is_approved is True

    resp = client.post(f"/api/admin/reject_user/{u2.id}")
    assert resp.status_code == 200
    assert User.query.filter_by(username="rejectstudent").first() is None


def test_toggle_user_chat(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    assert getattr(sample_user, "can_chat", True) is True

    resp = client.post(f"/api/admin/user/{sample_user.id}/toggle-chat")
    assert resp.status_code == 200
    assert resp.get_json()["data"]["can_chat"] is False

    resp = client.post(f"/api/admin/user/{sample_user.id}/toggle-chat")
    assert resp.status_code == 200
    assert resp.get_json()["data"]["can_chat"] is True


def test_get_users_pagination_and_search(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    resp = client.get(f"/api/admin/users?search={sample_user.username}")
    assert resp.status_code == 200
    data = resp.get_json()
    assert len(data["users"]) == 1
    assert data["users"][0]["username"] == sample_user.username

    resp = client.get("/api/admin/users?search=nonexistent_search_query")
    assert resp.status_code == 200
    data = resp.get_json()
    assert len(data["users"]) == 0


def test_reset_password(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/reset_password",
        json={"username": sample_user.username, "new_password": "newsecurepassword123"},
    )
    assert resp.status_code == 200
    assert resp.get_json()["success"] is True

    # Trying to reset another admin's password should fail
    other_admin = User(username="otheradmin", role="admin", password_hash="dummy")
    db.session.add(other_admin)
    db.session.commit()

    resp = client.post(
        "/api/admin/reset_password",
        json={"username": "otheradmin", "new_password": "password"},
    )
    assert resp.status_code == 403
    assert resp.get_json()["success"] is False

    resp = client.post(
        "/api/admin/reset_password",
        json={"username": "nonexistentuser", "new_password": "password"},
    )
    assert resp.status_code == 404

    resp = client.post("/api/admin/reset_password", json={})
    assert resp.status_code == 400


def test_reset_password_accepts_a_form_post(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/reset_password",
        data={"username": sample_user.username, "new_password": "formpassword123"},
    )

    assert resp.status_code == 200
    assert resp.get_json()["success"] is True
    assert db.session.get(User, sample_user.id).check_password("formpassword123")


@pytest.mark.parametrize(
    ("body", "content_type"),
    [
        ("null", "application/json"),
        ("[1, 2]", "application/json"),
        ("not json at all", "application/json"),
        ("plain text", "text/plain"),
        ("", None),
    ],
)
def test_reset_password_without_a_usable_body_is_a_400(
    client, sample_admin, body, content_type
):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/reset_password", data=body, content_type=content_type
    )

    assert resp.status_code == 400
    assert resp.get_json() == {
        "success": False,
        "message": "Username and new password required",
    }


def test_create_user(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/create_user",
        data={"username": "newstudent", "password": "password123", "ducks": 5},
    )
    assert resp.status_code == 200
    assert resp.get_json()["success"] is True

    u = User.query.filter_by(username="newstudent").first()
    assert u is not None
    assert u.duck_balance == 5

    resp = client.post(
        "/api/admin/create_user",
        data={
            "username": "new student!",  # invalid characters
            "password": "password",
            "ducks": 0,
        },
    )
    assert resp.status_code == 400

    resp = client.post(
        "/api/admin/create_user",
        data={"username": "newstudent", "password": "password", "ducks": 0},
    )
    assert resp.status_code == 409

    resp = client.post("/api/admin/create_user", data={})
    assert resp.status_code == 400


def test_create_parent_and_admin_user(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)

    # Create parent
    resp = client.post(
        "/api/admin/create_user",
        data={"username": "newparent", "password": "password123", "role": "parent"},
    )
    assert resp.status_code == 200
    assert resp.get_json()["success"] is True

    parent = User.query.filter_by(username="newparent").first()
    assert parent is not None
    assert parent.role == "parent"
    assert parent.is_approved is True
    assert parent.duck_balance == 0

    # Create admin
    resp = client.post(
        "/api/admin/create_user",
        data={"username": "newadmin", "password": "password123", "role": "admin"},
    )
    assert resp.status_code == 200
    assert resp.get_json()["success"] is True

    admin = User.query.filter_by(username="newadmin").first()
    assert admin is not None
    assert admin.role == "admin"
    assert admin.is_approved is True

    # Create observer
    resp = client.post(
        "/api/admin/create_user",
        data={"username": "newobserver", "password": "password123", "role": "observer", "ducks": 50},
    )
    assert resp.status_code == 200
    assert resp.get_json()["success"] is True

    observer = User.query.filter_by(username="newobserver").first()
    assert observer is not None
    assert observer.role == "observer"
    assert observer.is_approved is True
    assert observer.duck_balance == 0

    # Invalid role
    resp = client.post(
        "/api/admin/create_user",
        data={"username": "badroleuser", "password": "password123", "role": "invalid"},
    )
    assert resp.status_code == 400
    assert "Invalid role" in resp.get_json()["message"]


@pytest.mark.parametrize(
    "fields",
    [{"username": 123}, {"password": 12345}, {"role": ["student"]}, {"ducks": float("inf")}],
)
def test_create_user_refuses_input_of_the_wrong_type(client, sample_admin, init_db, fields):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/create_user",
        json={"username": "typed_user", "password": "password123", **fields},
    )

    assert resp.status_code == 400
    assert User.query.filter_by(username="typed_user").first() is None


@pytest.mark.parametrize(
    ("error", "status"),
    [(RuntimeError("boom"), 500), (IntegrityError("INSERT", {}, Exception("unique")), 409)],
)
def test_create_user_logs_a_failure(client, test_app, sample_admin, init_db, error, status):
    login_as_admin(client, sample_admin)

    with (
        patch("application.routes.admin.user_mgmt.save_new_user", side_effect=error),
        patch.object(test_app.logger, "exception") as logged,
    ):
        resp = client.post(
            "/api/admin/create_user", json={"username": "typed_user", "password": "password123"}
        )

    assert resp.status_code == status
    logged.assert_called_once()


def test_create_user_rejects_initial_ducks_above_the_cap(
    client, sample_admin, init_db
):
    login_as_admin(client, sample_admin)

    for index, ducks in enumerate(
        [MAX_INITIAL_DUCKS + 1, 10**12, "9" * 400]
    ):
        resp = client.post(
            "/api/admin/create_user",
            data={"username": f"richkid{index}", "password": "password123", "ducks": ducks},
        )

        assert resp.status_code == 400
        assert resp.get_json() == {
            "success": False,
            "message": f"Initial ducks must be between 0 and {MAX_INITIAL_DUCKS}",
        }
        assert User.query.filter_by(username=f"richkid{index}").first() is None


def test_create_user_accepts_the_maximum_initial_ducks(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/create_user",
        data={"username": "maxducks", "password": "password123", "ducks": MAX_INITIAL_DUCKS},
    )

    assert resp.status_code == 200
    created = User.query.filter_by(username="maxducks").one()
    assert created.duck_balance == MAX_INITIAL_DUCKS
    assert created.earned_ducks == MAX_INITIAL_DUCKS


def test_create_user_retries_when_generated_slug_collides(
    client, sample_admin, init_db, monkeypatch
):
    login_as_admin(client, sample_admin)
    UserFactory(_username="first_sam", nickname="Sam")  # slug "sam"
    real_generate_slug = User.generate_slug
    calls = []

    def racy_generate_slug(self):
        calls.append(1)
        if len(calls) == 1:
            self.slug = "sam"  # computed before the other creation committed
            return self.slug
        return real_generate_slug(self)

    monkeypatch.setattr(User, "generate_slug", racy_generate_slug)

    resp = client.post(
        "/api/admin/create_user",
        data={"username": "sam", "password": "password123", "ducks": 5},
    )

    assert resp.status_code == 200
    created = User.query.filter_by(username="sam").one()
    assert created.slug == "sam-1"
    assert created.duck_balance == 5


def test_remove_user(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/remove_user", data={"username": sample_user.username}
    )
    assert resp.status_code == 200
    assert resp.get_json()["success"] is True
    assert User.query.filter_by(username=sample_user.username).first() is None

    other_admin = User(username="otheradmin2", role="admin", password_hash="dummy")
    db.session.add(other_admin)
    db.session.commit()

    resp = client.post("/api/admin/remove_user", data={"username": "otheradmin2"})
    assert resp.status_code == 403

    resp = client.post("/api/admin/remove_user", data={"username": "notfounduser"})
    assert resp.status_code == 404

    resp = client.post("/api/admin/remove_user", data={})
    assert resp.status_code == 400


def test_remove_user_refuses_to_remove_the_logged_in_admin(
    client, sample_admin, init_db
):
    login_as_admin(client, sample_admin)
    admin_id = sample_admin.id

    resp = client.post("/api/admin/remove_user", data={"username": sample_admin.username})

    assert resp.status_code == 403
    body = resp.get_json()
    assert body["success"] is False
    assert body["message"] == "Cannot remove another admin"
    assert db.session.get(User, admin_id) is not None


def test_remove_user_blocked_by_related_records_is_a_logged_409(
    client, sample_admin, sample_user, caplog
):
    from unittest.mock import patch

    from sqlalchemy.exc import IntegrityError

    login_as_admin(client, sample_admin)
    username = sample_user.username

    with (
        caplog.at_level("ERROR"),
        patch(
            "application.extensions.db.session.commit",
            side_effect=IntegrityError("DELETE FROM users", {}, Exception("FK failed")),
        ),
    ):
        resp = client.post("/api/admin/remove_user", data={"username": username})

    assert resp.status_code == 409
    assert resp.get_json() == {
        "success": False,
        "message": "User has related records that prevent deletion",
    }
    assert "remove_user blocked by related records" in caplog.text
    assert User.query.filter_by(username=username).first() is not None


def test_remove_user_unexpected_failure_is_logged(
    client, sample_admin, sample_user, caplog
):
    from unittest.mock import patch

    login_as_admin(client, sample_admin)
    username = sample_user.username

    with (
        caplog.at_level("ERROR"),
        patch(
            "application.extensions.db.session.commit", side_effect=Exception("DB Error")
        ),
    ):
        resp = client.post("/api/admin/remove_user", data={"username": username})

    assert resp.status_code == 500
    assert resp.get_json()["message"] == "Internal server error"
    assert "remove_user failed" in caplog.text
    assert User.query.filter_by(username=username).first() is not None


def test_adjust_ducks(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    sample_user.duck_balance = 10
    db.session.commit()

    resp = client.post(
        "/api/admin/adjust_ducks", data={"username": sample_user.username, "amount": 15}
    )
    assert resp.status_code == 200
    assert sample_user.duck_balance == 25

    resp = client.post(
        "/api/admin/adjust_ducks", data={"username": "notfound", "amount": 10}
    )
    assert resp.status_code == 404

    resp = client.post("/api/admin/adjust_ducks", data={})
    assert resp.status_code == 400


@pytest.mark.parametrize("role", ["parent", "observer"])
def test_adjust_ducks_refuses_accounts_that_hold_none(client, sample_admin, role):
    login_as_admin(client, sample_admin)
    holder = UserFactory(role=role)
    db.session.commit()

    resp = client.post(
        "/api/admin/adjust_ducks", data={"username": holder.username, "amount": 5}
    )

    assert resp.status_code == 400
    assert resp.get_json()["success"] is False
    assert DuckTransaction.query.filter_by(user_id=holder.id).count() == 0


def test_update_user_details_does_not_accept_a_teacher_role(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    client.put(f"/api/admin/user/{sample_user.id}", json={"role": "teacher"})

    db.session.refresh(sample_user)
    assert sample_user.role == "student"


BAD_ADMIN_AMOUNTS = [
    "nan",
    "NaN",
    "inf",
    "-inf",
    "1e999",
    "1e308",
    "-1e308",
    str(MAX_ADMIN_ADJUSTMENT + 0.5),
    str(-MAX_ADMIN_ADJUSTMENT - 1),
]


@pytest.mark.parametrize("amount", BAD_ADMIN_AMOUNTS)
def test_adjust_ducks_rejects_non_finite_and_oversized_amounts(
    client, sample_admin, sample_user, amount
):
    login_as_admin(client, sample_admin)
    sample_user.duck_balance = 10
    sample_user.earned_ducks = 10
    db.session.commit()

    resp = client.post(
        "/api/admin/adjust_ducks", data={"username": sample_user.username, "amount": amount}
    )

    assert resp.status_code == 400
    assert resp.get_json()["success"] is False
    user = db.session.get(User, sample_user.id)
    assert (user.duck_balance, user.earned_ducks) == (10, 10)
    assert DuckTransaction.query.filter_by(user_id=user.id).count() == 0


def test_adjust_ducks_accepts_the_maximum_amount(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/adjust_ducks",
        data={"username": sample_user.username, "amount": MAX_ADMIN_ADJUSTMENT},
    )

    assert resp.status_code == 200
    assert db.session.get(User, sample_user.id).duck_balance == MAX_ADMIN_ADJUSTMENT


def test_adjust_ducks_failure_is_a_generic_500_and_rolls_back(
    client, sample_admin, sample_user
):
    login_as_admin(client, sample_admin)
    user_id = sample_user.id

    with patch.object(User, "add_ducks", side_effect=RuntimeError("secret detail")):
        resp = client.post(
            "/api/admin/adjust_ducks", data={"username": sample_user.username, "amount": 5}
        )

    assert resp.status_code == 500
    assert resp.get_json() == {"success": False, "message": "Internal server error"}
    assert db.session.get(User, user_id).duck_balance == 0


@pytest.mark.parametrize("amount", BAD_ADMIN_AMOUNTS)
def test_adjust_packets_rejects_non_finite_and_oversized_amounts(
    client, sample_admin, sample_user, amount
):
    login_as_admin(client, sample_admin)
    sample_user.packets = 3
    db.session.commit()

    resp = client.post(
        "/api/admin/adjust_packets",
        data={"username": sample_user.username, "amount": amount},
    )

    assert resp.status_code == 400
    assert resp.get_json()["success"] is False
    assert db.session.get(User, sample_user.id).packets == 3


def test_adjust_packets_accepts_a_valid_amount(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)
    sample_user.packets = 3
    db.session.commit()

    resp = client.post(
        "/api/admin/adjust_packets",
        data={"username": sample_user.username, "amount": MAX_ADMIN_ADJUSTMENT},
    )

    assert resp.status_code == 200
    assert db.session.get(User, sample_user.id).packets == 3 + MAX_ADMIN_ADJUSTMENT


def test_adjust_packets_is_applied_in_sql_not_from_a_stale_orm_value(
    client, sample_admin, sample_user
):
    from sqlalchemy import text

    login_as_admin(client, sample_admin)
    sample_user.packets = 3
    db.session.commit()
    uid = sample_user.id

    # A concurrent writer moved the balance; the loaded instance still says 3.
    db.session.execute(text("UPDATE users SET packets = 10 WHERE id = :i"), {"i": uid})
    assert sample_user.packets == 3

    resp = client.post(
        "/api/admin/adjust_packets",
        data={"username": sample_user.username, "amount": "-4.5"},
    )

    assert resp.status_code == 200
    db.session.expire_all()
    assert db.session.get(User, uid).packets == 5.5


def test_parent_linking(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)

    parent = User(username="parentuser", role="parent", password_hash="dummy")
    child = User(username="childuser", role="student", password_hash="dummy")
    db.session.add_all([parent, child])
    db.session.commit()

    resp = client.post(f"/api/admin/parents/{parent.id}/link/{child.id}")
    assert resp.status_code == 200
    assert child in parent.children

    resp = client.get(f"/api/admin/parents/{parent.id}/children")
    assert resp.status_code == 200
    assert len(resp.get_json()["children"]) == 1
    assert resp.get_json()["children"][0]["username"] == "childuser"

    resp = client.post(f"/api/admin/parents/{parent.id}/unlink/{child.id}")
    assert resp.status_code == 200
    assert child not in parent.children

    resp = client.get("/api/admin/parents/9999/children")
    assert resp.status_code == 404

    resp = client.post(f"/api/admin/parents/9999/link/{child.id}")
    assert resp.status_code == 404

    resp = client.post(f"/api/admin/parents/9999/unlink/{child.id}")
    assert resp.status_code == 404


def test_connection_card(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    resp = client.get(f"/api/admin/user/{sample_user.id}/connection_card")
    assert resp.status_code == 200
    assert "connection_code" in resp.get_json()["data"]

    resp = client.get("/api/admin/user/9999/connection_card")
    assert resp.status_code == 404


def test_classrooms_and_connection_cards(client, sample_admin, sample_user, init_db):
    login_as_admin(client, sample_admin)

    classroom = Classroom(id="class_101", name="Class 101", language="Python")
    classroom.users.append(sample_user)
    db.session.add(classroom)
    db.session.commit()

    resp = client.get("/api/admin/classrooms")
    assert resp.status_code == 200
    classrooms = resp.get_json()["data"]["classrooms"]
    assert any(c["id"] == "class_101" for c in classrooms)

    resp = client.get(f"/api/admin/classrooms/{classroom.id}/connection_cards")
    assert resp.status_code == 200
    assert len(resp.get_json()["data"]["cards"]) == 1

    resp = client.get("/api/admin/classrooms/all/connection_cards")
    assert resp.status_code == 200

    resp = client.get("/api/admin/classrooms/nonexistent/connection_cards")
    assert resp.status_code == 404


def test_classroom_detail_management(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)

    c = Classroom(id="testclass", name="Test Classroom", language="Python")
    db.session.add(c)
    db.session.commit()

    student = User(
        username="testclassroomstudent", role="student", password_hash="dummy"
    )
    db.session.add(student)
    db.session.commit()

    resp = client.get(f"/api/admin/classrooms/{c.id}")
    assert resp.status_code == 200
    data = resp.get_json()["classroom"]
    assert data["name"] == "Test Classroom"
    assert len(data["students"]) == 0

    resp = client.put(
        f"/api/admin/classrooms/{c.id}",
        json={"name": "Updated Classroom Name", "language": "Scratch"},
    )
    assert resp.status_code == 200
    assert c.name == "Updated Classroom Name"
    assert c.language == "Scratch"

    resp = client.post(
        f"/api/admin/classrooms/{c.id}/enroll", json={"student_id": student.id}
    )
    assert resp.status_code == 200
    assert student in c.users

    resp = client.get(f"/api/admin/classrooms/{c.id}")
    assert resp.status_code == 200
    data = resp.get_json()["classroom"]
    assert len(data["students"]) == 1
    assert data["students"][0]["username"] == "testclassroomstudent"

    resp = client.post(
        f"/api/admin/classrooms/{c.id}/unenroll", json={"student_id": student.id}
    )
    assert resp.status_code == 200
    assert student not in c.users

    # Re-enroll student before delete to test deletion with students
    resp = client.post(
        f"/api/admin/classrooms/{c.id}/enroll", json={"student_id": student.id}
    )
    assert resp.status_code == 200

    resp = client.delete(f"/api/admin/classrooms/{c.id}")
    assert resp.status_code == 200
    assert db.session.get(Classroom, "testclass") is None

    # Ensure student still exists and is unlinked
    student_after_delete = db.session.get(User, student.id)
    assert student_after_delete is not None
    assert len(student_after_delete.classrooms) == 0


def test_pass_chapter_preview_and_pass_chapter(
    client, sample_admin, sample_user, init_db
):
    from application.models.achievements import Achievement
    from application.models.challenge import Challenge
    from application.models.user_certificate import UserCertificate

    login_as_admin(client, sample_admin)

    course_db_id = "560f1a9f22961295f9427742"
    c1 = Challenge(
        name="Challenge 1",
        slug="ch-1",
        domain="codecombat.com",
        course_id=course_db_id,
        value=5,
    )
    c2 = Challenge(
        name="Challenge 2",
        slug="ch-2",
        domain="codecombat.com",
        course_id=course_db_id,
        value=10,
    )
    db.session.add_all([c1, c2])

    ach = Achievement(
        name="CS1 Certificate", slug=course_db_id, type="certificate", reward=0
    )
    db.session.add(ach)
    db.session.commit()

    resp = client.post(
        f"/api/admin/user/{sample_user.id}/pass_chapter_preview",
        json={"course_id": "cs-1"},
    )
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["success"] is True
    assert data["preview"]["challenges_to_complete"] == 2
    assert data["preview"]["ducks_to_award"] == 15
    assert "CS1 Certificate" in data["preview"]["certificates_to_award"]

    resp = client.post(
        f"/api/admin/user/{sample_user.id}/pass_chapter", json={"course_id": "cs-1"}
    )
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["success"] is True
    assert "Successfully passed" in data["message"]

    assert sample_user.challenge_logs.count() == 2
    cert = UserCertificate.query.filter_by(
        user_id=sample_user.id, achievement_id=ach.id
    ).first()
    assert cert is not None
    # The override writes the PDF, so the certificate can be viewed and downloaded
    assert cert.stored_filename
    view = client.get(f"/api/achievements/view_certificate/{cert.id}")
    assert view.status_code == 200
    assert view.data.startswith(b"%PDF")

    # The override credits ducks through add_ducks: balances and the log agree.
    db.session.refresh(sample_user)
    assert sample_user.duck_balance == 15
    assert sample_user.earned_ducks == 15
    tx = DuckTransaction.query.filter_by(user_id=sample_user.id).one()
    assert tx.amount == 15
    assert tx.reason == "Admin Pass Chapter Override for cs-1"


def test_student_activity_and_get_users_roles(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    resp = client.get("/api/admin/student_activity?is_online=true")
    assert resp.status_code == 200

    resp2 = client.get("/api/admin/users?role=student")
    assert resp2.status_code == 200


def test_user_mgmt_error_branches(client, sample_admin, sample_user, init_db):
    login_as_admin(client, sample_admin)

    parent = User(username="parent_error", role="parent", password_hash="dummy")
    db.session.add(parent)
    db.session.commit()

    resp = client.post(f"/api/admin/parents/{parent.id}/link/99999")
    assert resp.status_code == 404  # Student not found

    resp = client.post(f"/api/admin/parents/{parent.id}/link/{sample_user.id}")
    assert resp.status_code == 200
    # Already linked
    resp = client.post(f"/api/admin/parents/{parent.id}/link/{sample_user.id}")
    assert resp.status_code == 200
    assert "Already linked" in resp.get_json()["message"]

    resp = client.post(f"/api/admin/parents/{parent.id}/unlink/99999")
    assert resp.status_code == 404

    resp = client.post(f"/api/admin/parents/{parent.id}/unlink/{sample_user.id}")
    assert resp.status_code == 200
    # Not linked
    resp = client.post(f"/api/admin/parents/{parent.id}/unlink/{sample_user.id}")
    assert resp.status_code == 200
    assert "Not linked" in resp.get_json()["message"]

    resp = client.get("/api/admin/students/99999/parents")
    assert resp.status_code == 404

    resp = client.get("/api/admin/user/99999")
    assert resp.status_code == 404

    resp = client.get("/api/admin/classrooms/notfoundclass")
    assert resp.status_code == 404

    resp = client.put("/api/admin/classrooms/notfoundclass", json={})
    assert resp.status_code == 404

    resp = client.delete("/api/admin/classrooms/notfoundclass")
    assert resp.status_code == 404

    c = Classroom(id="errclass", name="errclass", language="python")
    db.session.add(c)
    db.session.commit()

    resp = client.post("/api/admin/classrooms/notfoundclass/enroll", json={})
    assert resp.status_code == 404
    resp = client.post(f"/api/admin/classrooms/{c.id}/enroll", json={})
    assert resp.status_code == 400
    resp = client.post(
        f"/api/admin/classrooms/{c.id}/enroll", json={"student_id": 99999}
    )
    assert resp.status_code == 404

    resp = client.post("/api/admin/classrooms/notfoundclass/unenroll", json={})
    assert resp.status_code == 404
    resp = client.post(f"/api/admin/classrooms/{c.id}/unenroll", json={})
    assert resp.status_code == 400
    resp = client.post(
        f"/api/admin/classrooms/{c.id}/unenroll", json={"student_id": 99999}
    )
    assert resp.status_code == 404

    resp = client.post(
        f"/api/admin/user/{sample_user.id}/pass_chapter_preview", json={}
    )
    assert resp.status_code == 400
    resp = client.post(
        f"/api/admin/user/{sample_user.id}/pass_chapter_preview",
        json={"course_id": "nonexistent_course"},
    )
    assert resp.status_code == 404

    # Exception mocking for create/remove user
    from unittest.mock import patch

    with patch(
        "application.extensions.db.session.commit", side_effect=Exception("DB Error")
    ):
        resp = client.post(
            "/api/admin/create_user",
            data={"username": "erruser", "password": "abc", "ducks": 5},
        )
        assert resp.status_code == 500

        resp = client.post(
            "/api/admin/remove_user", data={"username": sample_user.username}
        )
        assert resp.status_code == 500


def test_update_user_details(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    # Update nickname, active_track, bio, role, and perk flags
    resp = client.put(
        f"/api/admin/user/{sample_user.id}",
        json={
            "nickname": "SuperStudent",
            "active_track": "gd",
            "bio": "Coding enthusiast",
            "has_chat_font": True,
            "has_animated_border": True,
        },
    )
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["user"]["nickname"] == "SuperStudent"
    assert data["user"]["active_track"] == "gd"
    assert data["user"]["bio"] == "Coding enthusiast"
    assert sample_user.nickname == "SuperStudent"
    assert sample_user.active_track == "gd"
    assert sample_user.has_chat_font is True
    assert sample_user.has_animated_border is True

    # Test username validation error
    resp_err = client.put(
        f"/api/admin/user/{sample_user.id}",
        json={
            "username": "a"  # invalid length
        },
    )
    assert resp_err.status_code == 400

    # Test not found
    resp_404 = client.put("/api/admin/user/999999", json={"nickname": "nobody"})
    assert resp_404.status_code == 404


def test_update_user_details_keeps_the_slug_when_the_nickname_is_saved_again(
    client, sample_admin, init_db
):
    login_as_admin(client, sample_admin)
    target = UserFactory(nickname="Alice")
    assert target.slug == "alice"

    for _ in range(2):
        resp = client.put(f"/api/admin/user/{target.id}", json={"nickname": "Alice"})
        assert resp.status_code == 200
        assert db.session.get(User, target.id).slug == "alice"


def test_generate_slug_ignores_the_users_own_slug_but_not_anothers(init_db):
    first = UserFactory(nickname="Sam")
    second = UserFactory(nickname="Sam")
    assert (first.slug, second.slug) == ("sam", "sam-1")
    assert first.generate_slug() == "sam"
    assert second.generate_slug() == "sam-1"


def test_update_user_details_rejects_taken_username(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)
    other = UserFactory()
    original = sample_user.username

    resp = client.put(
        f"/api/admin/user/{sample_user.id}", json={"username": other.username}
    )

    assert resp.status_code == 409
    assert db.session.get(User, sample_user.id).username == original


def test_update_user_details_errors_are_plain_strings(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    missing = client.put("/api/admin/user/999999", json={"nickname": "nobody"})
    assert missing.status_code == 404
    assert missing.get_json()["error"] == "User not found"

    invalid = client.put(f"/api/admin/user/{sample_user.id}", json={"username": "a"})
    assert invalid.status_code == 400
    assert isinstance(invalid.get_json()["error"], str)
    assert "3-30 chars" in invalid.get_json()["error"]


def test_reject_user_refuses_to_remove_an_admin(client, sample_admin):
    login_as_admin(client, sample_admin)
    other_admin = UserFactory(role="admin")

    resp = client.post(f"/api/admin/reject_user/{other_admin.id}")

    assert resp.status_code == 403
    assert resp.get_json()["error"] == "Cannot remove another admin"
    assert db.session.get(User, other_admin.id) is not None


def test_reject_user_refuses_to_remove_the_logged_in_admin(client, sample_admin):
    login_as_admin(client, sample_admin)
    admin_id = sample_admin.id

    resp = client.post(f"/api/admin/reject_user/{admin_id}")

    assert resp.status_code == 403
    assert db.session.get(User, admin_id) is not None
    assert User.query.filter_by(role="admin").count() == 1


def test_reject_user_logs_the_removal(client, sample_admin, sample_user, caplog):
    login_as_admin(client, sample_admin)
    user_id, username = sample_user.id, sample_user.username

    with caplog.at_level("INFO"):
        resp = client.post(f"/api/admin/reject_user/{user_id}")

    assert resp.status_code == 200
    assert (
        f"User removed via reject_user: user_id={user_id} username={username} "
        f"role=student by admin_id={sample_admin.id}"
    ) in caplog.text


def test_remove_user_logs_the_removal_and_a_refusal_logs_nothing(
    client, sample_admin, sample_user, caplog
):
    login_as_admin(client, sample_admin)
    user_id, username = sample_user.id, sample_user.username

    with caplog.at_level("INFO"):
        refused = client.post(
            "/api/admin/remove_user", data={"username": sample_admin.username}
        )
        assert refused.status_code == 403
        assert "User removed" not in caplog.text

        resp = client.post("/api/admin/remove_user", data={"username": username})

    assert resp.status_code == 200
    assert (
        f"User removed via remove_user: user_id={user_id} username={username} "
        f"role=student by admin_id={sample_admin.id}"
    ) in caplog.text


@pytest.mark.parametrize(
    "change", [{"role": "student"}, {"is_admin": False}, {"is_admin": "false"}]
)
def test_update_user_details_keeps_the_last_admin(client, sample_admin, change):
    login_as_admin(client, sample_admin)

    resp = client.put(
        f"/api/admin/user/{sample_admin.id}", json={"bio": "not saved", **change}
    )

    assert resp.status_code == 409
    assert resp.get_json()["error"] == "Cannot remove the role from the last admin"
    stored = db.session.get(User, sample_admin.id)
    assert stored.role == "admin"
    assert stored.bio != "not saved"  # the whole edit is refused


def test_update_user_details_edits_the_last_admin_without_demoting_it(
    client, sample_admin
):
    login_as_admin(client, sample_admin)

    resp = client.put(
        f"/api/admin/user/{sample_admin.id}", json={"bio": "saved", "is_admin": True}
    )

    assert resp.status_code == 200
    stored = db.session.get(User, sample_admin.id)
    assert (stored.role, stored.bio) == ("admin", "saved")


def test_update_user_details_demotes_an_admin_while_another_remains(
    client, sample_admin
):
    login_as_admin(client, sample_admin)
    other_admin = UserFactory(role="admin")

    resp = client.put(f"/api/admin/user/{other_admin.id}", json={"is_admin": False})

    assert resp.status_code == 200
    assert db.session.get(User, other_admin.id).role == "student"
    assert db.session.get(User, sample_admin.id).role == "admin"


def test_join_code_link_opens_the_join_page_on_the_frontend(client, sample_admin, monkeypatch):
    monkeypatch.setitem(client.application.config, "FRONTEND_URL", "https://spa.example.test/")
    classroom = ClassroomFactory(join_code="JOIN1")
    db.session.commit()
    login_as_admin(client, sample_admin)

    resp = client.get(f"/api/admin/classrooms/{classroom.id}/join-code")

    assert resp.status_code == 200
    # Not the API host the request arrived on (localhost:8000 under test)
    assert resp.get_json()["data"] == {
        "join_code": "JOIN1",
        "join_url": "https://spa.example.test/join-class?code=JOIN1",
    }


def test_regenerated_join_code_link_opens_the_join_page_on_the_frontend(
    client, sample_admin, monkeypatch
):
    monkeypatch.setitem(client.application.config, "FRONTEND_URL", "https://spa.example.test")
    classroom = ClassroomFactory(join_code="JOIN1")
    db.session.commit()
    login_as_admin(client, sample_admin)

    resp = client.post(f"/api/admin/classrooms/{classroom.id}/join-code/regenerate")

    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["join_code"] != "JOIN1"
    assert data["join_url"] == f"https://spa.example.test/join-class?code={data['join_code']}"


def test_reserved_classrooms_hidden_and_protected(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)
    for cid in ("global", "archive"):
        if not db.session.get(Classroom, cid):
            db.session.add(Classroom(id=cid, name=cid.title(), language="python"))
    db.session.commit()

    listed = client.get("/api/admin/classrooms").get_json()["data"]["classrooms"]
    assert not {"global", "archive"} & {c["id"] for c in listed}

    for cid in ("global", "archive"):
        assert client.delete(f"/api/admin/classrooms/{cid}").status_code == 403
        assert client.delete(f"/api/admin/crud/classroom/{cid}").status_code == 403
        assert client.put(f"/api/admin/classrooms/{cid}", json={"name": "x"}).status_code == 403
        assert db.session.get(Classroom, cid).name != "x"

    resp = client.post("/api/admin/crud/classroom", json={"id": "all", "name": "All", "language": "python"})
    assert resp.status_code == 400
    assert db.session.get(Classroom, "all") is None


def test_manual_certificate_refuses_a_path_for_a_course(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)
    url = f"/api/admin/user/{sample_user.id}/generate_certificate"

    with patch("application.utilities.cert_generator.generate_certificate") as generate:
        for course_id in ("/etc/passwd", "../secret", "nope", 5, None):
            assert client.post(url, json={"course_id": course_id}).status_code == 400
        generate.assert_not_called()

    resp = client.post(url, json={"course_id": "CS1"})
    assert resp.status_code == 200
    assert resp.mimetype == "application/pdf"


def test_admin_lists_cap_per_page(client, sample_admin):
    login_as_admin(client, sample_admin)

    users = client.get("/api/admin/users?per_page=1000000").get_json()
    assert users["per_page"] == 1000
    assert client.get("/api/admin/users?per_page=0").get_json()["per_page"] == 1
    tx = client.get("/api/admin/transactions?per_page=1000000").get_json()["data"]
    assert tx["per_page"] == 1000


def test_update_classroom_validates_name_and_language(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)
    db.session.add(Classroom(id="valclass", name="Old", language="python"))
    db.session.commit()

    for body in ({"name": None}, {"name": "  "}, {"language": ""}, {"name": "x" * 256}, {"name": 5}):
        assert client.put("/api/admin/classrooms/valclass", json=body).status_code == 400
    assert client.put("/api/admin/classrooms/valclass", data="not json", content_type="text/plain").status_code == 200

    resp = client.put("/api/admin/classrooms/valclass", json={"name": " New ", "language": "java"})
    assert resp.status_code == 200
    classroom = db.session.get(Classroom, "valclass")
    assert (classroom.name, classroom.language) == ("New", "java")


def test_reset_password_and_adjustments_accept_a_mixed_case_username(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)
    student = UserFactory(username="mixedcase", is_approved=True)
    db.session.commit()

    resp = client.post("/api/admin/reset_password", json={"username": " MixedCase ", "new_password": "longenough1"})
    assert resp.status_code == 200
    resp = client.post("/api/admin/adjust_ducks", data={"username": "MIXEDCASE", "amount": "3"})
    assert resp.status_code == 200
    resp = client.post("/api/admin/adjust_packets", data={"username": "MixedCase", "amount": "2"})
    assert resp.status_code == 200
    db.session.refresh(student)
    assert student.duck_balance == 3
    assert student.packets == 2


def test_update_user_details_takes_a_form_post(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)

    resp = client.post(f"/api/admin/user/{sample_user.id}", data={"nickname": "Formy"})

    assert resp.status_code == 200
    assert sample_user.nickname == "Formy"


def test_create_user_reports_the_ducks_it_granted(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)

    for role, granted in (("student", 5), ("observer", 0)):
        resp = client.post(
            "/api/admin/create_user",
            json={"username": f"new_{role}", "password": "longenough1", "role": role, "ducks": 5},
        )
        assert resp.status_code == 200
        assert f"created with {granted} ducks" in resp.get_json()["message"]
