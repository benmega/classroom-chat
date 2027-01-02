import math
import re

from application.constants import ADMIN_MAX_PER_PAGE, RESERVED_CLASSROOM_IDS
from application.decorators.admin_required import admin_only
from application.decorators.api_response import api_response
from application.extensions import db
from application.models.challenge_log import ChallengeLog
from application.models.store_item import PERK_FLAGS, StoreItem
from application.models.user import PRONOUN_FORMS, User, save_new_user
from application.models.user_item_purchase import UserItemPurchase
from application.services.push import no_news
from application.utilities.db_helpers import (
    get_canonical_course_slug,
    log_user_removal,
    other_admin_exists,
    user_removal_refusal,
)
from application.utilities.helper_functions import to_utc_iso, utcnow_naive
from flask import current_app, jsonify, request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from .blueprint import admin_bp

# Per-request ceilings on admin-entered amounts. They guard against typos and
# NaN/inf input (which would poison a stored balance), not against large balances.
MAX_ADMIN_ADJUSTMENT = 10_000
MAX_INITIAL_DUCKS = 10_000


@admin_bp.route("/student_activity", methods=["GET"])
@admin_only
@api_response
def student_activity():
    is_online = request.args.get("is_online", "false").lower() == "true"

    query = User.query.filter_by(role="student")
    if is_online:
        query = query.filter_by(is_online=True)

    students = query.all()

    # We can use to_dict_summary or a custom lightweight dict
    # We don't precompute counts here to keep it fast for this specific view
    return {
        "students": [
            {
                "id": u.id,
                "username": u.username,
                "nickname": u.nickname,
                "profile_picture_url": (
                    f"/user/profile_pictures/{u.profile_picture}"
                    if u.profile_picture
                    else "/static/images/Default_pfp.jpg"
                ),
                "slug": u.slug,
                "is_online": u.is_online,
                "current_activity": u.current_activity,
                "last_activity_time": to_utc_iso(u.last_activity_time),
            }
            for u in students
        ]
    }


@admin_bp.route("/pending_users", methods=["GET"])
@admin_only
@api_response
def pending_users():
    pending = (
        User.query.options(selectinload(User.projects))
        .filter_by(is_approved=False)
        .filter(User.role != 'admin')
        .all()
    )

    return {"users": User.to_dict_summaries(pending)}


@admin_bp.route("/approve_user/<int:user_id>", methods=["POST"])
@admin_only
@api_response
def approve_user(user_id):
    user_obj = db.get_or_404(User, user_id)
    user_obj.is_approved = True
    db.session.commit()
    return {"message": f"User {user_obj.username} approved successfully."}


@admin_bp.route("/reject_user/<int:user_id>", methods=["POST"])
@admin_only
@api_response
def reject_user(user_id):
    user_obj = db.get_or_404(User, user_id)
    refusal = user_removal_refusal(user_obj)
    if refusal:
        return {"error": refusal}, 403
    username = user_obj.username
    role = user_obj.role
    db.session.delete(user_obj)
    db.session.commit()
    log_user_removal("reject_user", user_id, username, role)
    # An open socket would go on receiving the chat of their classes
    from application.socket_events import disconnect_user_sockets

    disconnect_user_sockets(user_id)
    return {"message": f"User {username} rejected and removed."}


@admin_bp.route("/user/<int:user_id>/toggle-chat", methods=["POST"])
@admin_only
@api_response
def toggle_user_chat(user_id):
    user_obj = db.get_or_404(User, user_id)
    # Treat NULL as True (chat enabled) — getattr fallback does NOT work on
    # SQLAlchemy columns because the attribute always exists (value is just None).
    current_status = user_obj.can_chat if user_obj.can_chat is not None else True
    user_obj.can_chat = not current_status
    db.session.commit()

    status_str = "unmuted" if user_obj.can_chat else "muted"
    return {
        "message": f"User {user_obj.username} has been {status_str}.",
        "can_chat": user_obj.can_chat,
    }


