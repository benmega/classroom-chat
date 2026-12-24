from unittest.mock import patch

import pytest
from application.extensions import db
from application.models.project import Project


@pytest.fixture
def mock_webhook_secret():
    with patch.dict("os.environ", {"WEBHOOK_SECRET": "secret123"}):
        yield "secret123"


def test_webhook_unauthorized(client):
    resp = client.post(
        "/api/webhooks/youtube", json={"project_id": 1, "video_id": "123"}
    )
    assert resp.status_code == 401
    assert resp.json["error"] == "Unauthorized"


@pytest.mark.parametrize(
    "path, payload",
    [
        ("youtube", {"video_id": "attacker"}),
        ("transcribe", {"transcript": "attacker"}),
    ],
)
@pytest.mark.parametrize("key", ["wrong", "secret12", "secret1234", "SECRET123"])
def test_webhook_wrong_key_is_refused_and_changes_nothing(
    client, mock_webhook_secret, sample_user, path, payload, key
):
    p = Project(name="Test Proj", user_id=sample_user.id)
    db.session.add(p)
    db.session.commit()

    resp = client.post(
        f"/api/webhooks/{path}",
        json={"project_id": p.id, **payload},
        headers={"X-API-KEY": key},
    )

    assert resp.status_code == 401
    assert resp.json["error"] == "Unauthorized"
    db.session.refresh(p)
    assert p.video_url is None
    assert p.video_transcript is None


def test_webhook_refusal_is_logged(client, caplog):
    with patch.dict("os.environ", {}, clear=False), caplog.at_level("WARNING"):
        import os

        os.environ.pop("WEBHOOK_SECRET", None)
        client.post("/api/webhooks/youtube", json={"project_id": 1, "video_id": "123"})
    assert "WEBHOOK_SECRET is not set" in caplog.text

    caplog.clear()
    with patch.dict("os.environ", {"WEBHOOK_SECRET": "secret123"}), caplog.at_level("WARNING"):
        client.post(
            "/api/webhooks/youtube",
            json={"project_id": 1, "video_id": "123"},
            headers={"X-API-KEY": "wrong"},
        )
    assert "bad X-API-KEY" in caplog.text
    assert "wrong" not in caplog.text


def test_webhook_youtube_missing_fields(client, mock_webhook_secret):
    resp = client.post(
        "/api/webhooks/youtube",
        json={"project_id": 1},
        headers={"X-API-KEY": mock_webhook_secret},
    )
    assert resp.status_code == 400


def test_webhook_youtube_project_not_found(client, mock_webhook_secret, init_db):
    resp = client.post(
        "/api/webhooks/youtube",
        json={"project_id": 9999, "video_id": "123"},
        headers={"X-API-KEY": mock_webhook_secret},
    )
    assert resp.status_code == 404


def test_webhook_youtube_success(client, mock_webhook_secret, sample_user):
    p = Project(name="Test Proj", user_id=sample_user.id)
    db.session.add(p)
    db.session.commit()

    resp = client.post(
        "/api/webhooks/youtube",
        json={"project_id": p.id, "video_id": "xyz123"},
        headers={"X-API-KEY": mock_webhook_secret},
    )
    assert resp.status_code == 200
    assert resp.json["success"] is True

    db.session.refresh(p)
    assert p.video_url == "https://youtu.be/xyz123"
    assert "xyz123" in p.image_url


def test_webhook_transcribe_success(client, mock_webhook_secret, sample_user):
    p = Project(name="Test Proj", user_id=sample_user.id)
    db.session.add(p)
    db.session.commit()

    resp = client.post(
        "/api/webhooks/transcribe", json={"project_id": p.id, "transcript": "some text"}
    )
    assert resp.status_code == 401

    resp = client.post(
        "/api/webhooks/transcribe",
        json={"project_id": p.id},
        headers={"X-API-KEY": mock_webhook_secret},
    )
    assert resp.status_code == 400

    resp = client.post(
        "/api/webhooks/transcribe",
        json={"project_id": 9999, "transcript": "some text"},
        headers={"X-API-KEY": mock_webhook_secret},
    )
    assert resp.status_code == 404

    resp = client.post(
        "/api/webhooks/transcribe",
        json={"project_id": p.id, "transcript": "hello world transcript"},
        headers={"X-API-KEY": mock_webhook_secret},
    )
    assert resp.status_code == 200
    assert resp.json["success"] is True

    db.session.refresh(p)
    assert p.video_transcript == "hello world transcript"


