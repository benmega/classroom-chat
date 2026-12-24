"""
File: test_submission_routes.py
Type: py
Summary: Unit tests for student file submission routes and the admin
mark-reviewed endpoint, including the teacher_note field.
"""

import re
from io import BytesIO

import pytest
from application.config import Config
from application.extensions import db
from application.models.submission import Submission
from application.routes import submission_routes
from tests.factories import ClassroomFactory, UserFactory


def test_submit_work_creates_submission(client, init_db):
    """A logged-in student can POST a file to /api/submissions and a row is created."""
    sample_user = UserFactory()
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    data = {
        "file": (BytesIO(b"hello world"), "homework.txt"),
        "note": "Here is my homework!",
    }

    response = client.post(
        "/api/submissions",
        data=data,
        content_type="multipart/form-data",
    )

    assert response.status_code == 201
    payload = response.get_json()
    assert payload["status"] == "success"
    submission_data = payload["data"]["submission"]
    assert submission_data["original_filename"] == "homework.txt"
    assert submission_data["note"] == "Here is my homework!"
    assert submission_data["status"] == "pending"
    assert submission_data["teacher_note"] is None

    stored = db.session.get(Submission, submission_data["id"])
    assert stored is not None
    assert stored.user_id == sample_user.id


@pytest.mark.parametrize("role", ["parent", "observer"])
def test_submit_work_refuses_parent_and_observer(client, init_db, role):
    user = UserFactory(role=role)
    with client.session_transaction() as sess:
        sess["user"] = user.id

    response = client.post(
        "/api/submissions",
        data={"file": (BytesIO(b"hello"), "homework.txt")},
        content_type="multipart/form-data",
    )

    assert response.status_code == 403
    assert Submission.query.count() == 0


def test_submit_work_requires_login(client, init_db):
    """Anonymous requests are rejected."""
    data = {"file": (BytesIO(b"hello"), "homework.txt")}
    response = client.post(
        "/api/submissions",
        data=data,
        content_type="multipart/form-data",
        headers={"Accept": "application/json"},
    )
    assert response.status_code == 401


def _create_submission(sample_user):
    submission = Submission(
        user_id=sample_user.id,
        classroom_id=None,
        original_filename="essay.pdf",
        stored_path="submissions/essay.pdf",
        file_size=1234,
        note="Please check my essay",
        status="pending",
    )
    db.session.add(submission)
    db.session.commit()
    return submission


def test_mark_reviewed_persists_teacher_note(client, init_db):
    """Marking a submission reviewed with a teacher_note persists and round-trips it."""
    sample_user = UserFactory()
    admin_user = UserFactory(role="admin", is_approved=True)
    submission = _create_submission(sample_user)

    with client.session_transaction() as sess:
        sess["user"] = admin_user.id

    response = client.post(
        f"/api/admin/submissions/{submission.id}/mark-reviewed",
        json={"teacher_note": "Great work, see you tomorrow!"},
    )

    assert response.status_code == 200
    payload = response.get_json()
    assert payload["status"] == "success"
    returned = payload["data"]["submission"]
    assert returned["status"] == "reviewed"
    assert returned["teacher_note"] == "Great work, see you tomorrow!"

    stored = db.session.get(Submission, submission.id)
    assert stored.status == "reviewed"
    assert stored.teacher_note == "Great work, see you tomorrow!"
    assert stored.to_dict()["teacher_note"] == "Great work, see you tomorrow!"


def test_mark_reviewed_without_teacher_note(client, init_db):
    """Marking reviewed with no body still works and leaves teacher_note unset."""
    sample_user = UserFactory()
    admin_user = UserFactory(role="admin", is_approved=True)
    submission = _create_submission(sample_user)

    with client.session_transaction() as sess:
        sess["user"] = admin_user.id

    response = client.post(
        f"/api/admin/submissions/{submission.id}/mark-reviewed"
    )

    assert response.status_code == 200
    payload = response.get_json()
    returned = payload["data"]["submission"]
    assert returned["status"] == "reviewed"
    assert returned["teacher_note"] is None