@admin_bp.route("/users", methods=["GET"])
@admin_only
def get_users():
    page = request.args.get("page", 1, type=int)
    per_page = min(max(request.args.get("per_page", 50, type=int), 1), ADMIN_MAX_PER_PAGE)
    search = request.args.get("search", "", type=str)

    from application.models.challenge_log import ChallengeLog
    from sqlalchemy import func

    query = User.query
    if search:
        query = query.filter(
            db.or_(
                User._username.ilike(f"%{search}%"), User.nickname.ilike(f"%{search}%")
            )
        )
    role = request.args.get("role", "", type=str)
    if role:
        query = query.filter_by(role=role)

    online_count = query.filter(User.is_online.is_(True)).count()
    admin_count = query.filter(User.role == 'admin').count()
    pending_count = query.filter(
        User.is_approved.is_(False), User.role != 'admin'
    ).count()

    # ── Excel-style column filters ──────────────────────────
    status_param = request.args.get("status", "", type=str)
    if status_param:
        statuses = {v.strip() for v in status_param.split(",") if v.strip()}
        bool_values = []
        if "active" in statuses:
            bool_values.append(True)
        if "offline" in statuses:
            bool_values.append(False)
        query = query.filter(User.is_online.in_(bool_values)) if bool_values else query.filter(db.false())

    account_types_param = request.args.get("account_types", "", type=str)
    if account_types_param:
        types = {v.strip() for v in account_types_param.split(",") if v.strip()}
        query = query.filter(User.role.in_(types)) if types else query.filter(db.false())

    # ── Sorting ──────────────────────────────────────────────
    sort_by = request.args.get("sort_by", "", type=str)
    sort_dir = request.args.get("sort_dir", "asc", type=str)
    descending = sort_dir == "desc"

    sort_columns = {
        "name": db.func.lower(db.func.coalesce(User.nickname, User._username)),
        "role": User.role,
        "duck_balance": User.duck_balance,
        "packets": User.packets,
        "is_online": User.is_online,
    }

    if sort_by in sort_columns:
        column = sort_columns[sort_by]
        query = query.order_by(column.desc() if descending else column.asc(), User.id.desc())
    else:
        query = query.order_by(
            User.is_approved.asc(),
            User.last_activity_time.desc().nullslast(),
            User.id.desc(),
        )

    pagination = query.options(selectinload(User.projects)).paginate(
        page=page, per_page=per_page, error_out=False
    )
    users = pagination.items
    user_ids = [u.id for u in users]

    # Fetch levels completed today (UTC day start to match log timestamps)
    from datetime import datetime, time

    today_start = datetime.combine(utcnow_naive().date(), time.min)

    today_counts = (
        db.session.query(ChallengeLog.user_id, func.count(ChallengeLog.id))
        .filter(ChallengeLog.user_id.in_(user_ids))
        .filter(ChallengeLog.timestamp >= today_start)
        .group_by(ChallengeLog.user_id)
        .all()
    )
    levels_today_map = dict(today_counts)

    user_data = User.to_dict_summaries(users)
    for d in user_data:
        d["levels_today"] = levels_today_map.get(d["id"], 0)

    return jsonify(
        {
            "users": user_data,
            "total": pagination.total,
            "pages": pagination.pages,
            "current_page": pagination.page,
            "per_page": per_page,
            "stats": {
                "online": online_count,
                "admins": admin_count,
                "pending": pending_count,
            },
        }
    )


@admin_bp.route("/reset_password", methods=["POST"])
@admin_only
def reset_password():
    # Accept JSON or form posts; a missing/null/garbage body falls through to the 400 below.
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = request.form
    username = str(data.get("username") or "").strip().lower()
    new_password = data.get("new_password")

    if not username or not new_password:
        return (
            jsonify(
                {"success": False, "message": "Username and new password required"}
            ),
            400,
        )

    user = User.query.filter_by(username=username).first()
    if not user:
        return jsonify({"success": False, "message": "User not found"}), 404

    if user.role == 'admin':
        return jsonify(
            {"success": False, "message": "Cannot reset password of another admin"}
        ), 403

    user.set_password(new_password)
    db.session.commit()
    return jsonify({"success": True, "message": f"Password reset for {username}"})


@admin_bp.route("/create_user", methods=["POST"])
@admin_only
def create_user():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = request.form

    username = data.get("username") or ""
    password = data.get("password") or ""
    role = data.get("role") or "student"
    if not all(isinstance(value, str) for value in (username, password, role)):
        return jsonify(success=False, message="Username, password, and role must be text"), 400
    username = username.strip().lower()
    role = role.strip().lower()

    if role not in {"student", "parent", "observer", "admin"}:
        return (
            jsonify(
                success=False,
                message="Invalid role. Must be student, parent, observer, or admin",
            ),
            400,
        )

    raw_ducks = data.get("ducks")
    if raw_ducks is None or raw_ducks == "":
        ducks = 0
    else:
        try:
            ducks = int(raw_ducks)
        except (ValueError, TypeError, OverflowError):
            return (
                jsonify(
                    success=False,
                    message="Username, password, and non-negative ducks required",
                ),
                400,
            )

    if not username or not password or ducks < 0:
        return (
            jsonify(
                success=False,
                message="Username, password, and non-negative ducks required",
            ),
            400,
        )

    if ducks > MAX_INITIAL_DUCKS:
        return (
            jsonify(
                success=False,
                message=f"Initial ducks must be between 0 and {MAX_INITIAL_DUCKS}",
            ),
            400,
        )

    if not re.fullmatch(r"[a-z0-9_]{3,30}", username):
        return (
            jsonify(
                success=False,
                message="Username must be 3-30 chars: lowercase letters, numbers, or underscores only",
            ),
            400,
        )

    if User.query.filter_by(username=username).first():
        return jsonify(success=False, message="Username already exists"), 409

    try:
        new_user = User(username=username, role=role, is_approved=True)
        new_user.set_password(password)
        save_new_user(new_user, commit=False)  # Flush to get the user ID
        if ducks > 0 and role == "student":
            new_user.add_ducks(ducks, reason="Initial Balance")
        db.session.commit()
        granted = ducks if role == "student" else 0
        return jsonify(
            success=True, message=f"User '{username}' created with {granted} ducks"
        )
    except IntegrityError:
        # Another request took the name between the check above and the commit
        db.session.rollback()
        current_app.logger.exception("create_user hit a constraint: %s", username)
        return jsonify(success=False, message="Username already exists"), 409
    except Exception:
        db.session.rollback()
        current_app.logger.exception("create_user failed: %s", username)
        return jsonify(success=False, message="Internal server error"), 500


