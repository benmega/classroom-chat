

import json
import logging
import os
import re
from html import escape
from urllib.parse import parse_qs, urlparse

from application import Configuration
from application.config import (
    BOOKMARKLET_ORIGINS,
    DEFAULT_DEV_CORS_ORIGINS,
    DEFAULT_PROD_CORS_ORIGINS,
    cors_origins_from_env,
    flask_env,
)
from application.extensions import csrf, db, socketio
from application.models.challenge import Challenge
from application.models.challenge_log import ChallengeLog
from application.models.course_instance import CourseInstance
from application.models.user import User
from application.utilities.helper_functions import utcnow_naive
from flask import Blueprint, flash, jsonify, redirect, request, session, url_for
from flask_cors import cross_origin
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError

logger = logging.getLogger(__name__)

challenge = Blueprint("challenge", __name__, url_prefix="/challenge")

# ChallengeLog.helper is String(100)
_MAX_HELPER_LENGTH = 100
_ALREADY_CLAIMED_MESSAGE = (
    "You already claimed this level for this specific course instance!"
)
# CourseInstanceRequest limits: its id columns are String(64), its url is free text
_MAX_COURSE_ID_LENGTH = 64
_MAX_REQUEST_URL_LENGTH = 2000
_MAX_PENDING_COURSE_REQUESTS = 10
_CLAIM_FAILED_MESSAGE = "Could not log your challenge right now. Please try again."

# Hosts a claim may come from: the same sites the bookmarklet runs on
_CLAIM_HOSTS = "|".join(re.escape(urlparse(o).hostname) for o in BOOKMARKLET_ORIGINS)

# Base pattern for CodeCombat and Ozaria URLs
BASE_PATTERN = (
    rf"https://(?P<domain>(?i:{_CLAIM_HOSTS}))"
    r"(?:"
    r"/play/(?:(?:ozaria|junior)/)?level/(?P<challenge_slug>[\w-]+)"
    r"|/s/(?P<slug>[\w-]+)/lessons/(?P<lesson_id>\d+)/levels/(?P<level_id>\d+)"
    r")"
)
# Pattern that also captures potential query parameters
URL_PATTERN = BASE_PATTERN + r"(?P<params>\?[^ \n\r\t]*)?"


def _frontend_origins():
    """The app-wide CORS allow-list: CORS_ORIGINS if set, else the defaults for
    this environment (localhost origins only outside production)."""
    is_production = flask_env() == "production"
    return cors_origins_from_env(
        DEFAULT_PROD_CORS_ORIGINS if is_production else DEFAULT_DEV_CORS_ORIGINS
    )


FRONTEND_ORIGINS = _frontend_origins()

CHALLENGE_ORIGINS = [*FRONTEND_ORIGINS, *BOOKMARKLET_ORIGINS]


def _wants_json():
    """True when the caller is an API client rather than a browser form."""
    return request.is_json or request.accept_mimetypes.accept_json


def _popup_page(text):
    """The page the bookmarklet's popup tab shows: an alert, then the same text.

    The text can contain challenge names and error messages, so it is data: it
    is JSON-encoded for the script (with <, > and & escaped so it cannot close
    the script element) and HTML-escaped for the page body.
    """
    script_text = (
        json.dumps(text)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )
    return (
        f"<html><body><script>alert({script_text}); window.close();</script>"
        f"{escape(text)}</body></html>"
    )


