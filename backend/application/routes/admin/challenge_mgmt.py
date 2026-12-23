import math

from application.decorators.admin_required import admin_only
from application.decorators.api_response import api_response
from application.extensions import db
from application.models.challenge import Challenge
from application.services.challenge_slug import SlugRenameError, rename_challenge_slug
from application.utilities.db_helpers import challenge_course_id
from flask import current_app, request
from sqlalchemy.exc import IntegrityError

from .blueprint import admin_bp


def _reward_value(raw):
    """Duck reward from a request payload: any finite number from 0 up, fractions included.

    A missing, empty or zero value means 1. Raises ValueError for anything else.
    """
    try:
        value = float(raw or 1)
    except TypeError as e:
        raise ValueError("value must be a number") from e
    if not math.isfinite(value):
        raise ValueError("value must be a finite number")
    if value < 0:
        raise ValueError("value must not be negative")
    return value


_NOT_AN_OBJECT = "Request body must be a JSON object."
_SLUG_ERROR = "slug must be non-blank text"
_SEQUENCE_ERROR = "sequence must be a whole number"
_TEXT_FIELDS = ("name", "domain", "difficulty", "description")


def _slug_value(raw):
    """``raw`` without surrounding space. Raises ValueError unless it is non-blank text."""
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError(_SLUG_ERROR)
    return raw.strip()


def _sequence_value(raw):
    """A position in a course: a whole number, or None when blank. Raises ValueError otherwise.

    SQLite would store any text in the Integer column, and it sorts after every number.
    """
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    if isinstance(raw, bool) or (isinstance(raw, float) and not raw.is_integer()):
        raise ValueError(_SEQUENCE_ERROR)
    try:
        value = int(raw)
    except (TypeError, ValueError) as e:
        raise ValueError(_SEQUENCE_ERROR) from e
    if abs(value) >= 2**31:
        raise ValueError(_SEQUENCE_ERROR)
    return value


def _text_error(data):
    """A message for the first text field of ``data`` that is something else, or None."""
    for field in _TEXT_FIELDS:
        if data.get(field) is not None and not isinstance(data[field], str):
            return f"{field} must be text"
    return None


@admin_bp.route("/challenges/bulk_add", methods=["POST"])
@admin_only
@api_response
def bulk_add_challenges():
    data = request.get_json()
    if not data:
        return "No data provided", 400
    if not isinstance(data, dict):
        return _NOT_AN_OBJECT, 400

    challenges = data.get("challenges", [])
    if not challenges:
        return "No challenges provided in the set", 400
    if not isinstance(challenges, list):
        return "challenges must be a list", 400

    added_count = 0
    skipped_count = 0
    errors = []

    for row, item in enumerate(challenges, start=1):
        if not isinstance(item, dict):
            skipped_count += 1
            errors.append(f"Row {row} is not a challenge object")
            continue
        name = item.get("name")
        slug = item.get("slug")
        description = item.get("description", "")

        # New required fields from CSV (with fallback to top-level payload)
        course_id = item.get("course_id") or data.get("course_id")
        domain = item.get("domain") or data.get("domain")
        difficulty = item.get("difficulty") or "medium"

        if not name or not slug or not course_id or not domain:
            skipped_count += 1
            errors.append(f"Missing required fields for challenge: {name or 'Unknown'}")
            continue

        problem = _text_error({**item, "domain": domain, "difficulty": difficulty})
        if problem:
            skipped_count += 1
            errors.append(f"{problem} (row {row})")
            continue

        try:
            slug = _slug_value(slug)
            sequence = _sequence_value(item.get("sequence"))
        except ValueError as e:
            skipped_count += 1
            errors.append(f"{e} (challenge: {name})")
            continue

        try:
            value = _reward_value(item.get("value"))
        except ValueError:
            skipped_count += 1
            errors.append(f"Invalid value for challenge: {name}")
            continue

        existing = Challenge.query.filter_by(slug=slug).first()
        if existing:
            skipped_count += 1
            continue

        try:
            course_id = challenge_course_id(course_id)
        except ValueError as e:
            skipped_count += 1
            errors.append(f"{e} (challenge: {name})")
            continue

        new_challenge = Challenge(
            name=name,
            slug=slug,
            domain=domain,
            difficulty=difficulty,
            value=value,
            course_id=course_id,
            sequence=sequence,
            description=description,
            is_active=True,
        )
        db.session.add(new_challenge)
        added_count += 1

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        current_app.logger.exception("Challenge bulk save failed")
        return "Database error.", 500

    return {
        "message": f"Successfully added {added_count} challenges. Skipped {skipped_count} existing or invalid entries.",
        "added": added_count,
        "skipped": skipped_count,
        "errors": errors,
    }


@admin_bp.route("/challenges/<course_id>", methods=["GET"])
@admin_only
@api_response
def get_challenges_for_course(course_id):
    domain = request.args.get("domain")
    query = Challenge.query.filter_by(course_id=course_id)
    if domain:
        query = query.filter_by(domain=domain)

    # Sort by sequence (handling nulls) then id
    challenges = query.order_by(Challenge.sequence.asc(), Challenge.id.asc()).all()

    return {
        "challenges": [
            {
                "id": c.id,
                "name": c.name,
                "slug": c.slug,
                "domain": c.domain,
                "sequence": c.sequence,
                "description": c.description
            }
            for c in challenges
        ]
    }