@admin_bp.route("/remove_user", methods=["POST"])
@admin_only
def remove_user():
    username = request.form.get("username", "").strip().lower()
    if not username:
        return jsonify(success=False, message="Username is required"), 400

    user = User.query.filter_by(username=username).first()
    if not user:
        return jsonify(success=False, message="User not found"), 404

    refusal = user_removal_refusal(user)
    if refusal:
        return jsonify(success=False, message=refusal), 403

    try:
        user_id, role = user.id, user.role
        db.session.delete(user)
        db.session.commit()
        log_user_removal("remove_user", user_id, username, role)
        # As in reject_user
        from application.socket_events import disconnect_user_sockets

        disconnect_user_sockets(user_id)
        return jsonify(success=True, message=f"User '{username}' removed successfully")
    except IntegrityError:
        db.session.rollback()
        current_app.logger.exception("remove_user blocked by related records: %s", username)
        return (
            jsonify(
                success=False,
                message="User has related records that prevent deletion",
            ),
            409,
        )
    except Exception:
        db.session.rollback()
        current_app.logger.exception("remove_user failed: %s", username)
        return jsonify(success=False, message="Internal server error"), 500


def _amount_error(amount):
    """Return a message when an admin-entered amount is unusable, else None."""
    if not math.isfinite(amount):
        return "Amount must be a finite number"
    if abs(amount) > MAX_ADMIN_ADJUSTMENT:
        return f"Amount must be between -{MAX_ADMIN_ADJUSTMENT} and {MAX_ADMIN_ADJUSTMENT}"
    return None


@admin_bp.route("/adjust_ducks", methods=["POST"])
@admin_only
def adjust_ducks():
    username = request.form.get("username", "").strip().lower()
    amount = request.form.get("amount", type=float)

    if not username or amount is None:
        return (
            jsonify({"success": False, "message": "Username and amount required"}),
            400,
        )

    error = _amount_error(amount)
    if error:
        return jsonify({"success": False, "message": error}), 400

    user = User.query.filter_by(username=username).first()
    if user:
        try:
            if not user.add_ducks(amount, reason="Admin Adjustment"):
                db.session.rollback()
                return (
                    jsonify(
                        {
                            "success": False,
                            "message": "Parents and observers do not hold ducks.",
                        }
                    ),
                    400,
                )
            db.session.commit()
        except Exception:
            db.session.rollback()
            current_app.logger.exception("adjust_ducks failed: %s", username)
            return jsonify({"success": False, "message": "Internal server error"}), 500
        return jsonify(
            {"success": True, "message": f"Updated {username}'s ducks by {amount}."}
        )
    else:
        return (
            jsonify({"success": False, "message": f"User '{username}' not found."}),
            404,
        )


@admin_bp.route("/adjust_packets", methods=["POST"])
@admin_only
def adjust_packets():
    username = request.form.get("username", "").strip().lower()
    amount = request.form.get("amount", type=float)

    if not username or amount is None:
        return (
            jsonify({"success": False, "message": "Username and amount required"}),
            400,
        )

    error = _amount_error(amount)
    if error:
        return jsonify({"success": False, "message": error}), 400

    user = User.query.filter_by(username=username).first()
    if user:
        try:
            user.add_packets(amount, reason="Admin Adjustment")
            db.session.commit()
        except Exception:
            db.session.rollback()
            current_app.logger.exception("adjust_packets failed: %s", username)
            return jsonify({"success": False, "message": "Internal server error"}), 500
        return jsonify(
            {"success": True, "message": f"Updated {username}'s packets by {amount}."}
        )
    else:
        return (
            jsonify({"success": False, "message": f"User '{username}' not found."}),
            404,
        )


@admin_bp.route("/parents/<int:parent_id>/children", methods=["GET"])
@admin_only
def get_parent_children(parent_id):
    parent = db.session.get(User, parent_id)
    if not parent or parent.role != "parent":
        return jsonify({"success": False, "message": "Parent not found"}), 404

    children = [
        {
            "id": child.id,
            "username": child.username,
            "nickname": child.nickname,
            "profile_picture": child.profile_picture,
        }
        for child in parent.children
    ]
    return jsonify({"success": True, "children": children})