@challenge.route("/submit", methods=["GET", "POST"])
@csrf.exempt
@cross_origin(
    origins=CHALLENGE_ORIGINS,
    supports_credentials=True,
)
def submit_challenge():
    """Handle challenge submission form."""
    session_userid = session.get("user", None)
    if not session_userid:
        if request.method == "GET" and request.args.get("url"):
            return (
                "<html><body><script>alert('Please log in to the Classroom Chat app first.'); window.close();</script>Please log in.</body></html>",
                401,
            )
        if _wants_json():
            return {
                "success": False,
                "message": "Please log in to the Classroom Chat app first.",
            }, 401
        flash("No session user found", "error")
        return redirect(url_for("user.login"))

    user = db.session.get(User, session_userid)
    if not user:
        if _wants_json():
            return jsonify({"success": False, "message": "Unknown user"}), 401
        flash("Unknown user", "error")
        return redirect(url_for("user.login"))

    if user.role in ("parent", "observer"):
        msg = "Only students can claim levels."
        if request.method == "GET" and request.args.get("url"):
            return _popup_page(msg), 403
        if _wants_json():
            return jsonify({"success": False, "message": msg}), 403
        flash(msg, "error")
        return redirect(url_for("general.index"))

    config = Configuration.get_current()
    if not config:
        if _wants_json():
            return jsonify({"success": False, "message": "Configuration missing"}), 503
        flash("Configuration missing", "error")
        return redirect(url_for("general.index"))

    is_get_submission = False
    if request.method == "GET":
        url = request.args.get("url")
        if url:
            # A GET with a URL is the bookmarklet, which is the Auto Claimer perk.
            # A copy saved to the bookmarks bar must stop working once revoked.
            if not user.has_auto_claimer:
                msg = "You do not have the Auto Claimer perk. Submit this level in Classroom Chat."
                return _popup_page(msg), 403
            is_get_submission = True
            helper = request.args.get("helpers", "") or ""
            helper = helper.strip()
        else:
            if request.is_json or request.accept_mimetypes.accept_json:
                return jsonify({"status": "ready"})
            return redirect("/challenges/submit")
    else:
        if request.is_json:
            data = request.get_json(silent=True)
            if not isinstance(data, dict):
                return jsonify({"success": False, "message": "Invalid JSON body"}), 400
            url = data.get("url")
            helper = data.get("helpers") or ""
            if not isinstance(helper, str):
                msg = "helpers must be text"
                return jsonify({"success": False, "message": msg}), 400
            helper = helper.strip()
        else:
            url = request.form.get("url")
            helper = (request.form.get("helpers") or "").strip()

    if not url or not isinstance(url, str):
        msg = "Challenge URL is required"
        return jsonify({"success": False, "message": msg}), 400

    duck_multiplier = config.duck_multiplier
    if user.has_double_duck:
        duck_multiplier *= 2

    # Process the URL (logs the claim and awards the ducks in one commit)
    challenge_check = detect_and_handle_challenge_url(
        url, user, duck_multiplier, helper
    )

    if not isinstance(challenge_check, dict):
        challenge_check = {}

    details = challenge_check.get("details") or {}

    if challenge_check.get("handled") and details.get("success"):
        duck_reward = details.get("duck_reward", 0)
        duck_word = "duck" if duck_reward == 1 else "ducks"

        reward_issued = details.get("reward_issued", True)
        warning = details.get("warning")

        challenge_name = details.get("challenge_name")
        if challenge_name:
            message = f"Congratulations on completing {challenge_name}! You earned {duck_reward} {duck_word}!"
        else:
            message = f"Congrats {user.username}, you earned {duck_reward} {duck_word}!"

        # ---- Classroom enrollment trigger ----------------------------------
        # If the challenge log was successful, we check if it provided a
        # classroom_id to enroll the user in.
        classroom_id = details.get("classroom_id")
        if classroom_id:
            _enroll_user_in_classroom(user, classroom_id)

        from application.services.achievement_engine import evaluate_user_safely

        # The claim is already committed: nothing after it may turn it into an error
        new_awards = evaluate_user_safely(user, force=True)
        awards_payload = []
        if new_awards:
            awards_payload = [
                {
                    "id": a.id,
                    "name": a.name,
                    "slug": a.slug,
                    "badge": f"/static/images/achievement_badges/{a.slug}.png",
                }
                for a in new_awards
            ]
            try:
                socketio.emit(
                    "achievement_unlocked",
                    {"new_awards": awards_payload},
                    room=f"user:{user.id}",
                )
            except Exception:
                logger.exception("Could not announce achievements to user %s", user.id)

        if is_get_submission:
            # The popup is a separate window: tell the open app to reload the balance
            socketio.emit("user_updated", {"duck_balance": user.duck_balance}, room=f"user:{user.id}")
            return _popup_page(message)

        return jsonify(
            {
                "success": True,
                "message": message,
                "duck_reward": duck_reward,
                "quack_count": duck_reward,
                "reward_issued": reward_issued,
                "warning": warning,
                "new_awards": awards_payload,
            }
        )

    msg = details.get(
        "message",
        "Mr. Mega does not recognize this challenge. Are you sure this is the right link?",
    )

    if details.get("course_instance_not_found"):
        from application.models.course_instance_request import CourseInstanceRequest

        course_instance_id = details.get("course_instance_id")
        requested_course_id = details.get("requested_course_id")

        if course_instance_id and len(course_instance_id) <= _MAX_COURSE_ID_LENGTH:
            existing_request = CourseInstanceRequest.query.filter(
                CourseInstanceRequest.course_instance_id == course_instance_id,
                CourseInstanceRequest.status.in_(("pending", "approved")),
            ).first()
            pending_requests = CourseInstanceRequest.query.filter_by(
                student_id=user.id, status="pending"
            ).count()

            if not existing_request and pending_requests >= _MAX_PENDING_COURSE_REQUESTS:
                msg = "Too many course requests are waiting for your teacher."
            elif not existing_request:
                new_request = CourseInstanceRequest(
                    student_id=user.id,
                    course_instance_id=course_instance_id,
                    requested_course_id=(requested_course_id or "")[:_MAX_COURSE_ID_LENGTH]
                    or None,
                    url=url[:_MAX_REQUEST_URL_LENGTH],
                    status="pending",
                )
                db.session.add(new_request)
                db.session.commit()
                msg = "This course wasn't connected yet, but we've automatically requested your teacher to add it!"
            else:
                msg = "This course wasn't connected yet. A request to add it has already been submitted."

    if is_get_submission:
        return _popup_page(f"Failed: {msg}"), 400

    return jsonify(
        {
            "success": False,
            "message": msg,
            "course_instance_not_found": details.get("course_instance_not_found"),
            "course_instance_id": details.get("course_instance_id"),
            "requested_course_id": details.get("requested_course_id"),
        }
    ), 400


