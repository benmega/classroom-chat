import threading
import time
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import pytest
from application.extensions import db
from application.models.session_log import SessionLog
from application.models.user import User
from application.routes import session_routes
from application.utilities.helper_functions import utcnow_naive
from application.utilities.session_cleanup import close_stale_sessions


@pytest.fixture(autouse=True)
def fresh_metric_state(monkeypatch):
    """No publish throttle or cached instance identity carried over from another test."""
    monkeypatch.setattr(session_routes, "_last_metric_publish", None)
    monkeypatch.setattr(session_routes, "_ec2_metadata_cache", None)
    monkeypatch.setattr(session_routes, "_ec2_metadata_failed_at", None)


@pytest.fixture
def logged_in_client_with_session(client, sample_user):
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id
        sess["_user_id"] = str(sample_user.id)
    SessionLog.start_session(sample_user.id)
    return client


def test_heartbeat_unauthenticated(client):
    resp = client.post("/api/session/heartbeat")
    assert resp.status_code == 401
    assert resp.json["success"] is False
    assert resp.json["error"] == "Not authenticated"


def test_heartbeat_deleted_user(client, sample_user):
    user_id = sample_user.id
    with client.session_transaction() as sess:
        sess["user"] = user_id
    db.session.delete(sample_user)
    db.session.commit()

    resp = client.post("/api/session/heartbeat")

    assert resp.status_code == 401
    assert resp.json == {"success": False, "error": "Not authenticated"}
    # The dead session is dropped so the client stops sending heartbeats for it
    with client.session_transaction() as sess:
        assert "user" not in sess


def test_heartbeat_unknown_user_id(client):
    with client.session_transaction() as sess:
        sess["user"] = 999999

    resp = client.post("/api/session/heartbeat")

    assert resp.status_code == 401
    assert resp.json["success"] is False


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_heartbeat_authenticated(mock_cw_client, logged_in_client_with_session):
    mock_cw = MagicMock()
    mock_cw_client.return_value = mock_cw

    resp = logged_in_client_with_session.post("/api/session/heartbeat")
    assert resp.status_code == 200
    assert resp.json["success"] is True
    assert "timestamp" in resp.json

    mock_cw.put_metric_data.assert_called_once()


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_heartbeat_cloudwatch_error(mock_cw_client, logged_in_client_with_session):
    mock_cw = MagicMock()
    mock_cw.put_metric_data.side_effect = Exception("CloudWatch down")
    mock_cw_client.return_value = mock_cw

    resp = logged_in_client_with_session.post("/api/session/heartbeat")
    assert resp.status_code == 200
    assert resp.json["success"] is True