@admin_bp.route("/parents/<int:parent_id>/link/<int:student_id>", methods=["POST"])
@admin_only
def link_parent_child(parent_id, student_id):
    parent = db.session.get(User, parent_id)
    student = db.session.get(User, student_id)

    if not parent or parent.role != "parent":
        return jsonify({"success": False, "message": "Parent not found"}), 404
    if not student or student.role != "student":
        return jsonify({"success": False, "message": "Student not found"}), 404

    if student not in parent.children:
        parent.children.append(student)
        db.session.commit()
        return jsonify(
            {
                "success": True,
                "message": f"Linked {student.username} to {parent.username}",
            }
        )
    return jsonify({"success": True, "message": "Already linked"})


@admin_bp.route("/parents/<int:parent_id>/unlink/<int:student_id>", methods=["POST"])
@admin_only
def unlink_parent_child(parent_id, student_id):
    parent = db.session.get(User, parent_id)
    student = db.session.get(User, student_id)

    if not parent or parent.role != "parent":
        return jsonify({"success": False, "message": "Parent not found"}), 404
    if not student or student.role != "student":
        return jsonify({"success": False, "message": "Student not found"}), 404

    if student in parent.children:
        parent.children.remove(student)
        parent.parent_devices.clear()
        db.session.commit()
        return jsonify(
            {
                "success": True,
                "message": f"Unlinked {student.username} from {parent.username}",
            }
        )
    return jsonify({"success": True, "message": "Not linked"})


@admin_bp.route("/user/<int:user_id>/connection_card", methods=["GET"])
@admin_only
@api_response
def get_connection_card(user_id):
    student = db.session.get(User, user_id)
    if not student:
        return "Student not found.", 404

    code = student.get_connection_code()
    return {
        "connection_code": code,
        "student_id": student.id,
        "username": student.username,
        "nickname": student.nickname,
    }


@admin_bp.route("/classrooms", methods=["GET"])
@admin_only
@api_response
def get_classrooms_list():
    from application.models.classroom import Classroom

    classrooms = (
        Classroom.query.filter(Classroom.id.notin_(RESERVED_CLASSROOM_IDS))
        .order_by(Classroom.name)
        .all()
    )
    return {"classrooms": Classroom.to_dicts(classrooms)}


@admin_bp.route("/classrooms/<classroom_id>/connection_cards", methods=["GET"])
@admin_only
@api_response
def get_classroom_connection_cards(classroom_id):
    from application.models.classroom import Classroom

    if classroom_id == "all":
        students = User.query.filter_by(role="student").all()
        classroom_name = "All Students"
    else:
        classroom = db.session.get(Classroom, classroom_id)
        if not classroom:
            return "Classroom not found.", 404
        students = [u for u in classroom.users if u.role == "student"]
        classroom_name = classroom.name

    cards = []
    for student in students:
        code = student.get_connection_code()
        cards.append(
            {
                "id": student.id,
                "username": student.username,
                "nickname": student.nickname,
                "connection_code": code,
            }
        )

    # Sort students by nickname or username for easier distribution
    cards.sort(key=lambda x: (x["nickname"] or x["username"]).lower())

    return {"classroom_name": classroom_name, "cards": cards}


def _perk_refunds(user_id):
    """{perk flag: packets a revoke can give back} for the perks the user bought.

    The price paid is not recorded, so this is the item's price today. A perk an
    admin granted has no purchase and is not listed.
    """
    rows = (
        db.session.query(StoreItem.perk_key, StoreItem.base_price)
        .join(UserItemPurchase, UserItemPurchase.item_id == StoreItem.id)
        .filter(UserItemPurchase.user_id == user_id)
        .all()
    )
    return {PERK_FLAGS[key]: price for key, price in rows if key in PERK_FLAGS}


def _remove_perk_purchase(user_obj, perk_key, refund):
    """Drop the purchase behind a revoked perk, refunding its packets if asked."""
    item = StoreItem.query.filter_by(perk_key=perk_key).first()
    if item is None:
        return
    removed = UserItemPurchase.query.filter_by(
        user_id=user_obj.id, item_id=item.id
    ).delete()
    # Only the request that removed the row refunds it, so it is paid back once.
    if removed and refund:
        user_obj.add_packets(item.base_price, reason=f"Refund: {item.name}")