def get_track_for_course_id(course_id):
    if not course_id:
        return None
    from application.models.course import Course

    course = Course.query.get(course_id)
    if not course:
        return None
    if (course.domain or "") == "3d-modeling":
        return "3d"
    name_upper = course.name.upper()
    if "CHAPTER" in name_upper:
        return "ozaria"
    elif "GD" in name_upper:
        return "gd"
    elif "WD" in name_upper:
        return "wd"
    elif "CS" in name_upper or "JUNIOR" in name_upper:
        return "cs"

    if "ozaria" in course.domain:
        return "ozaria"
    return "cs"


def detect_and_handle_challenge_url(message, user, duck_multiplier=1, helper=None):
    """
    Detect and handle a challenge URL in a message.

    The challenge log, the user's track/activity and the duck reward are
    written in a single transaction: either all of them are committed or
    none are, so a failed reward can never leave a logged-but-unrewarded claim.
    """
    match = _extract_challenge_details(message)
    if not match:
        return {"handled": False, "details": None}

    log_result = _log_challenge(match, user, helper)

    if not log_result.get("success"):
        return {"handled": True, "details": log_result}

    # Captured up front: after a rollback the instances are expired and
    # reading them again would hit the database.
    user_id = user.id
    challenge = log_result.pop("challenge")
    challenge_slug = challenge.slug

    try:
        # Update user's active track if they completed a challenge on a new track
        challenge_track = get_track_for_course_id(challenge.course_id)
        if challenge_track and challenge_track != user.active_track:
            user.active_track = challenge_track
            db.session.add(user)

        # Always save progress and grant the duck reward
        duck_reward = _update_user_ducks(user, challenge, duck_multiplier)

        # One commit for the log row, the activity/track fields and the ducks
        db.session.commit()
    except IntegrityError:
        # Lost a double-submit race: the other request already logged this claim
        logger.warning(
            "Challenge claim rejected by the database for user %s slug %s",
            user_id,
            challenge_slug,
            exc_info=True,
        )
        db.session.rollback()
        return {
            "handled": True,
            "details": {"success": False, "message": _ALREADY_CLAIMED_MESSAGE},
        }
    except Exception:
        db.session.rollback()
        logger.exception(
            "Challenge reward failed for user %s slug %s", user_id, challenge_slug
        )
        return {
            "handled": True,
            "details": {"success": False, "message": _CLAIM_FAILED_MESSAGE},
        }

    log_result["duck_reward"] = duck_reward
    log_result["reward_issued"] = True
    log_result["warning"] = None

    return {"handled": True, "details": log_result}


