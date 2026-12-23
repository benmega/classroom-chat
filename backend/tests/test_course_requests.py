import pytest
from application.models.classroom import Classroom
from application.models.course import Course
from application.models.course_instance import CourseInstance
from application.models.course_instance_request import CourseInstanceRequest


def _add_classroom_and_course(database):
    database.session.add_all(
        [
            Classroom(id="class_1", name="Class 1", language="python", join_code="CLASS1"),
            Course(id="course_1", name="Course 1", domain="codecombat.com"),
        ]
    )
    database.session.commit()


def test_submit_request_unauthenticated(client):
    response = client.post(
        "/api/course-requests/submit",
        json={"course_instance_id": "test_instance_1", "url": "http://test.url"},
    )
    assert response.status_code == 401


def test_submit_request_authenticated(logged_in_client, sample_user):
    response = logged_in_client.post(
        "/api/course-requests/submit",
        json={
            "course_instance_id": "test_instance_1",
            "requested_course_id": "course_1",
            "url": "http://test.url/level1",
        },
    )
    assert response.status_code == 201
    data = response.json
    assert data["success"] is True

    # Check database
    req = CourseInstanceRequest.query.filter_by(
        course_instance_id="test_instance_1"
    ).first()
    assert req is not None
    assert req.student_id == sample_user.id
    assert req.status == "pending"
    assert req.url == "http://test.url/level1"

    # Submitting again should return 200 indicating it's already submitted
    response2 = logged_in_client.post(
        "/api/course-requests/submit",
        json={"course_instance_id": "test_instance_1", "url": "http://test.url/level2"},
    )
    assert response2.status_code == 200
    assert "already been submitted" in response2.json["message"]


def test_submit_request_refuses_observer(client, init_db):
    from tests.factories import UserFactory

    observer = UserFactory(role="observer")
    with client.session_transaction() as sess:
        sess["user"] = observer.id

    response = client.post(
        "/api/course-requests/submit",
        json={"course_instance_id": "test_instance_1", "url": "http://test.url"},
    )
    assert response.status_code == 403
    assert CourseInstanceRequest.query.count() == 0


def test_get_pending_requests_non_admin(logged_in_client):
    response = logged_in_client.get("/api/course-requests/pending")
    assert response.status_code == 403


def test_get_pending_requests_admin(logged_in_admin, init_db, sample_user):
    # Create a pending request
    req = CourseInstanceRequest(
        student_id=sample_user.id,
        course_instance_id="test_instance_2",
        url="http://test.url",
        status="pending",
    )
    init_db.session.add(req)
    init_db.session.commit()

    response = logged_in_admin.get("/api/course-requests/pending")
    assert response.status_code == 200
    data = response.json
    assert data["success"] is True
    assert len(data["requests"]) >= 1

    # Find the one we just made
    found = next(
        (r for r in data["requests"] if r["course_instance_id"] == "test_instance_2"),
        None,
    )
    assert found is not None
    assert found["student_username"] == sample_user.username


def test_approve_request(logged_in_admin, init_db, sample_user):
    _add_classroom_and_course(init_db)
    req = CourseInstanceRequest(
        student_id=sample_user.id,
        course_instance_id="test_instance_approve",
        url="http://test.url",
        status="pending",
    )
    init_db.session.add(req)
    init_db.session.commit()

    response = logged_in_admin.post(
        f"/api/course-requests/{req.id}/approve",
        json={"classroom_id": "class_1", "course_id": "course_1"},
    )
    assert response.status_code == 200
    assert response.json["success"] is True

    # Verify db status
    init_db.session.refresh(req)
    assert req.status == "approved"

    # Verify course instance was created
    instance = CourseInstance.query.get("test_instance_approve")
    assert instance is not None
    assert instance.classroom_id == "class_1"
    assert instance.course_id == "course_1"


def test_reject_request(logged_in_admin, init_db, sample_user):
    req = CourseInstanceRequest(
        student_id=sample_user.id,
        course_instance_id="test_instance_reject",
        url="http://test.url",
        status="pending",
    )
    init_db.session.add(req)
    init_db.session.commit()

    response = logged_in_admin.post(f"/api/course-requests/{req.id}/reject")
    assert response.status_code == 200
    assert response.json["success"] is True

    # Verify db status
    init_db.session.refresh(req)
    assert req.status == "rejected"