@admin_bp.route("/challenges/reorder", methods=["PUT"])
@admin_only
@api_response
def reorder_challenges():
    data = request.get_json()
    if not isinstance(data, dict) or not isinstance(data.get("updates"), list):
        return "Updates list is required", 400

    # Every entry is read before any row changes: a bad one changes nothing
    changes = []
    for update in data["updates"]:
        if not isinstance(update, dict):
            return "Each update must be an object", 400
        chal_id = update.get("id")
        try:
            seq = _sequence_value(update.get("sequence"))
        except ValueError as e:
            return str(e), 400
        if chal_id is None or seq is None:
            continue
        if not isinstance(chal_id, int) or isinstance(chal_id, bool):
            return "id must be a whole number", 400
        changes.append((chal_id, seq))

    updated_count = 0
    for chal_id, seq in changes:
        chal = db.session.get(Challenge, chal_id)
        if chal:
            chal.sequence = seq
            updated_count += 1

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        current_app.logger.exception("Challenge bulk save failed")
        return "Database error.", 500

    return {"message": f"Successfully updated sequences for {updated_count} challenges."}


@admin_bp.route("/challenges/all_grouped", methods=["GET"])
@admin_only
@api_response
def get_all_challenges_grouped():
    challenges = Challenge.query.order_by(Challenge.course_id, Challenge.sequence.asc(), Challenge.id.asc()).all()
    grouped = {}
    for c in challenges:
        if c.course_id not in grouped:
            grouped[c.course_id] = []
        grouped[c.course_id].append({
            "id": c.id,
            "name": c.name,
            "slug": c.slug,
            "domain": c.domain,
            "difficulty": c.difficulty,
            "value": c.value,
            "sequence": c.sequence,
            "description": c.description,
            "course_id": c.course_id,
        })
    return {"challenges": grouped}


@admin_bp.route("/challenges/add", methods=["POST"])
@admin_only
@api_response
def add_challenge():
    data = request.get_json()
    if not data:
        return "No data provided", 400
    if not isinstance(data, dict):
        return _NOT_AN_OBJECT, 400
    name = data.get("name")
    slug = data.get("slug")
    course_id = data.get("course_id")
    if not name or not slug or not course_id:
        return "name, slug, and course_id are required", 400
    problem = _text_error(data)
    if problem:
        return problem, 400
    try:
        slug = _slug_value(slug)
        sequence = _sequence_value(data.get("sequence"))
    except ValueError as e:
        return str(e), 400

    if Challenge.query.filter_by(slug=slug).first():
        return "Challenge with this slug already exists", 400

    try:
        value = _reward_value(data.get("value"))
    except ValueError:
        return "value must be a number", 400

    try:
        course_id = challenge_course_id(course_id)
    except ValueError as e:
        return str(e), 400

    c = Challenge(
        name=name,
        slug=slug,
        course_id=course_id,
        domain=data.get("domain", "codecombat.com"),
        difficulty=data.get("difficulty", "medium"),
        value=value,
        sequence=sequence,
        description=data.get("description", ""),
        is_active=True
    )
    db.session.add(c)
    db.session.commit()
    return {"message": "Challenge added successfully", "id": c.id}


@admin_bp.route("/challenges/edit/<int:id>", methods=["PUT"])
@admin_only
@api_response
def edit_challenge(id):
    c = db.session.get(Challenge, id)
    if not c:
        return "Challenge not found", 404

    data = request.get_json()
    if not data:
        return "No data provided", 400
    if not isinstance(data, dict):
        return _NOT_AN_OBJECT, 400
    problem = _text_error(data)
    if problem:
        return problem, 400

    slug = data.get("slug")
    try:
        if "sequence" in data:
            sequence = _sequence_value(data["sequence"])
        # An unchanged slug is taken as stored, whatever its shape
        if "slug" in data and slug != c.slug:
            slug = _slug_value(slug)
    except ValueError as e:
        return str(e), 400

    if "value" in data:
        try:
            value = _reward_value(data["value"])
        except ValueError:
            return "value must be a number", 400

    if "course_id" in data:
        try:
            course_id = challenge_course_id(data["course_id"], stored=c.course_id)
        except ValueError as e:
            return str(e), 400

    renamed = bool(slug) and slug != c.slug
    logs_moved = 0
    if slug:
        existing = Challenge.query.filter(Challenge.slug == slug, Challenge.id != id).first()
        if existing:
            return "Challenge with this slug already exists", 400
        # Logs, project templates and level games refer to a challenge by its slug
        # as text, so they move with it in this transaction (or the rename is refused).
        try:
            logs_moved = rename_challenge_slug(c, slug)
        except SlugRenameError as e:
            db.session.rollback()
            return e.message, e.status

    if "name" in data: c.name = data["name"]
    if "course_id" in data: c.course_id = course_id
    if "domain" in data: c.domain = data["domain"]
    if "difficulty" in data: c.difficulty = data["difficulty"]
    if "value" in data: c.value = value
    if "sequence" in data: c.sequence = sequence
    if "description" in data: c.description = data["description"]

    try:
        db.session.commit()
    except IntegrityError:
        # Only a rename can collide here: a log or another challenge took the new
        # slug between the checks above and the commit.
        db.session.rollback()
        if not renamed:
            raise
        return "The slug was taken while the rename was saved. Nothing was changed.", 409
    result = {"message": "Challenge updated successfully"}
    if renamed:
        result["logs_moved"] = logs_moved
    return result


@admin_bp.route("/challenges/<int:id>", methods=["DELETE"])
@admin_only
@api_response
def delete_challenge(id):
    c = db.session.get(Challenge, id)
    if not c:
        return "Challenge not found", 404
    db.session.delete(c)
    db.session.commit()
    return {"message": "Challenge deleted successfully"}
