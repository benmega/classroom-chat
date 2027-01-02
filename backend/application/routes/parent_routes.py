
import logging
from datetime import timedelta
from functools import wraps

from application.decorators.api_response import api_response
from application.decorators.login_required import require_login
from application.extensions import csrf, db, limiter
from application.models.connection_attempt import ConnectionAttempt
from application.models.message import Message
from application.models.parent_device import ParentDevice, hash_device_token
from application.models.parent_message import ParentMessage
from application.models.user import User
from application.routes.cognito_routes import CognitoUnfinished, delete_identity, prove_identity
from application.services import parent_devices, two_factor
from application.utilities.db_helpers import log_own_removal, remove_user_account
from application.utilities.helper_functions import clean_client_request_id, to_utc_iso, utcnow_naive
from flask import Blueprint, request, session
from flask_limiter.util import get_remote_address
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import selectinload

parent = Blueprint("parent", __name__)
logger = logging.getLogger(__name__)

# The code columns of the attempt logs are String(10); no real code is longer
_MAX_CODE_LENGTH = 10


def _accessible_student(user_obj, student_id):
    """Return the target student if ``user_obj`` is permitted to view them, else (None, error_tuple)."""
    if not user_obj or user_obj.role not in ("parent", "observer"):
        return None, ({"error": "Access denied. Parent or observer account required."}, 403)

    if user_obj.role == "parent":
        child_ids = {child.id for child in user_obj.children}
        if student_id not in child_ids:
            return None, ({"error": "Access denied. This student is not linked to your account."}, 403)

    student = db.session.get(User, student_id)
    if not student or (user_obj.role == "observer" and student.role != "student"):
        return None, ("Student not found.", 404)

    return student, None


def _may_hold_a_device(user_obj):
    return user_obj is not None and user_obj.role == "parent" and bool(user_obj.is_approved)


def _body_text(key):
    """A text field of the JSON body, or None when the body holds none."""
    data = request.get_json(silent=True)
    value = data.get(key) if isinstance(data, dict) else None
    return value if isinstance(value, str) and value else None


def _device_token():
    """The token in the request body, or None when the body holds none."""
    return _body_text("token")


def _hashed_limit_key(kind, value):
    """A limiter key that holds only the hash of what it counts; without a value, the address."""
    return f"{kind}:{hash_device_token(value) if value else get_remote_address()}"


def _device_token_limit_key():
    """Attempts are limited per token as well as per address."""
    return _hashed_limit_key("device", _device_token())


def _device_token_limits(view):
    """The limits of the routes a device token opens: per address and per token."""
    per_address = limiter.limit("30 per minute", key_func=get_remote_address)
    per_token = limiter.limit("20 per hour", key_func=_device_token_limit_key)
    return per_address(per_token(view))


@parent.route("/devices", methods=["POST"])
@require_login
@limiter.limit("10 per hour")
@api_response
def register_device():
    """A token this device can later start a session with. It is shown only here."""
    user_obj = db.session.get(User, session.get("user"))
    if not _may_hold_a_device(user_obj):
        return {"error": "Access denied. Parent account required."}, 403

    token = ParentDevice.register(user_obj)
    db.session.commit()
    parent_devices.remember(token)
    return {"token": token}, 201


def _for_a_working_token(view):
    """Hands ``view`` the device whose token is in the body, if that token still works."""

    @wraps(view)
    def wrapper():
        token = _device_token()
        if not token:
            return "Missing token", 400

        device = ParentDevice.with_token(token).first()
        if device and device.expires_at <= utcnow_naive():
            db.session.delete(device)
            db.session.commit()
            device = None
        if not device or not _may_hold_a_device(device.parent):
            return "Sign in again.", 401
        return view(device)

    return wrapper


@csrf.exempt
@parent.route("/devices/session", methods=["POST"])
@_device_token_limits
@api_response
@_for_a_working_token
def start_device_session(device):
    """Signs a parent in with a device token. It is not a visit: nobody is set online."""
    device.mark_used()
    user_id = device.parent_id
    db.session.commit()
    session["user"] = user_id
    session.permanent = True
    parent_devices.remember(_device_token())
    two_factor.forget()
    return {"role": "parent"}