def _most_recent_challenge(user_id):
    """(course slug, challenge name) of the student's last completed challenge.

    ChallengeLog rows are only ever written at challenge-completion time (the
    claim endpoint, admin bulk-pass), so the newest row by timestamp is that
    challenge and its course_id tells which course it belongs to.
    """
    log = (
        ChallengeLog.query.filter(
            ChallengeLog.user_id == user_id, ChallengeLog.course_id.isnot(None)
        )
        .order_by(ChallengeLog.timestamp.desc())
        .first()
    )
    if not log:
        return None, None

    from application.models.challenge import Challenge

    challenge = Challenge.query.filter_by(slug=log.challenge_slug).first()
    return (
        get_canonical_course_slug(log.course_id),
        challenge.name if challenge else log.challenge_slug,
    )


def _admin_user_payload(user_obj):
    """The user as the admin dashboard reads it, the same for a load and a save.

    The page replaces its user with the save response and sends the whole edit
    form back, so a field missing here is lost on screen or wiped by the next save.
    """
    d = user_obj.to_dict()
    for field in ["password_hash", "salt", "ip_address"]:
        d.pop(field, None)
    # Admin only: to_dict() is also what other people are shown
    d["email"] = user_obj.email
    d["pronouns"] = user_obj.pronouns
    d["perk_refunds"] = _perk_refunds(user_obj.id)
    (
        d["most_recently_completed_challenge_course"],
        d["most_recently_completed_challenge_name"],
    ) = _most_recent_challenge(user_obj.id)
    return d


@admin_bp.route("/user/<int:user_id>", methods=["GET"])
@admin_only
def get_user_details(user_id):

    user = db.session.get(User, user_id)
    if not user:
        return jsonify({"error": "User not found"}), 404

    return jsonify({"user": _admin_user_payload(user)})


@admin_bp.route("/user/<int:user_id>", methods=["PUT", "POST"])
@admin_only
@api_response
def update_user_details(user_id):
    user_obj = db.session.get(User, user_id)
    if not user_obj:
        return {"error": "User not found"}, 404

    previous_role = user_obj.role
    data = request.get_json(silent=True) or request.form.to_dict()

    if "pronouns" in data:
        pronouns = data["pronouns"] or None
        if pronouns is not None and pronouns not in list(PRONOUN_FORMS):
            return {
                "error": f"Pronouns must be one of: {', '.join(PRONOUN_FORMS)}, or blank"
            }, 400
        user_obj.pronouns = pronouns

    if data.get("username"):
        new_username = str(data["username"]).strip().lower()
        if new_username != user_obj.username:
            if not re.fullmatch(r"[a-z0-9_]{3,30}", new_username):
                return {
                    "error": "Username must be 3-30 chars: lowercase letters, numbers, or underscores only"
                }, 400
            existing = User.query.filter_by(_username=new_username).first()
            if existing and existing.id != user_obj.id:
                return {"error": f"Username '{new_username}' is already taken"}, 409
            user_obj.username = new_username

    if "nickname" in data:
        new_nick = str(data["nickname"]).strip() if data["nickname"] is not None else ""
        old_nickname = user_obj.nickname
        user_obj.nickname = new_nick if new_nick else user_obj.username
        if user_obj.nickname != old_nickname or not user_obj.slug:
            user_obj.slug = user_obj.generate_slug()

    if data.get("active_track"):
        user_obj.active_track = str(data["active_track"]).strip()

    if "bio" in data:
        user_obj.bio = str(data["bio"]) if data["bio"] is not None else None

    if "email" in data:
        user_obj.email = str(data["email"]).strip() if data["email"] else None

    if "role" in data and data["role"] in ["student", "parent", "observer"]:
        user_obj.role = data["role"]

    if "is_admin" in data:
        val = data["is_admin"]
        is_admin_val = val if isinstance(val, bool) else (str(val).lower() == "true")
        if is_admin_val:
            user_obj.role = "admin"
        elif user_obj.role == "admin":
            # Demoting from admin — fall back to student
            user_obj.role = "student"

    if "is_approved" in data:
        val = data["is_approved"]
        user_obj.is_approved = (
            val if isinstance(val, bool) else (str(val).lower() == "true")
        )

    if "can_chat" in data:
        val = data["can_chat"]
        user_obj.can_chat = (
            val if isinstance(val, bool) else (str(val).lower() == "true")
        )

    if data.get("profile_picture"):
        user_obj.profile_picture = str(data["profile_picture"]).strip()

    perk_fields = [
        "has_chat_font",
        "chat_font_color",
        "has_animated_border",
        "animated_border_speed",
        "has_auto_bitshift",
        "has_custom_wallpaper",
        "profile_wallpaper",
        "has_auto_claimer",
        "has_double_duck",
    ]
    for perk in perk_fields:
        if perk in data:
            val = data[perk]
            if perk.startswith("has_"):
                bool_val = (
                    val if isinstance(val, bool) else (str(val).lower() == "true")
                )
                setattr(user_obj, perk, bool_val)
            else:
                setattr(user_obj, perk, str(val) if val is not None else None)

    import sqlalchemy.exc

    if (
        previous_role == "admin"
        and user_obj.role != "admin"
        and not other_admin_exists(user_obj.id)
    ):
        db.session.rollback()
        return {"error": "Cannot remove the role from the last admin"}, 409

    refund_value = data.get("refund_packets")
    refund = str(refund_value).lower() == "true"

    try:
        for perk_key, flag in PERK_FLAGS.items():
            if flag in data and not getattr(user_obj, flag):
                _remove_perk_purchase(user_obj, perk_key, refund)
        db.session.commit()
        if user_obj.role != previous_role:
            # Promoted/demoted: their open sockets gain or lose the admin rooms
            from application.socket_events import sync_user_rooms

            sync_user_rooms(user_obj.id)
        return {
            "message": f"Updated profile for @{user_obj.username}",
            "user": _admin_user_payload(user_obj),
        }
    except sqlalchemy.exc.IntegrityError:
        db.session.rollback()
        return {"error": "Database integrity error updating user fields"}, 409


