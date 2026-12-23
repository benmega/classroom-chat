"""Session heartbeat and CloudWatch metrics."""

import threading
import time
from datetime import timedelta

import boto3
import requests
from application.extensions import db
from application.models.session_log import SessionLog
from application.utilities.helper_functions import to_utc_iso, utcnow_naive
from botocore.config import Config as BotoConfig
from flask import Blueprint, current_app, jsonify
from flask import session as flask_session

session = Blueprint("session", __name__)

# A heartbeat only rewrites SessionLog.last_seen when it is older than this. The
# stale-session cutoff is minutes, so the coarser value changes nothing there.
HEARTBEAT_WRITE_INTERVAL = timedelta(seconds=60)

_ec2_metadata_cache = None
_ec2_metadata_failed_at = None
_cloudwatch_client = None
_cloudwatch_client_lock = threading.Lock()
_last_metric_publish = None

IMDS_URL = "http://169.254.169.254/latest"
IMDS_TIMEOUT_SECONDS = 0.5
# Off EC2 the lookup fails; try again after this long instead of on every call.
IMDS_RETRY_SECONDS = 300
# The metric is published inside a heartbeat request: give up quickly, without
# retries, instead of botocore's minute-long default timeouts
CLOUDWATCH_CONFIG = BotoConfig(
    connect_timeout=1, read_timeout=2, retries={"total_max_attempts": 1}
)


def get_ec2_metadata():
    """(instance id, region) from IMDSv2, else the configured fallbacks.

    Only a successful lookup is cached for good; a failed one is retried after
    IMDS_RETRY_SECONDS.
    """
    global _ec2_metadata_cache, _ec2_metadata_failed_at
    if _ec2_metadata_cache:
        return _ec2_metadata_cache

    fallback = (
        current_app.config["EC2_INSTANCE_ID"],
        current_app.config["AWS_REGION_FALLBACK"],
    )
    if (
        _ec2_metadata_failed_at is not None
        and time.monotonic() - _ec2_metadata_failed_at < IMDS_RETRY_SECONDS
    ):
        return fallback

    try:
        token = requests.put(
            f"{IMDS_URL}/api/token",
            headers={"X-aws-ec2-metadata-token-ttl-seconds": "60"},
            timeout=IMDS_TIMEOUT_SECONDS,
        )
        token.raise_for_status()
        response = requests.get(
            f"{IMDS_URL}/dynamic/instance-identity/document",
            headers={"X-aws-ec2-metadata-token": token.text},
            timeout=IMDS_TIMEOUT_SECONDS,
        )
        response.raise_for_status()
        document = response.json()
        _ec2_metadata_cache = (document["instanceId"], document["region"])
    except Exception:
        _ec2_metadata_failed_at = time.monotonic()
        return fallback
    return _ec2_metadata_cache


def get_cloudwatch_client():
    """The process-wide CloudWatch client, created on the first heartbeat.

    A boto3 client can be shared between threads and greenlets, but building one
    (credential lookup, endpoint resolution) is slow and is not thread-safe, so it
    happens once, under a lock. A failed attempt is not remembered: the next
    heartbeat tries again.
    """
    global _cloudwatch_client
    if _cloudwatch_client is None:
        with _cloudwatch_client_lock:
            if _cloudwatch_client is None:
                _, region = get_ec2_metadata()
                _cloudwatch_client = boto3.client(
                    "cloudwatch", region_name=region, config=CLOUDWATCH_CONFIG
                )
    return _cloudwatch_client


def _publish_activity_metric():
    """Publish one UserActivity datapoint, at most once per interval per process."""
    global _last_metric_publish
    interval = current_app.config["CLOUDWATCH_PUBLISH_INTERVAL_SECONDS"]
    now = time.monotonic()
    with _cloudwatch_client_lock:
        if _last_metric_publish is not None and now - _last_metric_publish < interval:
            return
        # Set before the call so a failing CloudWatch is not retried on every heartbeat
        _last_metric_publish = now
    try:
        instance_id, _ = get_ec2_metadata()
        get_cloudwatch_client().put_metric_data(
            MetricData=[
                {
                    "MetricName": "UserActivity",
                    "Dimensions": [{"Name": "InstanceId", "Value": instance_id}],
                    "Unit": "Count",
                    "Value": 1.0,
                },
            ],
            Namespace="ClassroomChat/Activity",
        )
    except Exception:
        current_app.logger.debug("CloudWatch publish failed", exc_info=True)


@session.route("/heartbeat", methods=["POST"])
def heartbeat():
    userid = flask_session.get("user")
    if not userid:
        return jsonify(success=False, error="Not authenticated"), 401

    from application import User

    # Identity-map hit: load_user already loaded this user.
    current_user = db.session.get(User, userid)
    if current_user is None:
        # The account was deleted while the session cookie lived on.
        flask_session.clear()
        return jsonify(success=False, error="Not authenticated"), 401
    user_id = current_user.id

    log = (
        SessionLog.query.filter_by(user_id=user_id, end_time=None)
        .order_by(SessionLog.start_time.desc())
        .first()
    )
    if log:
        now = utcnow_naive()
        if now - log.last_seen >= HEARTBEAT_WRITE_INTERVAL:
            log.last_seen = now
            db.session.commit()

        _publish_activity_metric()
    else:
        # The cleanup job closed the session while the user was away: a
        # heartbeat means they are back, so show them online again
        User.set_online(user_id, True)

    return jsonify(success=True, timestamp=to_utc_iso(utcnow_naive()))