def _open_log(user_id):
    return SessionLog.query.filter_by(user_id=user_id, end_time=None).one()


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_heartbeat_inside_write_window_does_not_touch_the_log(
    mock_cw_client, logged_in_client_with_session, sample_user
):
    recent = utcnow_naive() - timedelta(seconds=20)
    log = _open_log(sample_user.id)
    log.last_seen = recent
    db.session.commit()

    with patch.object(db.session, "commit") as mock_commit:
        resp = logged_in_client_with_session.post("/api/session/heartbeat")

    assert resp.status_code == 200
    assert resp.json["success"] is True
    mock_commit.assert_not_called()
    db.session.expire_all()
    assert _open_log(sample_user.id).last_seen == recent
    # Skipping the database write does not skip the metric
    mock_cw_client.return_value.put_metric_data.assert_called_once()


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_heartbeat_second_call_inside_window_keeps_last_seen(
    mock_cw_client, logged_in_client_with_session, sample_user
):
    log = _open_log(sample_user.id)
    log.last_seen = utcnow_naive() - timedelta(minutes=5)
    db.session.commit()

    assert logged_in_client_with_session.post("/api/session/heartbeat").status_code == 200
    db.session.expire_all()
    first = _open_log(sample_user.id).last_seen

    assert logged_in_client_with_session.post("/api/session/heartbeat").status_code == 200
    db.session.expire_all()

    assert _open_log(sample_user.id).last_seen == first
    assert mock_cw_client.return_value.put_metric_data.call_count == 1


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_heartbeat_after_write_window_updates_last_seen(
    mock_cw_client, logged_in_client_with_session, sample_user
):
    log = _open_log(sample_user.id)
    log.last_seen = utcnow_naive() - timedelta(seconds=90)
    db.session.commit()
    before = utcnow_naive()

    resp = logged_in_client_with_session.post("/api/session/heartbeat")

    assert resp.status_code == 200
    db.session.expire_all()
    assert _open_log(sample_user.id).last_seen >= before


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_heartbeat_without_open_session_succeeds_quietly(
    mock_cw_client, client, sample_user
):
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    resp = client.post("/api/session/heartbeat")

    assert resp.status_code == 200
    assert resp.json["success"] is True
    mock_cw_client.return_value.put_metric_data.assert_not_called()


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_heartbeat_timestamp_is_utc_with_an_explicit_designator(mock_cw_client, logged_in_client_with_session):
    before = utcnow_naive()

    resp = logged_in_client_with_session.post("/api/session/heartbeat")

    raw = resp.json["timestamp"]
    assert raw.endswith("Z")
    # Python 3.10's fromisoformat does not take a trailing Z
    stamp = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    assert stamp.tzinfo == timezone.utc
    assert before <= stamp.replace(tzinfo=None) <= utcnow_naive()


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_heartbeat_refreshes_last_seen_of_the_open_session(mock_cw_client, logged_in_client_with_session, sample_user):
    log = SessionLog.query.filter_by(user_id=sample_user.id, end_time=None).one()
    log.last_seen = utcnow_naive() - timedelta(minutes=5)
    db.session.commit()

    resp = logged_in_client_with_session.post("/api/session/heartbeat")

    assert resp.status_code == 200
    db.session.expire_all()
    assert SessionLog.query.filter_by(user_id=sample_user.id, end_time=None).one().last_seen > (
        utcnow_naive() - timedelta(minutes=1)
    )


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_heartbeat_reopens_session_the_cleanup_job_closed(mock_cw_client, client, sample_user):
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id
    # The user was away long enough for close_stale_sessions to end their session
    log = SessionLog.start_session(sample_user.id)
    sample_user.is_online = True
    log.last_seen = utcnow_naive() - timedelta(minutes=30)
    db.session.commit()
    assert close_stale_sessions(timeout_minutes=10) == 1
    assert db.session.get(User, sample_user.id).is_online is False

    resp = client.post("/api/session/heartbeat")

    assert resp.status_code == 200
    assert resp.json["success"] is True
    db.session.expire_all()
    assert db.session.get(User, sample_user.id).is_online is True
    open_logs = SessionLog.query.filter_by(user_id=sample_user.id, end_time=None).all()
    assert len(open_logs) == 1
    assert open_logs[0].id != log.id


# --- One CloudWatch client per process ------------------------------------------


@pytest.fixture
def no_cached_cloudwatch_client(monkeypatch):
    """Start with no cached client; monkeypatch puts the real cache back afterwards."""
    monkeypatch.setattr(session_routes, "_cloudwatch_client", None)


@pytest.fixture
def ec2_identity():
    with patch.object(session_routes, "get_ec2_metadata", return_value=("i-abc", "eu-west-1")):
        yield


def test_cloudwatch_client_is_created_once_and_reused(no_cached_cloudwatch_client, ec2_identity):
    with patch.object(session_routes.boto3, "client") as make_client:
        first = session_routes.get_cloudwatch_client()
        second = session_routes.get_cloudwatch_client()

    assert first is second is make_client.return_value
    make_client.assert_called_once_with(
        "cloudwatch", region_name="eu-west-1", config=session_routes.CLOUDWATCH_CONFIG
    )


def test_heartbeats_share_one_client_and_publish_one_datapoint_each(
    no_cached_cloudwatch_client, ec2_identity, logged_in_client_with_session, app
):
    app.config["CLOUDWATCH_PUBLISH_INTERVAL_SECONDS"] = 0
    with patch.object(session_routes.boto3, "client") as make_client:
        for _ in range(3):
            assert logged_in_client_with_session.post("/api/session/heartbeat").status_code == 200

    make_client.assert_called_once_with(
        "cloudwatch", region_name="eu-west-1", config=session_routes.CLOUDWATCH_CONFIG
    )
    put_metric_data = make_client.return_value.put_metric_data
    assert put_metric_data.call_count == 3
    # One datapoint per heartbeat when the throttle is off
    put_metric_data.assert_called_with(
        MetricData=[
            {
                "MetricName": "UserActivity",
                "Dimensions": [{"Name": "InstanceId", "Value": "i-abc"}],
                "Unit": "Count",
                "Value": 1.0,
            }
        ],
        Namespace="ClassroomChat/Activity",
    )