@admin_bp.route("/students/<int:student_id>/parents", methods=["GET"])
@admin_only
def get_student_parents(student_id):
    student = db.session.get(User, student_id)
    if not student or student.role != "student":
        return jsonify({"success": False, "message": "Student not found"}), 404

    parents = [
        {
            "id": parent.id,
            "username": parent.username,
            "nickname": parent.nickname,
            "profile_picture": parent.profile_picture,
        }
        for parent in student.parents
    ]
    return jsonify({"success": True, "parents": parents})


@admin_bp.route("/parents/connections", methods=["GET"])
@admin_only
def get_parent_child_connections():
    parents = (
        User.query.options(selectinload(User.children)).filter_by(role="parent").all()
    )
    connections = []
    for parent in parents:
        for child in parent.children:
            connections.append(
                {
                    "parent": {
                        "id": parent.id,
                        "username": parent.username,
                        "nickname": parent.nickname,
                        "profile_picture": parent.profile_picture,
                    },
                    "student": {
                        "id": child.id,
                        "username": child.username,
                        "nickname": child.nickname,
                        "profile_picture": child.profile_picture,
                    },
                }
            )
    return jsonify({"success": True, "connections": connections})


@admin_bp.route("/classrooms/<classroom_id>", methods=["GET"])
@admin_only
def get_classroom_details(classroom_id):
    from application.models.classroom import Classroom

    classroom = db.session.get(Classroom, classroom_id)
    if not classroom:
        return jsonify({"error": "Classroom not found"}), 404

    # Convert users (roster)
    students = [
        {
            "id": u.id,
            "username": u.username,
            "nickname": u.nickname,
            "profile_picture": u.profile_picture,
            "is_online": u.is_online,
        }
        for u in classroom.users
        if u.role == "student"
    ]

    # Convert course assignments
    course_assignments = [
        {
            "id": assignment.id,
            "course_id": assignment.course_id,
            "course_name": assignment.course.name if assignment.course else None,
            "created_at": to_utc_iso(assignment.created_at),
        }
        for assignment in classroom.course_assignments
    ]

    classroom.check_sandbox_expiry()
    db.session.commit()

    return jsonify(
        {
            "classroom": {
                "id": classroom.id,
                "name": classroom.name,
                "language": classroom.language,
                "created_at": to_utc_iso(classroom.created_at),
                "students": students,
                "course_assignments": course_assignments,
                "sandbox_active": bool(classroom.sandbox_active),
                "sandbox_activated_at": to_utc_iso(classroom.sandbox_activated_at),
            }
        }
    )


@admin_bp.route("/classrooms/<classroom_id>/join-code", methods=["GET"])
@admin_only
@api_response
def get_classroom_join_code(classroom_id):
    """Returns the classroom's join code, generating one if it doesn't exist yet."""
    from application.models.classroom import Classroom
    from application.utilities.spa import frontend_url

    classroom = db.session.get(Classroom, classroom_id)
    if not classroom:
        return "Classroom not found.", 404
    code = classroom.get_join_code()
    return {"join_code": code, "join_url": frontend_url(f"join-class?code={code}")}


@admin_bp.route("/classrooms/<classroom_id>/join-code/regenerate", methods=["POST"])
@admin_only
@api_response
def regenerate_classroom_join_code(classroom_id):
    """Generates a new join code for the classroom, invalidating the old one."""
    from application.models.classroom import Classroom
    from application.utilities.spa import frontend_url

    classroom = db.session.get(Classroom, classroom_id)
    if not classroom:
        return "Classroom not found.", 404
    classroom.join_code = classroom.generate_join_code()
    db.session.commit()
    return {
        "join_code": classroom.join_code,
        "join_url": frontend_url(f"join-class?code={classroom.join_code}"),
    }


