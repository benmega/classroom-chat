import logging

from application.constants import SQLITE_MAX_INT
from application.decorators.login_required import require_login
from application.extensions import db
from application.models.message import Message
from application.models.user import User
from application.services.reply_service import quotes_for
from application.utilities.db_helpers import live_recipients
from application.utilities.helper_functions import to_utc_iso, utcnow_naive
from flask import Blueprint, g, jsonify, request
from sqlalchemy import select, union
from sqlalchemy.orm import selectinload

logger = logging.getLogger(__name__)

message = Blueprint("message", __name__)

# A page of the feed is never larger than this, whatever ?limit= asks for
MAX_FEED_LIMIT = 100
# The unread badge counts within the newest messages only, as it always did (the layout
# used to fetch the latest 50 messages just to count them)
UNREAD_WINDOW = 50


def _visible_message_ids(user, classroom_id, before_id, limit):
    """Ids of the newest `limit` live messages `user` may see, newest first.

    Only ids are selected here, so the full models are fetched just for the page
    that is returned (get_feed) or not at all (get_unread_count).
    """
    from application.models.message import message_classrooms, message_users

    # Admin gets everything, UNLESS a classroom_id is specified
    if user.role == 'admin' and not classroom_id:
        query = db.session.query(Message.id).filter(Message.deleted_at.is_(None))
        if before_id:
            query = query.filter(Message.id < before_id)
        return [row[0] for row in query.order_by(Message.id.desc()).limit(limit)]

    user_classroom_ids = [classroom_id] if classroom_id else [c.id for c in user.classrooms]

    # Use UNION to avoid massive table scan with OR + EXISTS
    base_query = db.session.query(Message.id).filter(
        Message.deleted_at.is_(None)
    )
    if before_id:
        base_query = base_query.filter(Message.id < before_id)

    q1 = base_query.filter(Message.is_global.is_(True))

    queries = [q1]

    if not classroom_id:
        # If a specific classroom filter is NOT applied, include direct messages
        q2 = base_query.filter(Message.user_id == user.id)
        q3 = base_query.join(
            message_users, Message.id == message_users.c.message_id
        ).filter(message_users.c.user_id == user.id)
        queries.extend([q2, q3])

    if user_classroom_ids:
        q4 = base_query.join(
            message_classrooms, Message.id == message_classrooms.c.message_id
        ).filter(message_classrooms.c.classroom_id.in_(user_classroom_ids))
        queries.append(q4)

    # Each branch keeps only its own newest `limit` ids, so no branch scans its whole set
    # before the outer LIMIT; the union of those can still hold the overall newest `limit`.
    branches = [
        select(q.order_by(Message.id.desc()).limit(limit).subquery().c.id)
        for q in queries
    ]
    merged = union(*branches).subquery()
    rows = db.session.execute(
        select(merged.c.id).order_by(merged.c.id.desc()).limit(limit)
    )
    return [row[0] for row in rows]


@message.route("/api/feed", methods=["GET"])
@require_login
def get_feed():
    try:
        user = g.get("user")
        if not user:
            return jsonify({"success": False, "error": "User not logged in"}), 401

        if getattr(user, "role", None) == "parent":
            return jsonify({"success": False, "error": "Forbidden: Parents cannot access chat feed"}), 403

        limit = max(1, min(request.args.get("limit", 50, type=int), MAX_FEED_LIMIT))
        before_id = request.args.get("before_id", type=int)
        if before_id is not None:
            before_id = max(-SQLITE_MAX_INT, min(before_id, SQLITE_MAX_INT))
        classroom_id = request.args.get("classroom_id", type=str)

        if (
            classroom_id
            and user.role != "admin"
            and classroom_id not in {c.id for c in user.classrooms}
        ):
            return jsonify({"success": False, "error": "Forbidden: You are not in this classroom"}), 403

        message_ids = _visible_message_ids(user, classroom_id, before_id, limit)

        if message_ids:
            # Fetch full models only for the matched IDs, with their authors in one query
            messages = (
                Message.query.options(selectinload(Message.user))
                .filter(Message.id.in_(message_ids))
                .order_by(Message.id.desc())
                .all()
            )
        else:
            messages = []

        quotes = quotes_for(msg.reply_to_id for msg in messages)

        message_data = []
        for msg in messages:
            msg_dict = {
                "id": msg.id,
                "user_id": msg.user_id,
                "user_name": msg.user.nickname
                if msg.user and msg.user.nickname
                else (msg.user.username if msg.user else "Unknown"),
                "slug": msg.user.slug if msg.user else None,
                "user_profile_pic": msg.user.profile_picture if msg.user else None,
                "content": msg.content,
                "message_type": msg.message_type,
                "created_at": to_utc_iso(msg.created_at),
                "is_global": msg.is_global,
                "target_live": msg.target_live,
                "target_classrooms": [c.name for c in msg.target_classrooms]
                if msg.target_classrooms
                else [],
                "target_classroom_ids": [c.id for c in msg.target_classrooms]
                if msg.target_classrooms
                else [],
                "target_users": [(u.nickname or u.username) for u in msg.target_users]
                if msg.target_users
                else [],
                "is_struck": msg.is_struck,
                "has_animated_border": msg.has_animated_border,
                "animated_border_speed": msg.animated_border_speed,
                "animated_border_color": msg.animated_border_color,
                "chat_font_color": msg.chat_font_color,
                "reply_to": quotes.get(msg.reply_to_id),
            }
            message_data.append(msg_dict)

        return jsonify({"success": True, "messages": message_data})

    except Exception as e:
        logger.exception(f"Error fetching feed: {e}")
        return jsonify({"success": False, "error": "Internal server error"}), 500


