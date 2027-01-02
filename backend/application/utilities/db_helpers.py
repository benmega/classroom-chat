"""
File: db_helpers.py
Type: py
Summary: Database helper functions for users, messages, and conversations.
"""

import logging

from application.models.banned_words import BannedWords
from application.models.challenge_log import ChallengeLog
from application.models.course import Course
from application.models.message import Message
from application.models.user import DEFAULT_CHAT_FONT_COLOR, User, db
from application.utilities.helper_functions import get_s3_client
from flask import abort, session
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError

logger = logging.getLogger(__name__)

NODE_MAP = {
    # CS
    "cs-1": "560f1a9f22961295f9427742",
    "cs1": "560f1a9f22961295f9427742",
    "cs-2": "5632661322961295f9428638",
    "cs2": "5632661322961295f9428638",
    "cs-3": "56462f935afde0c6fd30fc8c",
    "cs3": "56462f935afde0c6fd30fc8c",
    "cs-4": "56462f935afde0c6fd30fc8d",
    "cs4": "56462f935afde0c6fd30fc8d",
    "cs-5": "569ed916efa72b0ced971447",
    "cs5": "569ed916efa72b0ced971447",
    "cs-6": "5817d673e85d1220db624ca4",
    "cs6": "5817d673e85d1220db624ca4",
    # GD
    "gd-1": "5789587aad86a6efb573701e",
    "gd1": "5789587aad86a6efb573701e",
    "gd-2": "57b621e7ad86a6efb5737e64",
    "gd2": "57b621e7ad86a6efb5737e64",
    "gd-3": "5a0df02b8f2391437740f74f",
    "gd3": "5a0df02b8f2391437740f74f",
    # WD
    "wd-1": "5789587aad86a6efb573701f",
    "wd1": "5789587aad86a6efb573701f",
    "wd-2": "5789587aad86a6efb5737020",
    "wd2": "5789587aad86a6efb5737020",
    # CC Junior
    "cc-junior": "65f32b6c87c07dbeb5ba1936",
    "ccjunior": "65f32b6c87c07dbeb5ba1936",
    # Ozaria
    "oz-1": "5d41d731a8d1836b5aa3cba1",
    "oz1": "5d41d731a8d1836b5aa3cba1",
    "ozaria1": "5d41d731a8d1836b5aa3cba1",
    "ozaria-1": "5d41d731a8d1836b5aa3cba1",
    "oz-2": "5d8a57abe8919b28d5113af1",
    "oz2": "5d8a57abe8919b28d5113af1",
    "ozaria2": "5d8a57abe8919b28d5113af1",
    "ozaria-2": "5d8a57abe8919b28d5113af1",
    "oz-3": "5e27600d1c9d440000ac3ee7",
    "oz3": "5e27600d1c9d440000ac3ee7",
    "ozaria3": "5e27600d1c9d440000ac3ee7",
    "ozaria-3": "5e27600d1c9d440000ac3ee7",
    "oz-4": "5f0cb0b7a2492bba0b3520df",
    "oz4": "5f0cb0b7a2492bba0b3520df",
    "ozaria4": "5f0cb0b7a2492bba0b3520df",
    "ozaria-4": "5f0cb0b7a2492bba0b3520df",
}

CANONICAL_SLUG_MAP = {
    "cs1": "cs-1", "cs2": "cs-2", "cs3": "cs-3", "cs4": "cs-4", "cs5": "cs-5", "cs6": "cs-6",
    "gd1": "gd-1", "gd2": "gd-2", "gd3": "gd-3",
    "wd1": "wd-1", "wd2": "wd-2",
    "ozaria1": "oz-1", "ozaria2": "oz-2", "ozaria3": "oz-3", "ozaria4": "oz-4",
    "oz1": "oz-1", "oz2": "oz-2", "oz3": "oz-3", "oz4": "oz-4",
}

def resolve_course_id(course_identifier):
    if not course_identifier:
        return course_identifier
    return NODE_MAP.get(course_identifier.lower().strip(), course_identifier)

def challenge_course_id(raw, stored=None):
    """``raw`` as a challenge stores its course: a chapter slug such as cs-1 becomes
    the course id, which is what claims compare. Blank is None.

    Raises ValueError for an id that names no course, unless the row already has it.
    """
    course_id = resolve_course_id(str(raw or "").strip())
    if not course_id:
        return None
    if course_id != stored and db.session.get(Course, course_id) is None:
        raise ValueError(f"Unknown course: {course_id}")
    return course_id


def get_canonical_course_slug(course_identifier):
    if not course_identifier:
        return course_identifier
    c_lower = course_identifier.lower().strip()
    if c_lower in CANONICAL_SLUG_MAP:
        return CANONICAL_SLUG_MAP[c_lower]
    # Reverse lookup from Mongo ID
    mongo_id = NODE_MAP.get(c_lower, c_lower)
    for slug, m_id in NODE_MAP.items():
        if m_id == mongo_id and "-" in slug:
            return slug
    return c_lower