def _is_push_address(value):
    # Re-encoding drops lone surrogates, which JSON can carry and the database cannot
    return (
        isinstance(value, str)
        and 0 < len(value) <= 255
        and value == value.encode("utf-8", "ignore").decode("utf-8")
    )


@csrf.exempt
@parent.route("/devices/push", methods=["PUT"])
@_device_token_limits
@api_response
@_for_a_working_token
def set_push_address(device):
    """Where to push this device's news; null while its notifications are off."""
    address = request.get_json(silent=True).get("push_address", "")
    if address is not None and not _is_push_address(address):
        return "push_address must be text of 1 to 255 characters or null.", 400

    try:
        device.set_push_address(address)
        db.session.commit()
    except SQLAlchemyError as e:
        db.session.rollback()
        # Not left to api_response: it logs the error's text, and with it the address
        logger.error("Push address not saved: %s", type(e).__name__)  # noqa: TRY400
        return "Internal server error", 500
    return {}


@csrf.exempt
@parent.route("/devices/drop", methods=["POST"])
@_device_token_limits
@api_response
def drop_device():
    """Forgets a device, as signing out of the app does. An unknown token is answered alike."""
    token = _device_token()
    if not token:
        return "Missing token", 400

    ParentDevice.with_token(token).delete()
    db.session.commit()
    return {}


@parent.route("/children", methods=["GET"])
@require_login
@api_response
def get_children():
    """Returns the list of children linked to the parent, or all students for an observer."""
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    if not user_obj or user_obj.role not in ("parent", "observer"):
        return {"error": "Access denied. Parent account required."}, 403

    target_students = (
        User.query.filter_by(role="student")
        .order_by(db.func.lower(db.func.coalesce(User.nickname, User._username)), User.id)
        .all()
        if user_obj.role == "observer"
        else user_obj.children
    )

    children = [
        {
            "id": child.id,
            "username": child.username,
            "nickname": child.nickname,
            "profile_picture_url": (
                f"/user/profile_pictures/{child.profile_picture}"
                if child.profile_picture
                else "/static/images/Default_pfp.jpg"
            ),
            "slug": child.slug,
            "current_activity": child.current_activity,
            "last_activity_time": to_utc_iso(child.last_activity_time),
        }
        for child in target_students
    ]

    return {"children": children}


@parent.route("/students", methods=["GET"])
@require_login
@api_response
def get_all_students():
    """Paginated read-only student roster for observer and admin accounts."""
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    if not user_obj or user_obj.role not in ("observer", "admin"):
        return {"error": "Access denied. Observer account required."}, 403

    page = max(1, request.args.get("page", 1, type=int))
    per_page = min(100, max(1, request.args.get("per_page", 24, type=int)))
    search = (request.args.get("search", "", type=str) or "").strip()
    track = (request.args.get("track", "", type=str) or "").strip()

    query = User.query.filter_by(role="student")
    if search:
        query = query.filter(
            db.or_(
                User._username.ilike(f"%{search}%"),
                User.nickname.ilike(f"%{search}%"),
            )
        )
    if track:
        query = query.filter_by(active_track=track)

    query = query.order_by(
        User.is_online.desc(),
        User.last_activity_time.desc().nullslast(),
        db.func.lower(db.func.coalesce(User.nickname, User._username)).asc(),
        User.id.asc(),
    )

    pagination = query.options(selectinload(User.projects)).paginate(
        page=page, per_page=per_page, error_out=False
    )

    return {
        "students": User.to_dict_summaries(pagination.items),
        "total": pagination.total,
        "pages": pagination.pages,
        "current_page": pagination.page,
        "per_page": per_page,
    }