def test_submit_request_stale_session_user(client, init_db):
    # The session names a user that no longer exists: answered as unauthorized, not a 404/500
    with client.session_transaction() as sess:
        sess["user"] = 999999

    response = client.post(
        "/api/course-requests/submit",
        json={"course_instance_id": "test_instance_stale", "url": "http://test.url"},
    )

    assert response.status_code == 401
    assert response.json["message"] == "Unknown user"
    assert CourseInstanceRequest.query.count() == 0


def test_admin_actions_stale_session_user(client, init_db):
    with client.session_transaction() as sess:
        sess["user"] = 999999

    assert client.get("/api/course-requests/pending").status_code == 403
    assert client.post("/api/course-requests/1/approve", json={}).status_code == 403
    assert client.post("/api/course-requests/1/reject").status_code == 403


def test_get_pending_requests_skips_missing_student(logged_in_admin, init_db):
    # A request whose student row is gone must not take the whole list down
    orphan = CourseInstanceRequest(
        student_id=999999,
        course_instance_id="test_instance_orphan",
        url="http://test.url",
        status="pending",
    )
    init_db.session.add(orphan)
    init_db.session.commit()

    response = logged_in_admin.get("/api/course-requests/pending")

    assert response.status_code == 200
    (entry,) = response.json["requests"]
    assert entry["course_instance_id"] == "test_instance_orphan"
    assert "student_username" not in entry


def test_submit_request_after_rejection_creates_a_new_pending_request(
    logged_in_client, init_db, sample_user
):
    init_db.session.add(
        CourseInstanceRequest(
            student_id=sample_user.id,
            course_instance_id="test_instance_again",
            url="http://test.url/wrong",
            status="rejected",
        )
    )
    init_db.session.commit()

    response = logged_in_client.post(
        "/api/course-requests/submit",
        json={"course_instance_id": "test_instance_again", "url": "http://test.url/right"},
    )

    assert response.status_code == 201
    statuses = [
        r.status
        for r in CourseInstanceRequest.query.filter_by(course_instance_id="test_instance_again")
    ]
    assert sorted(statuses) == ["pending", "rejected"]


def test_approve_request_rejects_a_different_classroom_for_an_existing_instance(
    logged_in_admin, init_db, sample_user
):
    init_db.session.add(CourseInstance(id="existing_instance", classroom_id="class_1", course_id="course_1"))
    req = CourseInstanceRequest(
        student_id=sample_user.id, course_instance_id="existing_instance", url="http://test.url", status="pending"
    )
    init_db.session.add(req)
    init_db.session.commit()

    response = logged_in_admin.post(
        f"/api/course-requests/{req.id}/approve",
        json={"classroom_id": "class_2", "course_id": "course_1"},
    )
    assert response.status_code == 409
    init_db.session.refresh(req)
    assert req.status == "pending"

    response = logged_in_admin.post(
        f"/api/course-requests/{req.id}/approve",
        json={"classroom_id": "class_1", "course_id": "course_1"},
    )
    assert response.status_code == 200
    init_db.session.refresh(req)
    assert req.status == "approved"


@pytest.mark.parametrize(
    ("body", "status"),
    [
        ({"classroom_id": "gone", "course_id": "course_1"}, 404),
        ({"classroom_id": "class_1", "course_id": "gone"}, 404),
        ({"classroom_id": ["class_1"], "course_id": "course_1"}, 400),
    ],
)
def test_approve_request_needs_a_real_classroom_and_course(
    logged_in_admin, init_db, sample_user, body, status
):
    _add_classroom_and_course(init_db)
    req = CourseInstanceRequest(
        student_id=sample_user.id, course_instance_id="stale_instance", url="http://test.url", status="pending"
    )
    init_db.session.add(req)
    init_db.session.commit()

    response = logged_in_admin.post(f"/api/course-requests/{req.id}/approve", json=body)

    assert response.status_code == status
    init_db.session.refresh(req)
    assert req.status == "pending"
    assert init_db.session.get(CourseInstance, "stale_instance") is None