@admin_bp.route("/classrooms/<classroom_id>", methods=["PUT"])
@admin_only
def update_classroom(classroom_id):
    from application.models.classroom import Classroom

    if classroom_id in RESERVED_CLASSROOM_IDS:
        return jsonify({"error": "Reserved classroom cannot be changed"}), 403

    classroom = db.session.get(Classroom, classroom_id)
    if not classroom:
        return jsonify({"error": "Classroom not found"}), 404

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    changes = {}
    for field, limit in (("name", 255), ("language", 64)):
        if field not in data:
            continue
        value = data[field]
        value = value.strip() if isinstance(value, str) else ""
        if not value or len(value) > limit:
            return jsonify({"error": f"{field} must be 1-{limit} characters"}), 400
        changes[field] = value
    for field, value in changes.items():
        setattr(classroom, field, value)

    db.session.commit()
    return jsonify({"success": True, "message": "Classroom updated successfully"})


@admin_bp.route("/classrooms/<classroom_id>", methods=["DELETE"])
@admin_only
def delete_classroom(classroom_id):
    from application.models.classroom import Classroom

    if classroom_id in RESERVED_CLASSROOM_IDS:
        return jsonify({"error": "Reserved classroom cannot be deleted"}), 403

    classroom = db.session.get(Classroom, classroom_id)
    if not classroom:
        return jsonify({"error": "Classroom not found"}), 404

    db.session.delete(classroom)
    db.session.commit()

    from application.socket_events import close_classroom_room

    close_classroom_room(classroom_id)
    return jsonify({"success": True, "message": "Classroom deleted successfully"})


@admin_bp.route("/classrooms/<classroom_id>/enroll", methods=["POST"])
@admin_only
def enroll_student_in_classroom(classroom_id):
    from application.models.classroom import Classroom

    classroom = db.session.get(Classroom, classroom_id)
    if not classroom:
        return jsonify({"error": "Classroom not found"}), 404

    data = request.get_json() or {}
    student_id = data.get("student_id")
    if not student_id:
        return jsonify({"error": "Student ID is required"}), 400

    student = User.query.filter_by(id=student_id, role="student").first()
    if not student:
        return jsonify({"error": "Student not found"}), 404

    if student not in classroom.users:
        classroom.users.append(student)
        db.session.commit()

        from application.socket_events import emit_classroom_enrolled

        emit_classroom_enrolled(student.id, classroom.to_dict())

    return jsonify({"success": True, "message": "Student enrolled successfully"})


@admin_bp.route("/classrooms/<classroom_id>/unenroll", methods=["POST"])
@admin_only
def unenroll_student_from_classroom(classroom_id):
    from application.models.classroom import Classroom

    classroom = db.session.get(Classroom, classroom_id)
    if not classroom:
        return jsonify({"error": "Classroom not found"}), 404

    data = request.get_json() or {}
    student_id = data.get("student_id")
    if not student_id:
        return jsonify({"error": "Student ID is required"}), 400

    student = db.session.get(User, student_id)
    if not student:
        return jsonify({"error": "Student not found"}), 404

    if student in classroom.users:
        classroom.users.remove(student)
        db.session.commit()

        from application.socket_events import sync_user_rooms

        sync_user_rooms(student.id)

    return jsonify({"success": True, "message": "Student unenrolled successfully"})

@admin_bp.route("/user/<int:user_id>/pass_chapter_preview", methods=["POST"])
@admin_only
@api_response
def pass_chapter_preview(user_id):
    from application.models.achievements import Achievement
    from application.models.challenge import Challenge
    from application.models.challenge_log import ChallengeLog

    user_obj = db.get_or_404(User, user_id)
    data = request.get_json() or {}
    course_id = data.get("course_id")

    if not course_id:
        return {"error": "course_id is required"}, 400

    from application.utilities.db_helpers import resolve_course_id
    db_course_id = resolve_course_id(course_id)
    challenges = Challenge.query.filter_by(course_id=db_course_id).all()
    if not challenges:
        return {"error": f"No challenges found for course_id: {db_course_id}"}, 404

    existing_logs = ChallengeLog.query.filter_by(user_id=user_obj.id).all()
    existing_slugs = {cl.challenge_slug for cl in existing_logs}

    missing_challenges = [c for c in challenges if c.slug not in existing_slugs]

    # Rounded so a sum of fractional rewards does not show binary noise
    total_ducks = round(sum(c.scale_value() for c in missing_challenges), 2)

    # Check if there are any certificates related to this course
    # Assuming certificate achievement source is course_id
    certificate_achievements = Achievement.query.filter(
        (Achievement.type == "certificate")
        & ((Achievement.source == db_course_id) | (Achievement.slug == db_course_id))
    ).all()

    from application.models.user_certificate import UserCertificate

    existing_certs = {
        uc.achievement_id
        for uc in UserCertificate.query.filter_by(user_id=user_obj.id).all()
    }

    missing_certs = [
        cert.name for cert in certificate_achievements if cert.id not in existing_certs
    ]

    return {
        "success": True,
        "preview": {
            "challenges_to_complete": len(missing_challenges),
            "ducks_to_award": total_ducks,
            "certificates_to_award": missing_certs,
        },
    }