@parent.route("/student/<int:student_id>/report", methods=["GET"])
@require_login
@api_response
def get_student_report(student_id):
    """Returns a read-only report card for a linked student (or any student for observers)."""
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    student, error = _accessible_student(user_obj, student_id)
    if error:
        return error

    # Build unlocked achievements list (earned only)
    unlocked_achievements = []
    for ua in student.achievements:
        achievement = ua.achievement
        if achievement:
            unlocked_achievements.append(
                {
                    "id": achievement.id,
                    "slug": achievement.slug,
                    "name": achievement.name,
                    "type": achievement.type,
                    "description": achievement.description,
                    "earned_at": to_utc_iso(ua.earned_at),
                }
            )

    report = {
        "username": student.username,
        "nickname": student.nickname,
        "slug": student.slug,
        "profile_picture_url": (
            f"/user/profile_pictures/{student.profile_picture}"
            if student.profile_picture
            else "/static/images/Default_pfp.jpg"
        ),
        "contribution_data": student.get_contribution_data(),
        "unlocked_achievements": unlocked_achievements,
        "projects": [
            p.to_dict() if hasattr(p, "to_dict") else {"id": p.id, "name": p.name}
            for p in student.projects
        ],
        "notes": [
            (
                n.to_dict()
                if hasattr(n, "to_dict")
                else {"id": n.id, "url": f"/notes/view/{n.filename}"}
            )
            for n in student.notes
        ],
        "course_progress": student.get_course_progress_data(),
        "current_activity": student.current_activity,
        "last_activity_time": to_utc_iso(student.last_activity_time),
    }

    return report


@parent.route("/connect/code", methods=["POST"])
@require_login
@api_response
def connect_via_code():
    """Instantly links the authenticated parent to a student using their connection code."""
    data = request.json or {}
    raw_code = data.get("code", "") if isinstance(data, dict) else ""
    # Codes are generated upper case
    code = raw_code.strip().upper() if isinstance(raw_code, str) else ""

    if not code:
        return "Connection code is required.", 400
    if len(code) > _MAX_CODE_LENGTH:
        return "Invalid connection code.", 404  # no code is this long, so nothing is logged

    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    if not user_obj or user_obj.role != "parent":
        return {"error": "Access denied. Parent account required."}, 403

    # Check rate limits
    is_allowed, error_msg = ConnectionAttempt.check_rate_limits(user_id)
    if not is_allowed:
        # Not logged: a refused request tests no code, and logging it would keep the
        # lockout window and the lifetime count growing while the parent waits
        return error_msg, 429

    student = User.query.filter_by(connection_code=code, role="student").first()
    if not student:
        ConnectionAttempt.log_attempt(user_id, code, success=False)
        return "Invalid connection code.", 404

    already_linked = student in user_obj.children
    if not already_linked:
        user_obj.children.append(student)
        try:
            db.session.commit()
        except IntegrityError:
            # A concurrent request linked the pair first
            db.session.rollback()
            already_linked = True

    if not already_linked:
        ConnectionAttempt.log_attempt(user_id, code, success=True)

    return {
        "message": (
            "Already linked to this student."
            if already_linked
            else "Student successfully linked."
        ),
        "already_linked": already_linked,
        "student": {"id": student.id, "nickname": student.nickname},
    }


@parent.route("/disconnect/<int:student_id>", methods=["POST"])
@require_login
@api_response
def disconnect_student(student_id):
    """Removes the connection between the authenticated parent and a student."""
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    if not user_obj or user_obj.role != "parent":
        return {"error": "Access denied. Parent account required."}, 403

    student = db.session.get(User, student_id)
    if not student:
        return "Student not found.", 404

    if student not in user_obj.children:
        return "This student is not linked to your account.", 400

    user_obj.children.remove(student)
    db.session.commit()

    return {"message": f"Successfully disconnected from {student.nickname}."}


def _fmt_date(dt):
    """Format a datetime to e.g. 'Jul 4' cross-platform."""
    try:
        return dt.strftime("%b ") + str(dt.day)
    except Exception:
        return str(dt)[:10]


