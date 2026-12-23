"""
File: helper_functions.py
Type: py
Summary: General utility helpers for file uploads and formatting.
"""

import logging
import re
from datetime import datetime, timezone

from application.config import Config

logger = logging.getLogger(__name__)

_CLIENT_REQUEST_ID = re.compile(r"[A-Za-z0-9-]{8,64}")


def clean_client_request_id(value):
    """The id a client sent to make a create request idempotent, or None.

    The client picks one id per thing it means to create and sends it again on
    every retry of that thing, so the server can tell a retry (or a double
    click) from a new request. Anything that is not a plausible id is ignored:
    the request then goes through as one without an id.
    """
    if isinstance(value, str) and _CLIENT_REQUEST_ID.fullmatch(value):
        return value
    return None


def utcnow_naive():
    """Current UTC time as a naive datetime.

    Replaces the deprecated datetime.utcnow(). The result stays naive on purpose:
    the DateTime columns it is compared with and stored in carry no timezone.
    """
    return datetime.now(timezone.utc).replace(tzinfo=None)


def utc_today():
    """Today's date in UTC.

    Use this instead of date.today() (the server's local date) wherever the day is
    compared with, or stored next to, the UTC timestamps the app keeps.
    """
    return datetime.now(timezone.utc).date()


def to_utc_iso(value):
    """Serialise a stored datetime for the API as ISO 8601 with an explicit UTC mark.

    The DateTime columns hold UTC without a timezone, so a bare isoformat() of a
    stored value carries no offset and a browser reads it as local time. The
    result ends in 'Z' (an aware value is converted to UTC first); None stays
    None. 'Z' rather than '+00:00' because the frontend's older date handling
    appends a 'Z' to any string not already ending in one, and '+00:00Z' does
    not parse.
    """
    if value is None:
        return None
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    return value.isoformat() + "Z"


def allowed_file(filename, allowed_extensions=None):
    if allowed_extensions is None:
        allowed_extensions = Config.ALLOWED_EXTENSIONS

    return "." in filename and filename.rsplit(".", 1)[1].lower() in allowed_extensions


def get_s3_client():
    import os

    import boto3
    from botocore.config import Config as BotoConfig

    try:
        # Fail fast when S3 is unreachable instead of holding the request for botocore's
        # default minute-long connect timeout and its retries
        kwargs = {
            "config": BotoConfig(
                connect_timeout=5, read_timeout=60, retries={"max_attempts": 2, "mode": "standard"}
            ),
            "region_name": os.environ.get("AWS_REGION", Config.AWS_REGION),
        }
        if os.environ.get("AWS_ACCESS_KEY_ID") and os.environ.get(
            "AWS_SECRET_ACCESS_KEY"
        ):
            kwargs["aws_access_key_id"] = os.environ.get("AWS_ACCESS_KEY_ID")
            kwargs["aws_secret_access_key"] = os.environ.get("AWS_SECRET_ACCESS_KEY")

        return boto3.client("s3", **kwargs)
    except Exception:
        logger.exception("Could not create the S3 client")
        return None


def format_file_size(size_bytes):
    """Format file size in human-readable format"""
    for unit in ["B", "KB", "MB", "GB", "TB"]:
        if size_bytes < 1024.0:
            return f"{size_bytes:.2f} {unit}"
        size_bytes /= 1024.0
    return f"{size_bytes:.2f} PB"


def format_number(value, precision=0):
    """Format a number with thousand separators and optional precision."""
    try:
        if value is None:
            return "0"
        if precision > 0:
            return f"{float(value):,.{precision}f}"
        return f"{int(float(value)):,}"
    except (ValueError, TypeError):
        return str(value)


def safe_parse_datetime(val):
    """
    Robustly parse a datetime value that might be a string or already a datetime object.
    Fixes TypeError: fromisoformat: argument must be str
    """
    from datetime import datetime

    if val is None:
        return None
    if isinstance(val, datetime):
        return val
    if isinstance(val, str):
        try:
            return datetime.fromisoformat(val.replace("Z", "+00:00"))
        except (ValueError, TypeError):
            return None
    return None
