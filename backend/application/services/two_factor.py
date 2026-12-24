"""Two-factor sign-in for admins, with codes from an authenticator app (TOTP).

An admin signs in in two steps. The password step (``user.login``) does not sign
in: it leaves a pending login in the session. The code step
(``user.login_two_factor``) checks a six-digit code against it and signs in. An
admin with no authenticator yet gets a new secret, as a QR code, from the
password step, and the first code that matches it saves it.

``session[VERIFIED_KEY]`` is the id of the user who passed the code step in this
session. ``blocks`` turns away an admin session without it (one from before admins
needed a code, or a student promoted while signed in), on every request and
socket connect, so no way into ``session["user"]`` skips the code.

``flask two-factor-reset <username>`` removes an admin's authenticator (a lost
phone): their next login sets up a new one.
"""

import hmac
import time

import click
import pyotp
import segno
from application.extensions import db
from application.models.user import User
from flask import current_app, session
from flask.cli import with_appcontext
from sqlalchemy import or_, update

ISSUER = "Classroom Chat"
PENDING_KEY = "two_factor_pending"
VERIFIED_KEY = "two_factor_user"
# How long the code step stays open after the password step
PENDING_SECONDS = 300
# Codes for the time steps either side of the current one also pass, for a phone
# clock that is a little off
DRIFT_STEPS = 1


class TwoFactorError(Exception):
    """A code step that failed. ``expired`` means the password step must be redone."""

    def __init__(self, message, expired=False):
        super().__init__(message)
        self.expired = expired


def required(user) -> bool:
    return user.role == "admin" and current_app.config["ADMIN_TWO_FACTOR_REQUIRED"]


def blocks(user) -> bool:
    """Whether this session is ``user``'s without the code step they need."""
    return required(user) and session.get(VERIFIED_KEY) != user.id


def matching_step(secret, code, after_step=None, now=None):
    """The time step ``code`` belongs to, or None when it matches none in reach.

    Steps up to ``after_step`` (the last one used) are skipped, so a code works once.
    """
    code = "".join(str(code or "").split())
    # isdigit() alone accepts digits of other scripts, which compare_digest raises on
    if len(code) != 6 or not (code.isascii() and code.isdigit()):
        return None
    totp = pyotp.TOTP(secret)
    current = int(time.time() if now is None else now) // totp.interval
    for step in range(current - DRIFT_STEPS, current + DRIFT_STEPS + 1):
        if after_step is not None and step <= after_step:
            continue
        if hmac.compare_digest(totp.generate_otp(step), code):
            return step
    return None


def begin(user, daily_duck_base):
    """Open the code step for ``user``, whose password just passed.

    Returns the login's answer: ``verify``, or ``setup`` with a new secret and its
    QR code. The secret stays in the session until a code proves the phone has it.
    ``daily_duck_base`` is kept for the code step, which has no password to work it out.
    """
    pending = {"user": user.id, "since": int(time.time()), "ducks": daily_duck_base}
    answer = {"two_factor": "verify"}
    if not user.totp_secret:
        secret = pyotp.random_base32()
        uri = pyotp.TOTP(secret).provisioning_uri(name=user.username, issuer_name=ISSUER)
        pending["secret"] = secret
        answer = {
            "two_factor": "setup",
            "secret": secret,
            # A white ground of its own: a scanner needs dark on light, whatever the page theme
            "qr": segno.make(uri, error="m").svg_data_uri(scale=5, border=2, light="white"),
        }
    session[PENDING_KEY] = pending
    return answer


def pending_user_id():
    """The user whose code step is open in this session, for the rate limit."""
    pending = session.get(PENDING_KEY)
    return pending.get("user") if isinstance(pending, dict) else None


def finish(code):
    """Check ``code`` against the pending login; return its user and daily duck base.

    Raises TwoFactorError when the code is wrong or the pending login has gone.
    """
    pending = session.get(PENDING_KEY)
    if not isinstance(pending, dict) or time.time() - pending.get("since", 0) > PENDING_SECONDS:
        session.pop(PENDING_KEY, None)
        raise TwoFactorError("Log in again.", expired=True)

    user = db.session.get(User, pending.get("user"))
    new_secret = pending.get("secret")
    # A setup started before another browser saved an authenticator must not replace it
    if user is None or not required(user) or (new_secret and user.totp_secret):
        session.pop(PENDING_KEY, None)
        raise TwoFactorError("Log in again.", expired=True)

    secret = new_secret or user.totp_secret
    if not secret:  # the authenticator was reset since the password step
        session.pop(PENDING_KEY, None)
        raise TwoFactorError("Log in again.", expired=True)
    step = matching_step(secret, code, None if new_secret else user.totp_last_step)
    if step is None or not _claim(user, step, new_secret):
        raise TwoFactorError("Wrong code.")

    session.pop(PENDING_KEY, None)
    return user, pending.get("ducks", 1)


def _claim(user, step, new_secret):
    """Record ``step`` as used (and save ``new_secret``) unless another login got there first.

    A conditional UPDATE, like the daily duck's, so two requests with the same code
    cannot both pass, and two setups cannot both save a secret.
    """
    if new_secret:
        query = (
            update(User)
            .where(User.id == user.id, User.totp_secret.is_(None))
            .values(totp_secret=new_secret, totp_last_step=step)
        )
    else:
        query = (
            update(User)
            .where(
                User.id == user.id,
                or_(User.totp_last_step.is_(None), User.totp_last_step < step),
            )
            .values(totp_last_step=step)
        )
    claimed = db.session.execute(query.execution_options(synchronize_session=False)).rowcount == 1
    db.session.commit()
    db.session.refresh(user, ["totp_secret", "totp_last_step"])
    return claimed


def mark_verified(user):
    session[VERIFIED_KEY] = user.id


def forget():
    """Drop this session's two-factor state (logout)."""
    session.pop(PENDING_KEY, None)
    session.pop(VERIFIED_KEY, None)


@click.command("two-factor-reset")
@click.argument("username")
@with_appcontext
def two_factor_reset_command(username):
    """Remove USERNAME's authenticator: their next login sets up a new one."""
    user = User.query.filter_by(username=username.lower()).first()
    if user is None:
        raise click.ClickException(f"No user {username}.")
    user.totp_secret = None
    user.totp_last_step = None
    db.session.commit()
    click.echo(f"{user.username}: authenticator removed. The next login sets up a new one.")
