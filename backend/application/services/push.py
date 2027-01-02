"""Tells parents' phones that there is news about a child.

An event marks the child in ``users.news_at``. A minute job in tasks.py sends each
parent device one message once the mark has been quiet for a while. The message says
nothing: the app then fetches the news itself.
"""

import base64
import json
import logging
from contextlib import contextmanager
from datetime import timedelta
from enum import Enum
from time import sleep

import click
import requests
from application.extensions import db
from application.models.achievements import UserAchievement
from application.models.challenge_log import ChallengeLog
from application.models.note import Note
from application.models.parent_device import ParentDevice
from application.models.parent_student import parent_students
from application.models.project import Project
from application.models.user import User
from application.utilities.helper_functions import utcnow_naive
from flask import current_app
from flask.cli import with_appcontext
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import AuthorizedSession
from google.oauth2 import service_account
from sqlalchemy import and_, event, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import aliased, object_session

logger = logging.getLogger(__name__)

QUIET_PERIOD = timedelta(minutes=30)
SEND_TIMEOUT_SECONDS = 10
FLUSH_WAIT_SECONDS = 45  # for the phones to fetch before the server goes
_NO_NEWS = "no_news"
_FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"


@contextmanager
def no_news():
    """Rows added inside fill in old history: they mark nobody."""
    db.session.info[_NO_NEWS] = True
    try:
        yield
    finally:
        db.session.info.pop(_NO_NEWS, None)


# What the app's history shows
@event.listens_for(ChallengeLog, "after_insert")
@event.listens_for(UserAchievement, "after_insert")
@event.listens_for(Project, "after_insert")
@event.listens_for(Note, "after_insert")
def _mark_news(mapper, connection, target):
    """Marks the child in the event's own transaction, without loading them."""
    if object_session(target).info.get(_NO_NEWS):
        return
    users = User.__table__
    try:
        connection.execute(
            update(users).where(users.c.id == target.user_id).values(news_at=utcnow_naive())
        )
    except SQLAlchemyError as e:
        # A pupil's level counts for more than a parent's news
        logger.warning("News not marked: %s", type(e).__name__)


class Outcome(Enum):
    SENT = "sent"
    FAILED = "failed"  # this message did not go
    GONE = "gone"  # the address no longer exists
    DOWN = "down"  # the next one would not go either


class LogSender:
    """Stands in while no Firebase key is set: nothing goes out."""

    def send(self, address):
        logger.info("Push not sent: no Firebase key is set")
        return Outcome.FAILED


class FcmSender:
    """Firebase Cloud Messaging, HTTP v1, over an authorized HTTP session."""

    def __init__(self, project_id, session):
        self._url = f"https://fcm.googleapis.com/v1/projects/{project_id}/messages:send"
        self._session = session

    @classmethod
    def from_key(cls, key_b64):
        """From a service account key: its JSON, base64 encoded."""
        account = json.loads(base64.b64decode(key_b64))
        credentials = service_account.Credentials.from_service_account_info(
            account, scopes=[_FCM_SCOPE]
        )
        return cls(account["project_id"], AuthorizedSession(credentials))

    def send(self, address):
        message = {
            "fid": address,
            "data": {"do": "look"},
            "android": {"priority": "HIGH", "ttl": "86400s", "collapse_key": "look"},
        }
        try:
            response = self._session.post(
                self._url, json={"message": message}, timeout=SEND_TIMEOUT_SECONDS
            )
        except (requests.RequestException, GoogleAuthError) as e:
            logger.warning("Push not sent: %s", type(e).__name__)
            return Outcome.DOWN
        if response.ok:
            return Outcome.SENT
        status, code = response.status_code, _error_code(response)
        logger.warning("Push not sent: %s %s", status, code)
        if status == 404 and code == "UNREGISTERED":
            return Outcome.GONE
        # A 403 for another project's address is about that phone alone
        if status >= 500 or (status in (401, 403) and code != "SENDER_ID_MISMATCH"):
            return Outcome.DOWN
        return Outcome.FAILED


def _error_code(response):
    """Google's name for the failure, FCM's own where the body has one, else None."""
    try:
        error = response.json()["error"]
        details = error.get("details", [])
        return next((d["errorCode"] for d in details if "errorCode" in d), error.get("status"))
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


def sender_for(config):
    key = config.get("FIREBASE_SERVICE_ACCOUNT_B64")
    return FcmSender.from_key(key) if key else LogSender()


def _due(now, quiet):
    """A row per child with quiet news and device to tell about it. A child nobody is to
    be told about still has a row, without a device."""
    parent = aliased(User)
    return db.session.execute(
        select(User.id, User.news_at, ParentDevice.id.label("device_id"), ParentDevice.push_address)
        .outerjoin(parent_students, parent_students.c.student_id == User.id)
        .outerjoin(
            parent,
            and_(
                parent.id == parent_students.c.parent_id,
                parent.role == "parent",
                parent.is_approved.is_(True),
            ),
        )
        .outerjoin(
            ParentDevice,
            and_(
                ParentDevice.parent_id == parent.id,
                ParentDevice.expires_at > now,
                ParentDevice.push_address.is_not(None),
            ),
        )
        .where(User.news_at <= now - quiet)
    ).all()


def send_news(quiet=QUIET_PERIOD):
    """Sends what is due, clears the marks it covers and returns how many messages went."""
    due = _due(utcnow_naive(), quiet)
    db.session.commit()  # no transaction stays open while Google is asked
    if not due:
        return 0
    news = {row.id: row.news_at for row in due}
    addresses = {row.device_id: row.push_address for row in due if row.device_id}

    sender = sender_for(current_app.config)
    outcomes = {}
    for device_id, address in addresses.items():
        outcomes[device_id] = sender.send(address)
        if outcomes[device_id] is Outcome.DOWN:
            break  # the marks are cleared all the same: the app's own check is the retry

    for device_id, outcome in outcomes.items():
        if outcome is Outcome.GONE:
            device = db.session.get(ParentDevice, device_id)
            # Unless the app has sent a new address meanwhile. Compared here, because a
            # failed query logs its values
            if device and device.push_address == addresses[device_id]:
                device.push_address = None
    for child_id, news_at in news.items():
        # Only as read: news that came during the send stays
        db.session.execute(
            update(User).where(User.id == child_id, User.news_at == news_at).values(news_at=None)
        )
    db.session.commit()

    sent = list(outcomes.values()).count(Outcome.SENT)
    if addresses:
        logger.info("News push: %d of %d sent", sent, len(addresses))
    return sent


@click.command("push-flush")
@click.option("--wait", default=FLUSH_WAIT_SECONDS, show_default=True,
              help="Seconds to wait if anything was sent.")
@with_appcontext
def push_flush_command(wait):
    """Send all open news now, before the server stops."""
    sent = send_news(quiet=timedelta(0))
    click.echo(f"News push: {sent} sent")
    if sent:
        sleep(wait)