UPLOADS = "https://youtube-upload-source-classroom-chat.s3.ap-southeast-1.amazonaws.com/"


@pytest.mark.parametrize(
    "video_url, sent, saved",
    [
        # the same upload, another upload under another name, and one under the same name
        (UPLOADS + "projects/1/demo.mp4", {"video_key": "projects/1/demo.mp4", "video_etag": '"new"'}, True),
        (UPLOADS + "projects/1/demo.mp4", {"video_key": "projects/1/old.mp4", "video_etag": '"new"'}, False),
        (UPLOADS + "projects/1/demo.mp4", {"video_key": "projects/1/demo.mp4", "video_etag": '"old"'}, False),
        # nothing to compare: an older transcriber image, or a video now linked from elsewhere
        (UPLOADS + "projects/1/demo.mp4", {}, True),
        ("https://youtu.be/abc", {"video_key": "projects/1/demo.mp4", "video_etag": '"old"'}, True),
    ],
)
def test_webhook_transcribe_drops_the_transcript_of_a_replaced_video(
    client, mock_webhook_secret, sample_user, video_url, sent, saved
):
    p = Project(name="Test Proj", user_id=sample_user.id, video_url=video_url)
    db.session.add(p)
    db.session.commit()

    with patch("application.routes.api_webhooks.get_s3_client") as mock_get_s3:
        mock_get_s3.return_value.head_object.return_value = {"ETag": '"new"'}
        resp = client.post(
            "/api/webhooks/transcribe",
            json={"project_id": p.id, "transcript": "words", **sent},
            headers={"X-API-KEY": mock_webhook_secret},
        )

    assert resp.status_code == 200
    db.session.refresh(p)
    assert p.video_transcript == ("words" if saved else None)


@pytest.mark.parametrize("path", ["youtube", "transcribe"])
@pytest.mark.parametrize(
    "kwargs",
    [
        {"json": [1, 2]},
        {"json": "text"},
        {"data": "x=1"},
        {"json": {"project_id": [1], "video_id": "v", "transcript": "t"}},
        {"json": {"project_id": "abc", "video_id": "v", "transcript": "t"}},
        {"json": {"project_id": True, "video_id": "v", "transcript": "t"}},
        {"json": {"project_id": 1, "video_id": ["v"], "transcript": ["t"]}},
    ],
)
def test_webhook_bad_body_is_a_json_400(client, mock_webhook_secret, path, kwargs):
    resp = client.post(
        f"/api/webhooks/{path}", headers={"X-API-KEY": mock_webhook_secret}, **kwargs
    )

    assert resp.status_code == 400
    assert resp.is_json
    assert resp.json["success"] is False


def test_webhook_transcribe_accepts_a_project_id_sent_as_text(
    client, mock_webhook_secret, sample_user
):
    p = Project(name="Test Proj", user_id=sample_user.id)
    db.session.add(p)
    db.session.commit()

    resp = client.post(
        "/api/webhooks/transcribe",
        json={"project_id": str(p.id), "transcript": "hello"},
        headers={"X-API-KEY": mock_webhook_secret},
    )

    assert resp.status_code == 200
    db.session.refresh(p)
    assert p.video_transcript == "hello"


def test_webhook_transcribe_accepts_an_empty_transcript(client, mock_webhook_secret, sample_user):
    p = Project(name="Silent", user_id=sample_user.id)
    db.session.add(p)
    db.session.commit()

    resp = client.post(
        "/api/webhooks/transcribe",
        json={"project_id": p.id, "transcript": ""},
        headers={"X-API-KEY": mock_webhook_secret},
    )

    assert resp.status_code == 200
    db.session.refresh(p)
    assert p.video_transcript == ""
