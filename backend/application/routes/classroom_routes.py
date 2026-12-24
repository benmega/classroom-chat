
from application.constants import RESERVED_CLASSROOM_IDS
from application.decorators.api_response import api_response
from application.decorators.login_required import require_login
from application.extensions import db
from application.models.classroom import Classroom
from application.models.classroom_join_attempt import ClassroomJoinAttempt
from application.models.user import User
from flask import Blueprint, request, session
from sqlalchemy.exc import IntegrityError

classroom_bp = Blueprint("classroom_bp", __name__)

# Reserved classroom IDs that students must never be able to join directly.
_RESERVED_IDS = RESERVED_CLASSROOM_IDS

# The code column of the join-attempt log is String(10); no real code is longer
_MAX_CODE_LENGTH = 10


@classroom_bp.route("/join", methods=["POST"])
@require_login
@api_response
def join_classroom():
    """
    Student submits {"code": "XXXXX"} to enroll in a classroom.

    Steps:
      1. Validate the user session and role (parents cannot join classrooms).
      2. Rate-limit check.
      3. Look up the classroom by join code.
      4. Already enrolled counts as success (idempotent).
      5. Guard against reserved classrooms.
      6. Enroll and return success.
    """
    user_id = session.get("user")
    user = db.session.get(User, user_id)
    if not user:
        return "User not found.", 401

    if user.role in ("parent", "observer"):
        return "Parents and observers cannot join classrooms via a join code.", 403

    data = request.get_json(silent=True)
    code = data.get("code") if isinstance(data, dict) else None
    code = code.strip().upper() if isinstance(code, str) else ""
    if not code:
        return "Join code is required.", 400
    if len(code) > _MAX_CODE_LENGTH:
        return "Invalid classroom code.", 404  # no code is this long, so nothing is logged

    is_allowed, error_msg = ClassroomJoinAttempt.check_rate_limits(user_id)
    if not is_allowed:
        ClassroomJoinAttempt.log_attempt(user_id, code, success=False)
        return error_msg, 429

    classroom = Classroom.query.filter_by(join_code=code).first()
    if not classroom:
        ClassroomJoinAttempt.log_attempt(user_id, code, success=False)
        return "Invalid classroom code.", 404

    if classroom.id in _RESERVED_IDS:
        return "Cannot join reserved classrooms.", 400

    already_enrolled = user in classroom.users
    if not already_enrolled:
        classroom.users.append(user)
        try:
            db.session.commit()
        except IntegrityError:
            # A concurrent request enrolled the student first
            db.session.rollback()
            already_enrolled = True

    if not already_enrolled:
        ClassroomJoinAttempt.log_attempt(user_id, code, success=True)

    # Put the student's open sockets in the classroom's room right away
    # (re-syncing on a repeat is harmless)
    from application.socket_events import emit_classroom_enrolled

    emit_classroom_enrolled(user.id, classroom.to_dict())

    return {
        "message": (
            "Already enrolled in this classroom."
            if already_enrolled
            else "Successfully joined classroom."
        ),
        "already_enrolled": already_enrolled,
        "classroom": {
            "id": classroom.id,
            "name": classroom.name,
        },
    }


@classroom_bp.route("/mine", methods=["GET"])
@require_login
@api_response
def my_classrooms():
    """
    Returns all classrooms the authenticated student is enrolled in,
    excluding the reserved 'global' and 'archive' classrooms.
    """
    user_id = session.get("user")
    user = db.session.get(User, user_id)
    if not user:
        return "User not found.", 401

    classrooms = [
        {
            "id": c.id,
            "name": c.name,
            "language": c.language,
        }
        for c in (user.classrooms or [])
        if c.id not in _RESERVED_IDS
    ]

    return {"classrooms": classrooms}