def test_mark_reviewed_requires_admin(client, init_db):
    """A non-admin logged-in user cannot mark a submission reviewed."""
    sample_user = UserFactory()
    regular_user = UserFactory(role="student", is_approved=True)
    submission = _create_submission(sample_user)

    with client.session_transaction() as sess:
        sess["user"] = regular_user.id

    response = client.post(
        f"/api/admin/submissions/{submission.id}/mark-reviewed",
        json={"teacher_note": "sneaky"},
    )

    assert response.status_code == 403


def _post_submission(client, request_id=None, content=b"hello world"):
    data = {"file": (BytesIO(content), "homework.txt"), "note": "mine"}
    if request_id is not None:
        data["client_request_id"] = request_id
    return client.post("/api/submissions", data=data, content_type="multipart/form-data")


def _stored_submission_files(app):
    import os

    directory = os.path.join(app.config["UPLOAD_FOLDER"], "submissions")
    return set(os.listdir(directory)) if os.path.isdir(directory) else set()


def test_resubmit_with_same_request_id_stores_one_file(app, client, init_db):
    """A double click on Send uploads the file once."""
    sample_user = UserFactory()
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id
    files_before = _stored_submission_files(app)

    first = _post_submission(client, "3f2b8a4e-0c1d-4e5f-9a6b-7c8d9e0f1a2b")
    second = _post_submission(client, "3f2b8a4e-0c1d-4e5f-9a6b-7c8d9e0f1a2b")

    assert first.status_code == 201
    assert second.status_code == 200
    assert second.get_json()["data"]["submission"]["id"] == first.get_json()["data"]["submission"]["id"]
    assert Submission.query.filter_by(user_id=sample_user.id).count() == 1
    assert len(_stored_submission_files(app) - files_before) == 1


def test_new_request_id_is_a_new_submission(client, init_db):
    sample_user = UserFactory()
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    assert _post_submission(client, "request-one").status_code == 201
    assert _post_submission(client, "request-two").status_code == 201
    assert _post_submission(client).status_code == 201

    assert Submission.query.filter_by(user_id=sample_user.id).count() == 3


def test_racing_resubmit_removes_its_file(app, client, init_db, monkeypatch):
    """Two uploads of one file racing past the lookup: one row, one file kept."""
    from application.routes import submission_routes

    sample_user = UserFactory()
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id
    assert _post_submission(client, "race-key-1").status_code == 201
    files_before = _stored_submission_files(app)

    # The second request does not see the first one until its commit fails
    real_lookup = submission_routes._earlier_submission
    calls = []

    def blind_first_lookup(user_id, client_request_id):
        calls.append(client_request_id)
        return None if len(calls) == 1 else real_lookup(user_id, client_request_id)

    monkeypatch.setattr(submission_routes, "_earlier_submission", blind_first_lookup)
    response = _post_submission(client, "race-key-1")

    assert response.status_code == 200
    assert Submission.query.filter_by(user_id=sample_user.id).count() == 1
    assert _stored_submission_files(app) == files_before


def _submit_as(client, user):
    with client.session_transaction() as sess:
        sess["user"] = user.id
    response = client.post(
        "/api/submissions",
        data={"file": (BytesIO(b"hello"), "homework.txt")},
        content_type="multipart/form-data",
    )
    assert response.status_code == 201
    return response.get_json()["data"]["submission"]


def test_submission_is_tagged_with_the_only_classroom(client, init_db):
    classroom = ClassroomFactory()
    student = UserFactory()
    student.classrooms.append(classroom)
    db.session.commit()

    assert _submit_as(client, student)["classroom_id"] == classroom.id