def find_user(identifier):
    """
    Look up a user by ID or username without aborting.

    Args:
        identifier (str or int): The user ID (int) or the username (str). Usernames
            are matched case-insensitively because they are stored lower-cased.

    Returns:
        User or None: The User object, or None when there is no such user.
    """
    if identifier is None or isinstance(identifier, bool):
        return None
    if isinstance(identifier, int):
        return db.session.get(User, identifier)
    return User.query.filter_by(username=str(identifier).strip().lower()).first()


def get_user(identifier):
    """
    Retrieve a user by username or ID.

    Args:
        identifier (str or int): The username (str) or user ID (int).

    Returns:
        User: The User object if found, otherwise raises a 404.

    Raises:
        404: If the user is not found. Database errors propagate unchanged, so
            they end up as a normal 500 without exposing the exception text.
    """
    user = find_user(identifier)
    if user is None:
        abort(404, description="User not found.")
    return user


# Usernames only staff accounts may hold. Self-service account creation never
# hands them out.
RESERVED_USERNAMES = frozenset({"ben", "benmega", "admin", "administrator"})


def is_reserved_username(username):
    """True when ``username`` (compared case-insensitively) is a reserved name."""
    return str(username or "").strip().lower() in RESERVED_USERNAMES


def banned_word_exists(word, exclude_id=None):
    """
    True when a banned word equal to ``word`` apart from case and padding exists.

    Moderation case-folds every word, so "Bad" and "bad" would ban exactly the
    same text; the column's own UNIQUE check is case-sensitive and lets both in.
    Compared in Python because SQLite's lower() only folds ASCII. ``exclude_id``
    leaves out the row being edited.
    """
    if not isinstance(word, str):
        return False
    key = word.strip().casefold()
    # The caller may hold unflushed edits to the row being checked
    with db.session.no_autoflush:
        rows = db.session.query(BannedWords.id, BannedWords.word).all()
    return any(
        row_id != exclude_id and row_word.strip().casefold() == key
        for row_id, row_word in rows
    )


def user_removal_refusal(user):
    """
    Why an admin may not delete this account, or None when removal is allowed.

    Every route that deletes a user asks this first. An admin account is never
    deleted directly (remove the role first), which also stops the caller and
    the last remaining admin from being removed.
    """
    if user.role == "admin":
        return "Cannot remove another admin"
    return None


def log_user_removal(via, user_id, username, role):
    """Record a completed user deletion (the row, and so its details, are gone)."""
    logger.info(
        "User removed via %s: user_id=%s username=%s role=%s by admin_id=%s",
        via,
        user_id,
        username,
        role,
        session.get("user"),
    )


def log_own_removal(user_id):
    """Record that an owner deleted their account. Only the number: who they were is gone."""
    logger.info("Account deleted by its owner: user_id=%s", user_id)


def _clear_what_rows_leave(user):
    """What deleting a parent's rows does not reach. Returns what removes their files,
    which is for after the commit.
    """
    # The route modules import this one
    from application.routes.notes_routes import _discard_stored_note
    from application.routes.user_routes import delete_profile_picture_file, delete_wallpaper_file, unshown_wallpaper

    # SQLite's foreign keys are off and it gives a deleted message's id out again, so an
    # answer would come to quote whatever is written next
    own_messages = select(Message.id).where(Message.user_id == user.id)
    Message.query.filter(Message.reply_to_id.in_(own_messages)).update(
        {"reply_to_id": None}, synchronize_session=False
    )
    # A pupil's challenge log can name anyone as helper, by username
    ChallengeLog.query.filter(func.lower(ChallengeLog.helper) == user.username.lower()).update(
        {"helper": None}, synchronize_session=False
    )
    picture = user.profile_picture
    wallpaper = unshown_wallpaper(user.profile_wallpaper, user.id)
    notes = [note.filename for note in user.notes]

    def remove_files():
        delete_profile_picture_file(picture)
        delete_wallpaper_file(wallpaper)
        # A name with a slash is an S3 key, as in Note.url
        s3_client = get_s3_client() if any("/" in name for name in notes) else None
        for name in notes:
            _discard_stored_note(name, s3_client if "/" in name else None)

    return remove_files


def remove_user_account(user, commit=None):
    """Deletes ``user``, commits and closes their sockets. The caller logs it.

    A parent's account takes more with it than its rows, whoever deletes it.
    """
    user_id = user.id
    remove_files = _clear_what_rows_leave(user) if user.role == "parent" else None
    db.session.delete(user)
    (commit or db.session.commit)()
    # An open socket would go on receiving the chat of their classes
    from application.socket_events import disconnect_user_sockets

    disconnect_user_sockets(user_id)
    if remove_files:
        remove_files()


def other_admin_exists(user_id):
    """True when an admin account other than ``user_id`` exists."""
    # The caller may hold unflushed edits to the user being checked
    with db.session.no_autoflush:
        return db.session.query(
            User.query.filter(User.role == "admin", User.id != user_id).exists()
        ).scalar()