def test_a_failed_client_creation_is_not_cached(
    no_cached_cloudwatch_client, ec2_identity, logged_in_client_with_session, app
):
    app.config["CLOUDWATCH_PUBLISH_INTERVAL_SECONDS"] = 0
    working_client = MagicMock()
    with patch.object(
        session_routes.boto3,
        "client",
        side_effect=[RuntimeError("no credentials"), working_client],
    ) as make_client:
        first = logged_in_client_with_session.post("/api/session/heartbeat")
        second = logged_in_client_with_session.post("/api/session/heartbeat")

    assert first.status_code == second.status_code == 200
    assert make_client.call_count == 2
    working_client.put_metric_data.assert_called_once()


def test_concurrent_first_use_builds_a_single_client(no_cached_cloudwatch_client, ec2_identity):
    def slow_client(*args, **kwargs):
        time.sleep(0.05)  # long enough for every other thread to arrive meanwhile
        return MagicMock()

    clients = []
    with patch.object(session_routes.boto3, "client", side_effect=slow_client) as make_client:
        threads = [
            threading.Thread(target=lambda: clients.append(session_routes.get_cloudwatch_client()))
            for _ in range(8)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

    assert make_client.call_count == 1
    assert len(clients) == 8
    assert all(client is clients[0] for client in clients)


# --- Metric throttle and instance identity --------------------------------------


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_metric_is_published_at_most_once_per_interval(mock_cw_client, logged_in_client_with_session):
    for _ in range(5):
        assert logged_in_client_with_session.post("/api/session/heartbeat").status_code == 200

    mock_cw_client.return_value.put_metric_data.assert_called_once()


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_metric_is_published_again_after_the_interval(mock_cw_client, logged_in_client_with_session, app):
    app.config["CLOUDWATCH_PUBLISH_INTERVAL_SECONDS"] = 60
    logged_in_client_with_session.post("/api/session/heartbeat")
    session_routes._last_metric_publish -= 61
    logged_in_client_with_session.post("/api/session/heartbeat")

    assert mock_cw_client.return_value.put_metric_data.call_count == 2


@patch("application.routes.session_routes.get_cloudwatch_client")
def test_failed_publish_is_not_retried_on_every_heartbeat(mock_cw_client, logged_in_client_with_session):
    mock_cw_client.return_value.put_metric_data.side_effect = RuntimeError("down")

    for _ in range(3):
        assert logged_in_client_with_session.post("/api/session/heartbeat").status_code == 200

    mock_cw_client.return_value.put_metric_data.assert_called_once()


def test_ec2_metadata_uses_a_session_token(app):
    token = MagicMock(text="tok")
    document = MagicMock()
    document.json.return_value = {"instanceId": "i-live", "region": "eu-west-1"}
    with app.app_context(), patch.object(
        session_routes.requests, "put", return_value=token
    ) as put, patch.object(session_routes.requests, "get", return_value=document) as get:
        assert session_routes.get_ec2_metadata() == ("i-live", "eu-west-1")
        assert session_routes.get_ec2_metadata() == ("i-live", "eu-west-1")

    assert put.call_count == get.call_count == 1
    assert get.call_args.kwargs["headers"] == {"X-aws-ec2-metadata-token": "tok"}


def test_ec2_metadata_failure_falls_back_to_config_and_is_retried_later(app):
    app.config["EC2_INSTANCE_ID"] = "i-configured"
    app.config["AWS_REGION_FALLBACK"] = "us-east-2"
    with app.app_context(), patch.object(
        session_routes.requests, "put", side_effect=OSError("no imds")
    ) as put:
        assert session_routes.get_ec2_metadata() == ("i-configured", "us-east-2")
        assert session_routes.get_ec2_metadata() == ("i-configured", "us-east-2")
        assert put.call_count == 1  # backed off, not retried on every call
        session_routes._ec2_metadata_failed_at -= session_routes.IMDS_RETRY_SECONDS + 1
        session_routes.get_ec2_metadata()
        assert put.call_count == 2
    assert session_routes._ec2_metadata_cache is None


def test_cloudwatch_client_gives_up_quickly(test_app, monkeypatch):
    monkeypatch.setattr(session_routes, "_cloudwatch_client", None)
    monkeypatch.setattr(session_routes, "get_ec2_metadata", lambda: ("i-test", "us-east-1"))

    with patch.object(session_routes.boto3, "client") as factory:
        session_routes.get_cloudwatch_client()

    config = factory.call_args.kwargs["config"]
    assert (config.connect_timeout, config.read_timeout) == (1, 2)
    assert config.retries == {"total_max_attempts": 1}