@parent.route("/student/<int:student_id>/history", methods=["GET"])
@require_login
@api_response
def get_student_history(student_id):
    """Returns 30-day historical data and activity feed for a student."""
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    student, error = _accessible_student(user_obj, student_id)
    if error:
        return error

    from application.models.challenge_log import ChallengeLog
    from application.models.duck_transaction import DuckTransaction

    cutoff = utcnow_naive() - timedelta(days=30)

    # Check if student has any activity ever
    total_challenges = ChallengeLog.query.filter_by(user_id=student_id).count()
    total_achievements = len(student.achievements)
    total_projects = len(student.projects)
    total_notes = len(student.notes)
    has_any_activity_ever = (
        total_challenges + total_achievements + total_projects + total_notes
    ) > 0

    # --- Duck balance over time (last 30 days) ---
    transactions = (
        DuckTransaction.query.filter(
            DuckTransaction.user_id == student_id, DuckTransaction.timestamp >= cutoff
        )
        .order_by(DuckTransaction.timestamp.asc())
        .all()
    )

    tx_total_in_window = sum(t.amount for t in transactions)
    balance_at_start = (student.duck_balance or 0) - tx_total_in_window

    duck_labels = []
    duck_data = []
    running = balance_at_start
    for tx in transactions:
        running += tx.amount
        duck_labels.append(
            _fmt_date(tx.timestamp)
            if hasattr(tx.timestamp, "strftime")
            else str(tx.timestamp)
        )
        duck_data.append(round(running, 2))

    if transactions:
        duck_labels.append("Now")
        duck_data.append(round(student.duck_balance or 0, 2))

    # --- Daily challenge completions (last 30 days) ---
    challenge_logs = (
        ChallengeLog.query.filter(
            ChallengeLog.user_id == student_id, ChallengeLog.timestamp >= cutoff
        )
        .order_by(ChallengeLog.timestamp.asc())
        .all()
    )

    daily_counts = {}
    for log in challenge_logs:
        date_str = (
            _fmt_date(log.timestamp)
            if hasattr(log.timestamp, "strftime")
            else str(log.timestamp)[:10]
        )
        daily_counts[date_str] = daily_counts.get(date_str, 0) + 1

    challenge_labels = list(daily_counts.keys())
    challenge_data = list(daily_counts.values())

    # --- Build complete activity feed (last 30 days) ---
    events = []

    # 1. Achievements
    for ua in student.achievements:
        if ua.earned_at and ua.earned_at >= cutoff:
            ach = ua.achievement
            events.append(
                {
                    "type": "achievement",
                    "label": f'Earned "{ach.name if ach else "an achievement"}"',
                    "timestamp": ua.earned_at,
                    "icon": "award",
                    "priority": 2,  # Higher priority than challenge
                }
            )

    # 2. Challenge logs
    if challenge_logs:
        from application.models.challenge import Challenge
        slugs = {log.challenge_slug for log in challenge_logs}
        challenges = Challenge.query.filter(Challenge.slug.in_(slugs)).all()
        slug_to_name = {c.slug: c.name for c in challenges}
    else:
        slug_to_name = {}

    for log in challenge_logs:
        display_name = slug_to_name.get(log.challenge_slug)
        if not display_name:
            display_name = log.challenge_slug.replace('-', ' ').replace('_', ' ').title()

        events.append(
            {
                "type": "challenge",
                "label": f"Completed level: {display_name}",
                "timestamp": log.timestamp,
                "icon": "zap",
                "priority": 1,  # Lower priority
            }
        )

    # 3. Projects
    for project in student.projects:
        if project.created_at and project.created_at >= cutoff:
            events.append(
                {
                    "type": "project",
                    "label": f'Created project: "{project.name}"',
                    "timestamp": project.created_at,
                    "icon": "folder",
                    "priority": 4,  # Highest priority
                }
            )

    # 4. Notes
    for note in student.notes:
        if note.created_at and note.created_at >= cutoff:
            events.append(
                {
                    "type": "note",
                    "label": "Uploaded a new coding note / screenshot",
                    "timestamp": note.created_at,
                    "icon": "book-open",
                    "priority": 3,  # High priority
                }
            )

    # Sort: first by date (newest first), and secondarily by priority desc (projects > notes > achievements > challenges).
    # Sorted on the datetimes, then serialised: the strings would not order the same way
    # once some carry fractional seconds and all end in the UTC mark.
    events.sort(key=lambda e: (e["timestamp"], e["priority"]), reverse=True)
    for event in events:
        event["timestamp"] = to_utc_iso(event["timestamp"])

    return {
        "duck_history": {
            "labels": duck_labels,
            "data": duck_data,
        },
        "challenge_history": {
            "labels": challenge_labels,
            "data": challenge_data,
        },
        "recent_events": events,
        "current_balance": round(student.duck_balance or 0, 2),
        "has_any_activity_ever": has_any_activity_ever,
    }


