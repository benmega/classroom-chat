"""
Request body limits: a low global MAX_CONTENT_LENGTH, raised only for the
project video upload endpoints.

Upload endpoints and the body size each one legitimately needs:
  - user.new_project / user.edit_project   project video, up to 500 MB (raised limit),
                                           and the project's files (3D models, source
                                           files, assets), up to 150 MB per project
  - submission.submit_work                 20 MB file (Config.SUBMISSION_MAX_BYTES)
  - user profile picture / project image / wallpaper, project template image:
                                           5-10 MB images
  - notes upload / kiosk upload, achievement badge / certificate / template PDFs,
    sandbox level-games CSV                small files
Everything except the video endpoints fits under the global limit.
"""

from io import BytesIO
from unittest.mock import patch

import pytest
from application import create_app
from application.config import Config, TestingConfig
from application.extensions import db, scheduler, socketio
from application.models.project import Project

OVER_GLOBAL_LIMIT = Config.MAX_CONTENT_LENGTH + 1
VIDEO_START = "application.routes.user_routes.start_video_upload_thread"


def _big_video_form(extra=None):
    data = {"project_video": (BytesIO(b"\0" * OVER_GLOBAL_LIMIT), "big.mp4")}
    data.update(extra or {})
    return data


def _oversized_login_body():
    return {"data": b"x" * OVER_GLOBAL_LIMIT, "content_type": "application/json"}


# ---- Configuration -----------------------------------------------------------


def test_large_upload_endpoints_are_real_endpoints(test_app):
    endpoints = {rule.endpoint for rule in test_app.url_map.iter_rules()}

    assert set(test_app.config["LARGE_UPLOAD_ENDPOINTS"]) <= endpoints
    assert test_app.config["MAX_CONTENT_LENGTH"] == Config.MAX_CONTENT_LENGTH


def test_ordinary_upload_caps_fit_under_the_global_limit():
    for needed in (
        Config.SUBMISSION_MAX_BYTES + 4096,  # multipart overhead
        10 * 1024 * 1024 + 4096,  # largest image upload
    ):
        assert needed < Config.MAX_CONTENT_LENGTH


def test_a_projects_files_fit_in_one_project_form_request():
    """Project files come with the project form, on the endpoints with the raised limit."""
    per_part_overhead = 4096
    whole_set = Config.PROJECT_FILES_MAX_TOTAL_BYTES + Config.PROJECT_FILES_MAX_COUNT * per_part_overhead

    assert whole_set < Config.LARGE_UPLOAD_MAX_CONTENT_LENGTH
    for cap in (Config.PROJECT_MODEL_MAX_BYTES, Config.PROJECT_SOURCE_MAX_BYTES, Config.PROJECT_ASSET_MAX_BYTES):
        assert cap <= Config.PROJECT_FILES_MAX_TOTAL_BYTES


def test_limit_is_raised_before_the_csrf_check(test_app):
    """Flask-WTF parses the form (and the body) in its own before_request hook."""
    names = [f.__name__ for f in test_app.before_request_funcs[None]]

    assert "allow_large_uploads" in names
    assert "csrf_protect" in names
    assert names.index("allow_large_uploads") < names.index("csrf_protect")


# ---- Behaviour (CSRF off, as in the normal test app) --------------------------


def test_oversized_body_is_rejected_on_an_ordinary_route(client):
    response = client.post("/user/login", **_oversized_login_body())

    assert response.status_code == 413
    assert response.get_json() == {"error": "Request body too large"}


def test_oversized_multipart_is_rejected_on_an_ordinary_upload_route(logged_in_client):
    response = logged_in_client.post(
        "/notes/upload",
        data={"note": (BytesIO(b"\0" * OVER_GLOBAL_LIMIT), "big.png")},
    )

    assert response.status_code == 413
    assert response.get_json() == {"error": "Request body too large"}


def test_new_project_accepts_a_video_above_the_global_limit(logged_in_client):
    with patch(VIDEO_START, return_value=True) as start_video:
        response = logged_in_client.post(
            "/user/project/new", data=_big_video_form({"name": "Big Video"})
        )

    assert response.status_code == 200
    assert response.get_json()["data"]["video_processing"] is True
    start_video.assert_called_once()


def test_edit_project_accepts_a_video_above_the_global_limit(logged_in_client, sample_user):
    project = Project(name="Edit Me", user_id=sample_user.id)
    db.session.add(project)
    db.session.commit()

    with patch(VIDEO_START, return_value=True) as start_video:
        response = logged_in_client.post(
            f"/user/project/edit/{project.id}",
            data=_big_video_form({"name": "Edit Me"}),
        )

    assert response.status_code == 200
    assert response.get_json()["data"]["video_processing"] is True
    start_video.assert_called_once()


def test_video_endpoints_still_have_an_upper_limit(logged_in_client, test_app, monkeypatch):
    monkeypatch.setitem(
        test_app.config, "LARGE_UPLOAD_MAX_CONTENT_LENGTH", OVER_GLOBAL_LIMIT + 1024
    )
    form = {"name": "Too Big", "project_video": (BytesIO(b"\0" * (OVER_GLOBAL_LIMIT + 2048)), "big.mp4")}

    with patch(VIDEO_START, return_value=True) as start_video:
        response = logged_in_client.post("/user/project/new", data=form)

    assert response.status_code == 413
    start_video.assert_not_called()