def test_submission_has_no_classroom_when_the_student_is_in_several(client, init_db):
    student = UserFactory()
    student.classrooms.extend([ClassroomFactory(), ClassroomFactory()])
    db.session.commit()

    assert _submit_as(client, student)["classroom_id"] is None


@pytest.mark.parametrize(
    "filename",
    [
        "setup.exe",
        "SETUP.EXE",
        "run.bat",
        "run.cmd",
        "run.sh",
        "setup.msi",
        "run.vbs",
        "run.ps1",
        "payload.scr",
        "payload.hta",
        "payload.lnk",
        "payload.js",
        "payload.jar",
        "payload.wsf",
        "payload.pif",
        "payload.reg",
        "payload.com",
        "payload.exe ",
        "payload.exe.",
        "payload.exe. .",
        "no_extension",
        "trailing_dot.",
        # The checks see the name without its folders and unseen characters
        "payload.exe\t",
        "payload.exe\u200b",
        "payload.exe\u3000",
        "payload.e\u200bxe",
        "folder.txt/payload",
        # The form parser reads two as one
        "folder.txt\\\\payload",
        # The extension becomes part of the stored path
        "payload.t-t",
        "payload." + "x" * 17,
    ],
)
def test_submit_work_rejects_blocked_and_extensionless_names(client, init_db, filename):
    sample_user = UserFactory()
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    response = client.post(
        "/api/submissions",
        data={"file": (BytesIO(b"payload"), filename)},
        content_type="multipart/form-data",
    )

    assert response.status_code == 400
    assert Submission.query.count() == 0


@pytest.mark.parametrize(
    "sent, shown",
    [
        ("\u4f5c\u4e1a.docx", "\u4f5c\u4e1a.docx"),
        ("\u6570\u5b66 1.PDF", "\u6570\u5b66 1.PDF"),
        ("../../etc/notes.txt", "notes.txt"),
        ("a\u202eb?.txt", "ab_.txt"),
        (".docx", "submission.docx"),
        ("essay.pdf\u3000", "essay.pdf"),
        ("main.c++", "main.c++"),
        ("Main.C#", "Main.C#"),
        ("C:\\\\Users\\\\kid\\\\essay.PDF", "essay.PDF"),
        ("x" * 300 + ".txt", "x" * 251 + ".txt"),
    ],
)
def test_submission_keeps_the_name_the_student_gave_the_file(client, init_db, sent, shown):
    student = UserFactory()
    with client.session_transaction() as sess:
        sess["user"] = student.id

    response = client.post(
        "/api/submissions",
        data={"file": (BytesIO(b"hello"), sent)},
        content_type="multipart/form-data",
    )

    assert response.status_code == 201
    assert response.get_json()["data"]["submission"]["original_filename"] == shown
    extension = re.escape(shown.rpartition(".")[2].lower())
    assert re.fullmatch(rf"submissions/[0-9a-f]{{32}}\.{extension}", Submission.query.one().stored_path)


def test_submit_work_refuses_an_empty_file(client, init_db):
    sample_user = UserFactory()
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    response = client.post(
        "/api/submissions",
        data={"file": (BytesIO(b""), "homework.txt")},
        content_type="multipart/form-data",
    )

    assert response.status_code == 400
    assert response.get_json()["error"] == "File is empty"
    assert Submission.query.count() == 0


def test_a_write_that_fails_part_way_leaves_no_file(client, init_db, monkeypatch, tmp_path):
    monkeypatch.setattr(Config, "UPLOAD_FOLDER", str(tmp_path))
    sample_user = UserFactory()
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    def disk_full(_seconds):
        # Runs after the first chunk is written
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(submission_routes.time, "sleep", disk_full)

    response = client.post(
        "/api/submissions",
        data={"file": (BytesIO(b"x" * 200_000), "homework.txt")},
        content_type="multipart/form-data",
    )

    assert response.status_code == 500
    assert list((tmp_path / "submissions").iterdir()) == []
    assert Submission.query.count() == 0
