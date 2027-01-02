"""Ties a session to the account it signed in to, not only to the account's number.

SQLite gives a deleted last number to the next account, and a session holds only the number,
so a cookie kept from a deleted account would open whoever signs up next. The session keeps
the account's creation time beside the number, and the two have to match.
"""

from application.extensions import db
from application.models.user import User
from flask import session

MARK_KEY = "account_mark"


def _mark(user):
    return [user.id, user.created_at.isoformat() if user.created_at else None]


def _is_unmarked(user_id):
    mark = session.get(MARK_KEY)
    return mark is None or bool(user_id and mark[0] != user_id)


def write(response):
    """After a request: marks a session that the request signed in."""
    user_id = session.get("user")
    if user_id and _is_unmarked(user_id):
        user = db.session.get(User, user_id)
        if user:
            session[MARK_KEY] = _mark(user)
    return response


def blocks(user) -> bool:
    """Whether the account this session was marked for is gone; ``user`` holds its number now.

    A session without a mark, from before the marks or set up elsewhere, stays and is marked
    here, where its account is already loaded. A mark left behind by a sign-out is forgotten
    here, so that it cannot end the session of whoever signs in next.
    """
    if _is_unmarked(session.get("user")):
        if user:
            session[MARK_KEY] = _mark(user)
        return False
    if user and session[MARK_KEY] == _mark(user):
        return False
    session.pop(MARK_KEY)
    return True