def _extract_challenge_details(message):
    """
    Extract challenge details from a message using regex and URL parsing.
    """
    match = re.search(URL_PATTERN, message)
    if not match:
        return None

    domain = match.group("domain").lower()
    challenge_slug = match.group("challenge_slug") or match.group("slug")
    params_str = match.group("params") or ""

    course_id = None
    course_instance = None

    if params_str:
        # parse_qs returns a dict mapping keys to lists of values
        qs = parse_qs(params_str.lstrip("?"))
        course_id = qs.get("course", [None])[0]
        course_instance = qs.get("course-instance", [None])[0]

    return {
        "domain": domain,
        "challenge_slug": challenge_slug,
        "course_id": course_id,
        "course_instance": course_instance,
    }


def _resolve_challenge(slug):
    """
    Look a challenge up by URL slug: case-insensitive exact match, tolerating
    dashes where the stored slug has spaces. Deliberately not a LIKE match, so
    '_' in the URL cannot act as a wildcard. An exact-case match wins if
    several rows differ only by case; otherwise the lowest id is used.
    """
    if not slug:
        return None

    lowered = slug.lower()
    candidates = sorted({lowered, lowered.replace("-", " ")})
    matches = (
        Challenge.query.filter(func.lower(Challenge.slug).in_(candidates))
        .order_by(Challenge.id)
        .all()
    )
    for match in matches:
        if match.slug == slug:
            return match
    return matches[0] if matches else None


def _log_challenge(details, user, helper=None):
    """
    Validate a challenge claim and stage its ChallengeLog row.

    Nothing is committed here: the caller owns the transaction so the log can
    be committed together with the duck reward. On success the resolved
    Challenge is returned under the "challenge" key.
    """
    user_id = getattr(user, "id", None)
    challenge_slug = details.get("challenge_slug")

    # The helper may not be the user themselves (compare case-insensitively)
    helper = helper.strip() if isinstance(helper, str) else ""
    helper = helper[:_MAX_HELPER_LENGTH]
    if user and helper.casefold() == (user.username or "").casefold():
        helper = ""
    if helper:
        # Only a real username counts; anything else is dropped so it credits nobody
        match = User.query.filter_by(_username=helper.lower()).first()
        helper = match.username if match else ""

    try:
        # 1. Grab the ID from the URL. (CodeCombat often puts the instance ID in the 'course' param)
        provided_id = details.get("course_instance") or details.get("course_id")

        if not provided_id:
            return {
                "success": False,
                "message": "No course instance provided in the URL.",
            }

        # 2. Verify the CourseInstance exists.
        course_instance = CourseInstance.query.filter_by(id=provided_id).first()
        if not course_instance:
            return {
                "success": False,
                "message": "This level doesn't seem to be part of a valid course instance.",
                "course_instance_not_found": True,
                "course_instance_id": provided_id,
                "requested_course_id": details.get("course_id"),
            }

        # Get the parent course ID mapped to this instance
        actual_course_id = course_instance.course_id

        # 3. Verify the Challenge exists AND belongs to the parent course
        # Match the slug (handling potential space/dash mismatches). This is the
        # only lookup: the track and the reward use this same row.
        challenge = _resolve_challenge(challenge_slug)

        if not challenge:
            return {
                "success": False,
                "message": f"Couldn't identify challenge '{challenge_slug}'. Check the link and try again.",
            }

        # The ultimate validation: Does this challenge actually belong to this course?
        if challenge.course_id != actual_course_id:
            return {
                "success": False,
                "message": "This challenge does not belong to the specified course.",
            }

        # 4. Tighten uniqueness check: SAME user, SAME challenge, SAME course instance
        filters = {
            "user_id": user.id,
            "challenge_slug": challenge.slug,  # Using the canonical slug from the DB
            "course_instance": course_instance.id,  # Strictly checking the instance, not the course
        }

        existing_log = ChallengeLog.query.filter_by(**filters).first()

        if existing_log:
            return {
                "success": False,
                "message": _ALREADY_CLAIMED_MESSAGE,
                "timestamp": existing_log.timestamp,
            }

        # 5. Create new log with the strictly validated data
        challenge_log = ChallengeLog(
            user_id=user.id,
            domain=challenge.domain,
            challenge_slug=challenge.slug,
            course_id=actual_course_id,  # Verified parent course ID
            course_instance=course_instance.id,  # Verified instance ID
            timestamp=utcnow_naive(),
            helper=helper,
        )
        db.session.add(challenge_log)
        user.current_activity = f"Working on {challenge.name}"
        user.last_activity_time = utcnow_naive()
        # Flush (not commit) so a constraint violation surfaces here, while the
        # caller still owns the transaction.
        db.session.flush()

        return {
            "success": True,
            "message": "Challenge logged successfully",
            "timestamp": challenge_log.timestamp,
            "classroom_id": challenge.classroom_id or course_instance.classroom_id,
            "challenge_name": challenge.name,
            "challenge": challenge,
        }

    except IntegrityError:
        # Another request logged the same claim between our check and insert
        logger.warning(
            "Challenge claim rejected by the database for user %s slug %s",
            user_id,
            challenge_slug,
            exc_info=True,
        )
        db.session.rollback()
        return {"success": False, "message": _ALREADY_CLAIMED_MESSAGE}
    except Exception:
        # Log the real error server-side; never echo DB/driver text to the client
        logger.exception(
            "Challenge log failed for user %s slug %s", user_id, challenge_slug
        )
        db.session.rollback()
        return {"success": False, "message": _CLAIM_FAILED_MESSAGE}


