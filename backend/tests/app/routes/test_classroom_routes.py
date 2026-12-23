from application.extensions import db
from application.models.classroom import Classroom
from application.models.user import User
from tests.factories import ClassroomFactory, UserFactory


def test_join_classroom_unauthenticated(client):
    res = client.post("/api/classroom/join", json={"code": "AB3C9"})
    assert res.status_code == 401


def test_join_classroom_parent_forbidden(client, app):
    with app.app_context():
        parent = UserFactory(role="parent")
        p_id = parent.id

    with client.session_transaction() as sess:
        sess["user"] = p_id

    res = client.post("/api/classroom/join", json={"code": "AB3C9"})
    assert res.status_code == 403
    data = res.get_json()
    assert "cannot join classrooms" in data.get("error", "")


def test_join_classroom_observer_forbidden(client, app):
    with app.app_context():
        observer = UserFactory(role="observer")
        o_id = observer.id

    with client.session_transaction() as sess:
        sess["user"] = o_id

    res = client.post("/api/classroom/join", json={"code": "AB3C9"})
    assert res.status_code == 403


def test_join_classroom_missing_code(client, app):
    with app.app_context():
        student = UserFactory(role="student")
        s_id = student.id

    with client.session_transaction() as sess:
        sess["user"] = s_id

    res = client.post("/api/classroom/join", json={"code": ""})
    assert res.status_code == 400
    data = res.get_json()
    assert "Join code is required" in data.get("error", "")


def test_join_classroom_invalid_code(client, app):
    with app.app_context():
        student = UserFactory(role="student")
        s_id = student.id

    with client.session_transaction() as sess:
        sess["user"] = s_id

    res = client.post("/api/classroom/join", json={"code": "INVAL"})
    assert res.status_code == 404
    data = res.get_json()
    assert "Invalid classroom code" in data.get("error", "")


def test_join_classroom_reserved_code(client, app):
    with app.app_context():
        student = UserFactory(role="student")

        glob_room = Classroom.query.get("global")
        if not glob_room:
            glob_room = ClassroomFactory(id="global", name="Global Room", language="Python", join_code="GLOB1")
        else:
            glob_room.join_code = "GLOB1"
            db.session.commit()

        s_id = student.id

    with client.session_transaction() as sess:
        sess["user"] = s_id

    res = client.post("/api/classroom/join", json={"code": "GLOB1"})
    assert res.status_code == 400
    data = res.get_json()
    assert "Cannot join reserved classrooms" in data.get("error", "")


def test_join_classroom_success_and_already_enrolled(client, app):
    with app.app_context():
        student = UserFactory(role="student")
        ClassroomFactory(name="CS 101", join_code="JOIN1")
        s_id = student.id

    with client.session_transaction() as sess:
        sess["user"] = s_id

    res = client.post("/api/classroom/join", json={"code": "JOIN1"})
    assert res.status_code == 200
    data = res.get_json()
    assert data["data"]["classroom"]["name"] == "CS 101"

    res2 = client.post("/api/classroom/join", json={"code": "JOIN1"})
    assert res2.status_code == 200
    data2 = res2.get_json()["data"]
    assert data2["already_enrolled"] is True
    assert data2["classroom"]["name"] == "CS 101"

    with app.app_context():
        from application.models.classroom_join_attempt import ClassroomJoinAttempt

        assert ClassroomJoinAttempt.query.filter_by(student_id=s_id, success=False).count() == 0
        assert ClassroomJoinAttempt.query.filter_by(student_id=s_id, success=True).count() == 1


def test_join_classroom_race_integrity_error_is_success(client, app, monkeypatch):
    from sqlalchemy.exc import IntegrityError

    with app.app_context():
        student = UserFactory(role="student")
        ClassroomFactory(name="CS 202", join_code="RACE1")
        s_id = student.id

    with client.session_transaction() as sess:
        sess["user"] = s_id

    real_commit = db.session.commit
    calls = {"n": 0}

    def flaky_commit():
        calls["n"] += 1
        if calls["n"] == 1:
            raise IntegrityError("INSERT", {}, Exception("duplicate"))
        return real_commit()

    monkeypatch.setattr(db.session, "commit", flaky_commit)
    res = client.post("/api/classroom/join", json={"code": "RACE1"})
    assert res.status_code == 200
    assert res.get_json()["data"]["already_enrolled"] is True


def test_my_classrooms_endpoint(client, app):
    with app.app_context():
        student = UserFactory(role="student")
        c1 = ClassroomFactory(name="Math Class")
        glob_room = Classroom.query.get("global")

        student.classrooms.append(c1)
        if glob_room:
            student.classrooms.append(glob_room)

        db.session.commit()
        s_id = student.id

    with client.session_transaction() as sess:
        sess["user"] = s_id

    res = client.get("/api/classroom/mine")
    assert res.status_code == 200
    data = res.get_json()
    rooms = data["data"]["classrooms"]
    assert len(rooms) == 1
    assert rooms[0]["name"] == "Math Class"


def test_join_classroom_overlong_code_is_not_logged(client, app):
    from application.models.classroom_join_attempt import ClassroomJoinAttempt

    with app.app_context():
        student = UserFactory(role="student")
        s_id = student.id

    with client.session_transaction() as sess:
        sess["user"] = s_id

    res = client.post("/api/classroom/join", json={"code": "A" * 5000})

    assert res.status_code == 404
    with app.app_context():
        assert ClassroomJoinAttempt.query.count() == 0