def test_limit_applies_per_request(logged_in_client):
    """Raising the limit for one request must not leak into the next one."""
    with patch(VIDEO_START, return_value=True):
        assert logged_in_client.post("/user/project/new", data=_big_video_form({"name": "A"})).status_code == 200

    response = logged_in_client.post(
        "/notes/upload", data={"note": (BytesIO(b"\0" * OVER_GLOBAL_LIMIT), "b.png")}
    )
    assert response.status_code == 413
    assert response.get_json() == {"error": "Request body too large"}


def test_a_maximum_size_submission_is_still_accepted(logged_in_client, monkeypatch, tmp_path):
    monkeypatch.setattr(Config, "UPLOAD_FOLDER", str(tmp_path))
    payload = BytesIO(b"\0" * Config.SUBMISSION_MAX_BYTES)

    response = logged_in_client.post("/api/submissions", data={"file": (payload, "essay.txt")})

    assert response.status_code == 201


def test_submissions_accepts_a_video_above_the_global_limit(logged_in_client, monkeypatch, tmp_path):
    monkeypatch.setattr(Config, "UPLOAD_FOLDER", str(tmp_path))
    payload = BytesIO(b"\0" * OVER_GLOBAL_LIMIT)

    response = logged_in_client.post("/api/submissions", data={"file": (payload, "demo.mp4")})

    assert response.status_code == 201


@pytest.mark.parametrize(
    "files",
    [
        {"file": "essay.pdf"},
        {"file": "no_extension"},
        {"file": "demo.mp4", "extra": "notes.pdf"},
    ],
)
def test_an_oversized_non_video_submission_stops_at_the_small_cap(logged_in_client, monkeypatch, files):
    """Only videos may use the large limit: the rest is refused while it is being read."""
    monkeypatch.setattr(Config, "SUBMISSION_MAX_BYTES", 1024)
    data = {field: (BytesIO(b"\0" * 4096), name) for field, name in files.items()}

    with patch("application.routes.submission_routes.os.makedirs") as makedirs:
        response = logged_in_client.post("/api/submissions", data=data)

    assert response.status_code == 413
    assert response.get_json()["error"] == "File too large"
    makedirs.assert_not_called()


def test_non_video_parts_of_a_submission_share_one_budget(logged_in_client, monkeypatch):
    monkeypatch.setattr(Config, "SUBMISSION_MAX_BYTES", 1024)
    data = {name: (BytesIO(b"\0" * 600), f"{name}.txt") for name in ("file", "other")}

    response = logged_in_client.post("/api/submissions", data=data)

    assert response.status_code == 413


def test_the_submission_cap_leaves_project_files_alone(logged_in_client, monkeypatch):
    monkeypatch.setattr(Config, "SUBMISSION_MAX_BYTES", 1024)

    with patch(VIDEO_START, return_value=True):
        response = logged_in_client.post("/user/project/new", data=_big_video_form({"name": "Big"}))

    assert response.status_code == 200


# ---- Behaviour with CSRF protection on (as in production) ---------------------


@pytest.fixture(scope="module")
def csrf_client():
    class CsrfConfig(TestingConfig):
        WTF_CSRF_ENABLED = True

    from application import tasks

    previous_app = tasks._app_instance
    with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
        app = create_app(CsrfConfig)
    tasks.set_app_instance(previous_app)
    return app.test_client()


def test_csrf_check_rejects_oversized_bodies_on_ordinary_routes(csrf_client):
    response = csrf_client.post(
        "/user/api/profile-picture",
        data={"profile_picture": (BytesIO(b"\0" * OVER_GLOBAL_LIMIT), "big.png")},
    )

    assert response.status_code == 413


def test_csrf_check_does_not_trip_the_global_limit_on_video_endpoints(csrf_client):
    """The CSRF hook reads request.form first; the raised limit must already be in force."""
    with csrf_client.session_transaction() as sess:
        sess["user"] = 1
    for url in ("/user/project/new", "/user/project/edit/1", "/api/submissions"):
        response = csrf_client.post(url, data=_big_video_form({"name": "x"}))

        # Rejected for the missing CSRF token (400), not for the body size (413).
        assert response.status_code == 400, url


def test_csrf_check_answers_an_oversized_submission_with_413(csrf_client, monkeypatch):
    """In production the CSRF hook is what parses the form, outside the view."""
    monkeypatch.setattr(Config, "SUBMISSION_MAX_BYTES", 1024)
    with csrf_client.session_transaction() as sess:
        sess["user"] = 1

    response = csrf_client.post("/api/submissions", data={"file": (BytesIO(b"\0" * 4096), "a.pdf")})

    assert response.status_code == 413
    assert response.get_json() == {"error": "File too large"}


def test_anonymous_caller_keeps_the_global_limit_on_the_video_endpoints(csrf_client):
    """Without a session the body is refused at 25 MB, before the CSRF check parses it."""
    with csrf_client.session_transaction() as sess:
        sess.clear()
    for url in ("/user/project/new", "/user/project/edit/1", "/api/submissions"):
        response = csrf_client.post(url, data=_big_video_form({"name": "x"}))

        assert response.status_code == 413, url