def _update_user_ducks(user, challenge, duck_multiplier=1):
    """
    Stage the duck reward for a challenge on the user and return its size.

    ``challenge`` is the already-resolved Challenge (a slug string is also
    accepted and resolved with the same exact, case-insensitive lookup).
    Nothing is committed or rolled back here: the caller owns the transaction.
    """
    if not user:
        raise ValueError("User not found")

    challenge_slug = challenge if isinstance(challenge, str) else None
    if challenge_slug is not None:
        challenge = _resolve_challenge(challenge_slug)
    if not challenge:
        raise ValueError(f"Challenge '{challenge_slug}' not found in the database")

    duck_reward = challenge.value * duck_multiplier

    user.add_ducks(duck_reward, reason=f"Challenge: {challenge.slug}")

    return duck_reward


# ============================================================================
# ENROLLMENT HELPERS
# ============================================================================


def _enroll_user_in_classroom(user, classroom_id: str):
    """
    Insert a user_classrooms row for (user.id, classroom_id) if one does not
    already exist.  Emits a 'classroom_enrolled' WebSocket event to inform the
    frontend sidebar to update without a page reload.

    This is the ONLY student enrollment path — called exclusively from the
    challenge submission success route.
    """
    from application.models.classroom import Classroom, user_classrooms
    from sqlalchemy import insert, select

    try:
        # Check for existing enrollment
        already = db.session.execute(
            select(user_classrooms.c.classroom_id).where(
                user_classrooms.c.user_id == user.id,
                user_classrooms.c.classroom_id == classroom_id,
            )
        ).first()

        if already:
            return  # Idempotent — already enrolled

        classroom = db.session.get(Classroom, classroom_id)
        if not classroom:
            logger.warning(
                f"[Enrollment] Classroom '{classroom_id}' not found — skipping enrollment."
            )
            return

        db.session.execute(
            insert(user_classrooms).values(
                user_id=user.id,
                classroom_id=classroom_id,
                enrolled_at=utcnow_naive(),
            )
        )
        db.session.commit()
        logger.info(
            f"[Enrollment] User {user.id} enrolled in classroom '{classroom_id}'."
        )

        # Emit enrollment event via centralised helper so the sidebar updates live
        from application.socket_events import emit_classroom_enrolled

        emit_classroom_enrolled(user.id, classroom.to_dict())

    except Exception as exc:
        db.session.rollback()
        logger.exception(
            f"[Enrollment] Failed for user {user.id} → '{classroom_id}': {exc}"
        )