@message.route("/api/unread-count", methods=["GET"])
@require_login
def get_unread_count():
    """Unread badge for the layout, without shipping the messages themselves.

    Counts the messages newer than `last_read_id` among the newest UNREAD_WINDOW
    that /api/feed would show, and reports the newest visible id so a client with
    no read marker yet can start from it.
    """
    try:
        user = g.get("user")
        if not user:
            return jsonify({"success": False, "error": "User not logged in"}), 401

        if getattr(user, "role", None) == "parent":
            return jsonify({"success": False, "error": "Forbidden: Parents cannot access chat feed"}), 403

        last_read_id = request.args.get("last_read_id", type=int)

        message_ids = _visible_message_ids(user, None, None, UNREAD_WINDOW)

        count = (
            0
            if last_read_id is None
            else sum(1 for message_id in message_ids if message_id > last_read_id)
        )
        return jsonify(
            {
                "success": True,
                "count": count,
                "latest_id": message_ids[0] if message_ids else None,
            }
        )

    except Exception as e:
        logger.exception(f"Error counting unread messages: {e}")
        return jsonify({"success": False, "error": "Internal server error"}), 500


@message.route("/api/me/context", methods=["GET"])
@require_login
def get_me_context():
    try:
        user = g.get("user")
        if not user:
            return jsonify({"success": False, "error": "User not logged in"}), 401

        if user.role == 'admin':
            from application.models.classroom import Classroom

            classrooms = Classroom.query.all()
            for c in classrooms:
                c.check_sandbox_expiry()
            # Read the rows before committing: a commit expires them, and reading
            # an expired row costs one query per classroom
            classroom_data = [
                {
                    "id": c.id,
                    "name": c.name,
                    "sandbox_active": bool(c.sandbox_active),
                }
                for c in classrooms
            ]
            db.session.commit()
            # The picker only needs three columns: no full User rows
            user_data = [
                {"id": uid, "username": username, "nickname": nickname}
                for uid, username, nickname in db.session.query(
                    User.id, User._username, User.nickname
                )
                .filter(~User.role.in_(("parent", "observer")))
                .order_by(User._username)
            ]
        else:
            classrooms = user.classrooms
            for c in classrooms:
                c.check_sandbox_expiry()
            classroom_data = [
                {
                    "id": c.id,
                    "name": c.name,
                    "sandbox_active": bool(c.sandbox_active),
                }
                for c in classrooms
            ]
            db.session.commit()
            user_data = []

        return jsonify(
            {"success": True, "classrooms": classroom_data, "users": user_data}
        )
    except Exception as e:
        logger.exception(f"Error fetching context: {e}")
        return jsonify({"success": False, "error": "Internal server error"}), 500


def _audience_rooms(msg):
    """The socket rooms ``msg`` was delivered to (see the send handler in socket_events)."""
    from application.constants import GLOBAL_CLASSROOM_ID

    if msg.is_global:
        return [f"classroom:{GLOBAL_CLASSROOM_ID}"]
    rooms = {f"classroom:{c.id}" for c in msg.target_classrooms}
    rooms.add(f"user:{msg.user_id}")
    rooms.update(f"user:{u.id}" for u in msg.target_users)
    if msg.target_live:
        online_ids = db.session.scalars(select(User.id).where(live_recipients())).all()
        rooms.update(f"user:{uid}" for uid in online_ids)
    return sorted(rooms)


@message.route("/delete_message/<int:message_id>", methods=["DELETE"])
@require_login
def delete_message(message_id):
    """Admin or author endpoint to strike/delete a message."""
    user = g.get("user")
    if not user:
        return jsonify({"error": "Forbidden: Login required"}), 401

    try:
        msg = db.session.get(Message, message_id)
        if not msg:
            return jsonify({"error": "Message not found"}), 404

        if user.role != 'admin' and msg.user_id != user.id:
            return jsonify(
                {"error": "Forbidden: Admin access or message author required"}
            ), 403

        # Read before the commit expires the row
        rooms = _audience_rooms(msg)
        message_id = msg.id

        msg.is_struck = True
        msg.deleted_at = utcnow_naive()
        db.session.commit()

        from application.extensions import socketio

        for room in rooms:
            socketio.emit("message_deleted", {"message_id": message_id}, room=room)

        return jsonify({"success": True})
    except Exception as e:
        logger.exception(f"Error deleting message: {e}")
        return jsonify({"success": False, "error": "Internal server error"}), 500