@admin_bp.route("/user/<int:user_id>/pass_chapter", methods=["POST"])
@admin_only
@api_response
@no_news()  # it fills in history that is not news to the parent
def pass_chapter(user_id):
    from application.models.achievements import Achievement
    from application.models.challenge import Challenge
    from application.models.challenge_log import ChallengeLog
    from application.models.user_certificate import UserCertificate
    from application.routes.achievement_routes import ensure_certificate_file
    from application.services.achievement_engine import evaluate_user
    from application.services.challenge_completion import grant_challenge_completion

    user_obj = db.get_or_404(User, user_id)
    data = request.get_json() or {}
    course_id = data.get("course_id")

    if not course_id:
        return {"error": "course_id is required"}, 400

    from application.utilities.db_helpers import resolve_course_id
    db_course_id = resolve_course_id(course_id)
    challenges = Challenge.query.filter_by(course_id=db_course_id).all()
    if not challenges:
        return {"error": f"No challenges found for course_id: {db_course_id}"}, 404

    existing_logs = ChallengeLog.query.filter_by(user_id=user_obj.id).all()
    existing_slugs = {cl.challenge_slug for cl in existing_logs}

    missing_challenges = [c for c in challenges if c.slug not in existing_slugs]
    total_ducks = 0

    for c in missing_challenges:
        # Create the log through the shared helper (sets domain + course_id).
        # Ducks, commit and evaluation are handled once below for the whole
        # chapter, and an admin override never switches the student's track.
        grant_challenge_completion(
            user_obj,
            c,
            commit=False,
            evaluate=False,
            award_ducks=False,
            set_active_track=False,
        )
        total_ducks += c.scale_value()

    # Ducks are optional: the admin may grant the credit without the reward.
    award_ducks = data.get("award_ducks", True) is not False
    awarded_ducks = round(total_ducks, 2) if award_ducks else 0

    # Manually bypass duck caps for this admin override
    if awarded_ducks > 0:
        user_obj.add_ducks(
            awarded_ducks, reason=f"Admin Pass Chapter Override for {course_id}"
        )

    certificate_achievements = Achievement.query.filter(
        (Achievement.type == "certificate")
        & ((Achievement.source == db_course_id) | (Achievement.slug == db_course_id))
    ).all()
    existing_certs = {
        uc.achievement_id
        for uc in UserCertificate.query.filter_by(user_id=user_obj.id).all()
    }

    for cert in certificate_achievements:
        if cert.id not in existing_certs:
            uc = UserCertificate(
                user_id=user_obj.id,
                achievement_id=cert.id,
                url="Honorary Degree",
                status="approved",
                reviewed_at=utcnow_naive(),
            )
            db.session.add(uc)
            try:
                db.session.flush()
                ensure_certificate_file(uc, course_id)
            except Exception:
                db.session.rollback()
                current_app.logger.exception(
                    "Failed to generate certificate for user %s", user_obj.id
                )
                return {"error": "Failed to generate certificate"}, 500

    # Need to commit before evaluate_user so logs are readable
    db.session.commit()

    # Run evaluation to grant any progress achievements
    evaluate_user(user_obj, force=True)

    return {
        "success": True,
        "message": f"Successfully passed {course_id} for user. Awarded {awarded_ducks:g} ducks and completed {len(missing_challenges)} challenges.",
    }

@admin_bp.route("/user/<int:user_id>/generate_certificate", methods=["POST"])
@admin_only
def generate_manual_certificate(user_id):
    import io

    from application.models.user import User
    from application.utilities.cert_generator import generate_certificate
    from application.utilities.db_helpers import NODE_MAP, get_canonical_course_slug
    from flask import send_file

    user_obj = db.session.get(User, user_id)
    if not user_obj:
        return {"error": "User not found"}, 404

    data = request.get_json(silent=True) or request.form or {}
    course_id = data.get("course_id", "cs-1")
    # Only a known course reaches the template lookup, never a caller-supplied path
    course_id = get_canonical_course_slug(course_id) if isinstance(course_id, str) else None
    if course_id not in NODE_MAP:
        return {"error": "Unknown course"}, 400
    student_name = user_obj.nickname or user_obj.username

    try:
        pdf_bytes = generate_certificate(course_id, None, student_name)
    except Exception:
        current_app.logger.exception("Certificate generation failed")
        return {"error": "Failed to generate certificate."}, 500

    memory_file = io.BytesIO(pdf_bytes)
    memory_file.seek(0)

    canonical_slug = get_canonical_course_slug(course_id)
    filename = f"{student_name}_{canonical_slug}_Certificate.pdf"

    return send_file(
        memory_file,
        mimetype="application/pdf",
        as_attachment=True,
        download_name=filename
    )

