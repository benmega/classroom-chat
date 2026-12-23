"""Replies in the chat: who may answer a message, who sees the answer, and the quote.

A reply never reaches someone who could not see the message it answers (apart from its
own sender), so every viewer of a reply may be shown the quote. reply_audience() is what
keeps that true: it replaces whatever targeting the client asked for.
"""

from sqlalchemy import select

from ..constants import SQLITE_MAX_INT
from ..extensions import db
from ..models.message import Message
from ..models.user import User

QUOTE_LENGTH = 200


def find_message_to_reply_to(user, message_id, enrolled_ids):
    """The live message `message_id` if `user` can see it, else None."""
    # bool is an int to Python, and True would name message 1
    if type(message_id) is not int or not 0 < message_id <= SQLITE_MAX_INT:
        return None
    message = db.session.get(Message, message_id)
    if message is None or message.deleted_at is not None:
        return None
    if (
        user.role == "admin"
        or message.is_global
        or message.user_id == user.id
        or any(c.id in enrolled_ids for c in message.target_classrooms)
        or any(u.id == user.id for u in message.target_users)
    ):
        return message
    return None


def reply_audience(user, original, enrolled_ids):
    """(is_global, classroom ids, user ids) a reply of `user` to `original` goes to.

    A global message is answered globally by an admin and in their own classrooms by
    anyone else; a classroom message in the classrooms the replier shares with it.
    With no classroom to answer in, the reply is private: to the author, or, for a
    reply to one's own message, to the people it was addressed to.
    """
    is_admin = user.role == "admin"
    if original.is_global:
        if is_admin:
            return True, [], []
        classroom_ids = list(enrolled_ids)
    else:
        classroom_ids = [
            c.id for c in original.target_classrooms if is_admin or c.id in enrolled_ids
        ]
    if classroom_ids:
        return False, classroom_ids, []
    if original.user_id == user.id:
        return False, [], [u.id for u in original.target_users]
    return False, [], [original.user_id]


def quotes_for(message_ids):
    """{id: quote} for the messages that replies point to, in one query."""
    ids = {message_id for message_id in message_ids if message_id is not None}
    if not ids:
        return {}
    rows = db.session.execute(
        select(
            Message.id,
            Message.content,
            Message.deleted_at,
            User.nickname,
            User._username,
        )
        .outerjoin(User, User.id == Message.user_id)
        .where(Message.id.in_(ids))
    )
    quotes = {}
    for message_id, content, deleted_at, nickname, username in rows:
        # A deleted message is quoted as deleted: neither its text nor its author
        deleted = deleted_at is not None
        quotes[message_id] = {
            "id": message_id,
            "user_name": None if deleted else (nickname or username or "Unknown"),
            "content": None if deleted else content[:QUOTE_LENGTH],
            "is_deleted": deleted,
        }
    return quotes