@parent.route("/contact-teacher", methods=["POST"])
@require_login
@limiter.limit("5 per hour; 20 per day")
@api_response
def contact_teacher():
    """Allows a parent to send a message to the admin/teacher via the existing message system."""
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    if not user_obj or user_obj.role != "parent":
        return {"error": "Access denied. Parent account required."}, 403

    data = request.json or {}
    if not isinstance(data, dict):
        return "Request body must be a JSON object.", 400
    if not isinstance(data.get("subject") or "", str) or not isinstance(data.get("body") or "", str):
        return "Subject and body must be text.", 400
    subject = (data.get("subject") or "").strip()
    body = (data.get("body") or "").strip()
    client_request_id = clean_client_request_id(data.get("client_request_id"))
    sent = {"message": "Your message has been sent to the teacher."}

    def already_sent():
        return client_request_id and Message.query.filter_by(
            user_id=user_obj.id, client_request_id=client_request_id
        ).first()

    # A resend of a message that was stored (the answer got lost): do not store it twice
    if already_sent():
        return sent

    if len(subject) > 255:
        return "Subject is too long (max 255 characters).", 400
    if not body:
        return "Message body is required.", 400
    if len(body) > 2000:
        return "Message is too long (max 2000 characters).", 400

    # Find all admin users to broadcast to
    admins = User.query.filter_by(role='admin').all()
    if not admins:
        return "No teacher accounts found. Please contact your school directly.", 404

    # Compose the message content
    student_names = ParentMessage.current_student_names(user_obj)
    child_names = ", ".join(student_names) or "unknown student"
    parent_name = user_obj.nickname or user_obj.username
    full_content = (
        f"📩 **Parent Message** from {parent_name} (re: {child_names})\n\n"
        + (f"**Subject:** {subject}\n\n" if subject else "")
        + body
    )

    # Record the message in the dedicated ParentMessage model for admin review
    parent_msg = ParentMessage(
        parent_id=user_obj.id,
        subject=subject or None,
        body=body,
        student_names=student_names,
        status="pending",
    )
    db.session.add(parent_msg)

    # Use the existing Message model to create a system message visible to admins
    msg = Message(
        user_id=user_obj.id,
        content=full_content,
        is_global=False,
        message_type="text",
        client_request_id=client_request_id,
    )
    # Target all admin users
    for admin in admins:
        msg.target_users.append(admin)

    db.session.add(msg)
    try:
        db.session.commit()
    except IntegrityError:
        # The same request committed while this one was running
        db.session.rollback()
        if not already_sent():
            raise

    return sent


def _login_limit_key():
    """Deletion is limited per sign-in as well as per address."""
    login = _body_text("login")
    return _hashed_limit_key("login", login.strip().lower() if login else None)


@parent.route("/account/delete", methods=["POST"])
@limiter.limit("5 per minute; 20 per hour", key_func=get_remote_address)
@limiter.limit("10 per hour", key_func=_login_limit_key)
@api_response
def delete_account():
    """Deletes a parent's account for whoever knows its password. No session is needed.

    The local account goes first. If Cognito then fails, the same request again finishes the job.
    """
    login, password = _body_text("login"), _body_text("password")
    if not login or not password:
        return "Enter your sign-in and password.", 400

    wrong = "Wrong sign-in or password.", 401
    access_token = None
    try:
        if "@" in login:
            proof = prove_identity(login, password)
            if not proof:
                return wrong
            claims, access_token = proof
            user_obj = (
                User.query.filter_by(cognito_sub=claims["sub"]).first()
                or User.query.filter_by(email=claims.get("email") or login).first()
            )
        else:
            user_obj = User.query.filter_by(username=login.lower()).first()
            if user_obj and user_obj.cognito_sub:
                return "Use your email to delete this account.", 409
            if not user_obj or not user_obj.check_password(password):
                return wrong

        if user_obj:
            if user_obj.role != "parent":
                return "Not a parent account.", 403
            user_id = user_obj.id
            remove_user_account(user_obj)
            log_own_removal(user_id)
            # Only this account's own session ends: whoever else is signed in here stays
            if session.get("user") == user_id:
                session.pop("user")
                two_factor.forget()

        if access_token:
            delete_identity(access_token)
    except CognitoUnfinished:
        return "Not finished. Try again.", 503
    return {"deleted": True}
