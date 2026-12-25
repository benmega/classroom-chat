"""
JSON bodies and values of the wrong shape are a 400, not an AttributeError 500.
"""

from unittest.mock import patch

import pytest
from application.extensions import db
from application.models.classroom import Classroom
from application.models.submission import Submission
from application.models.user_certificate import UserCertificate
from tests.factories import AchievementFactory, UserFactory

BODIES = [["x"], "x", 5]


def _sign_in(client, user):
    with client.session_transaction() as sess:
        sess["user"] = user.id


def _rows():
    """A classroom, a pending submission and a pending certificate to aim requests at."""
    student = UserFactory()
    achievement = AchievementFactory()
    classroom = Classroom(id="shape_room", name="Shape Room", language="python", join_code="SHAPE1")
    db.session.add(classroom)
    db.session.flush()
    submission = Submission(
        user_id=student.id, original_filename="a.txt", stored_path="submissions/a.txt", file_size=1
    )
    certificate = UserCertificate(
        user_id=student.id, achievement_id=achievement.id, url="http://test"
    )
    db.session.add_all([submission, certificate])
    db.session.commit()
    return classroom, submission, certificate


@pytest.mark.parametrize("body", BODIES)
def test_admin_routes_refuse_a_body_that_is_not_an_object(client, init_db, sample_admin, body):
    classroom, submission, certificate = _rows()
    _sign_in(client, sample_admin)

    for url in (
        "/api/achievements/add",
        f"/api/achievements/admin/certificates/reject/{certificate.id}",
        "/api/achievements/admin/certificate_templates/cs-1/test_generate",
        f"/api/admin/classrooms/{classroom.id}/sandbox/toggle",
        f"/api/admin/submissions/{submission.id}/mark-reviewed",
        "/api/course-requests/1/approve",
    ):
        assert client.post(url, json=body).status_code == 400, url

    db.session.expire_all()
    assert (certificate.status, submission.status) == ("pending", "pending")
    assert not classroom.sandbox_active


@pytest.mark.parametrize("body", BODIES)
def test_student_and_parent_routes_refuse_a_body_that_is_not_an_object(client, init_db, body):
    _sign_in(client, UserFactory())
    for url in ("/api/classroom/join", "/api/course-requests/submit"):
        assert client.post(url, json=body).status_code == 400, url

    _sign_in(client, UserFactory(role="parent"))
    for url in ("/api/parents/connect/code", "/api/parents/contact-teacher"):
        assert client.post(url, json=body).status_code == 400, url


@pytest.mark.parametrize(
    ("path", "fields"),
    [
        ("/api/achievements/add", {"name": ["a"], "slug": "a"}),
        ("reject", {"review_note": {"a": 1}}),
        ("mark-reviewed", {"teacher_note": 5}),
    ],
)
def test_admin_routes_refuse_a_value_that_is_not_text(client, init_db, sample_admin, path, fields):
    _classroom, submission, certificate = _rows()
    _sign_in(client, sample_admin)
    url = {
        "reject": f"/api/achievements/admin/certificates/reject/{certificate.id}",
        "mark-reviewed": f"/api/admin/submissions/{submission.id}/mark-reviewed",
    }.get(path, path)

    assert client.post(url, json=fields).status_code == 400


@pytest.mark.parametrize(
    "route",
    ["register", "verify", "resend", "login", "forgot-password", "confirm-forgot-password"],
)
@pytest.mark.parametrize("body", ["null", '["x"]', '"x"', "5", "{not json", ""])
def test_cognito_routes_answer_a_body_that_is_not_an_object_with_their_own_400(
    client, init_db, route, body
):
    with patch("application.routes.cognito_routes.boto3.client") as cognito:
        response = client.post(
            f"/api/auth/cognito/{route}", data=body, content_type="application/json"
        )

    assert response.status_code == 400
    assert response.get_json()["error"].startswith("Missing")
    assert not cognito.return_value.method_calls


def test_join_code_that_is_not_text_is_a_400(client, init_db):
    _sign_in(client, UserFactory())

    assert client.post("/api/classroom/join", json={"code": 482913}).status_code == 400