def live_recipients():
    """The users a Live post reaches, as a filter: those online, but not parents, who have no chat."""
    return and_(User.is_online.is_(True), User.role != "parent")


def save_message_to_db(
    user_id,
    message,
    is_global=False,
    target_live=False,
    target_classrooms=None,
    target_user_ids=None,
    message_type="text",
    client_request_id=None,
    reply_to_id=None,
):
    """
    Saves a feed post (message) to the database with visibility targeting.

    Args:
        user_id (int): The ID of the user sending the message.
        message (str): The content of the message.
        is_global (bool): If true, visible to everyone.
        target_live (bool): If true, targets the users online now (live_recipients).
        target_classrooms (list): List of classroom IDs to target.
        target_user_ids (list): List of specific user IDs to target.
        message_type (str): The type of message (default is "text").
        client_request_id (str): The id the sending client picked for this
            message. When another message of the user already has it, nothing
            is saved and the result is {"success": False, "duplicate": True}.
        reply_to_id (int): The id of the message this one replies to.

    Returns:
        dict: A dictionary containing success status, message ID,
              or error details if applicable. On success it also holds
              what a broadcast of the message needs, so the caller does not
              have to load the message again: "message" (the stored column
              values), "target_classrooms" (id and name of each classroom
              targeted) and "target_user_names" (display name of each user
              targeted).
    """
    try:
        from application.models.classroom import Classroom
        from application.models.message import message_users
        from application.services.moderation_service import is_appropriate

        user = db.session.get(User, user_id)
        if not user:
            return {"success": False, "error": "User not found"}

        # Screen every non-admin message (students and parents)
        # against the banned-words list before it is stored or broadcast.
        if user.role != 'admin' and not is_appropriate(message):
            return {
                "success": False,
                "error": "Your message contains language that isn't allowed here.",
            }

        new_message = Message(
            user_id=user_id,
            content=message,
            message_type=message_type,
            is_global=is_global,
            target_live=target_live,
            has_animated_border=user.has_animated_border,
            animated_border_speed=user.animated_border_speed,
            animated_border_color=user.animated_border_color,
            # The colour stays saved when the perk is revoked, but is not applied
            chat_font_color=(user.chat_font_color or DEFAULT_CHAT_FONT_COLOR) if user.has_chat_font else None,
            client_request_id=client_request_id,
            reply_to_id=reply_to_id,
        )

        # The users to target (the online ones and/or the listed ids) in one query,
        # as columns: a user row is all that is needed, never a loaded User
        user_filters = []
        if target_live:
            user_filters.append(live_recipients())
        if target_user_ids:
            user_filters.append(User.id.in_(target_user_ids))
        targeted_users = (
            db.session.execute(
                select(User.id, User.nickname, User._username)
                .where(or_(*user_filters))
                .order_by(User.id)
            ).all()
            if user_filters
            else []
        )

        # Every targeted classroom in one query, in the order they were asked for
        targeted_classrooms = []
        if target_classrooms:
            found = {
                c.id: c
                for c in db.session.scalars(
                    select(Classroom).where(Classroom.id.in_(target_classrooms))
                )
            }
            targeted_classrooms = [
                found[cid] for cid in dict.fromkeys(target_classrooms) if cid in found
            ]
            new_message.target_classrooms.extend(targeted_classrooms)

        db.session.add(new_message)
        # The flush assigns the id and column defaults, and writes the message row
        # the user links below refer to
        db.session.flush()
        if targeted_users:
            db.session.execute(
                message_users.insert(),
                [{"message_id": new_message.id, "user_id": row[0]} for row in targeted_users],
            )

        # Read everything the caller needs before the commit: it expires every
        # loaded row, and reading an expired row is a query each
        result = {
            "success": True,
            "message_id": new_message.id,
            "message": {
                "id": new_message.id,
                "content": new_message.content,
                "message_type": new_message.message_type,
                "created_at": new_message.created_at,
                "is_global": new_message.is_global,
                "target_live": new_message.target_live,
                "is_struck": new_message.is_struck,
                "has_animated_border": new_message.has_animated_border,
                "animated_border_speed": new_message.animated_border_speed,
                "animated_border_color": new_message.animated_border_color,
                "chat_font_color": new_message.chat_font_color,
            },
            "target_classrooms": [
                {"id": c.id, "name": c.name} for c in targeted_classrooms
            ],
            "target_user_names": [row[1] or row[2] for row in targeted_users],
        }
        db.session.commit()

        logger.info(f"Message saved with ID: {result['message_id']} for user {user_id}")
        return result

    except IntegrityError:
        db.session.rollback()
        # The same message, sent twice at once: the other send stored it first
        if client_request_id and db.session.scalar(
            select(Message.id).where(
                Message.user_id == user_id,
                Message.client_request_id == client_request_id,
            )
        ):
            return {"success": False, "duplicate": True}
        logger.exception("Error saving message to database")
        return {"success": False, "error": "Failed to save message"}

    except Exception:
        logger.exception("Error saving message to database")
        db.session.rollback()
        return {"success": False, "error": "Failed to save message"}
