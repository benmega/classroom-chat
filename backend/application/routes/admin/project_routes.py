import logging
import math

from application.decorators.admin_required import admin_only
from application.extensions import db, limiter
from application.models.project import (
    DEFAULT_PROJECT_TYPE,
    INVALID_PROJECT_TYPE_MESSAGE,
    Project,
    read_project_type,
)
from application.models.user import User
from application.services.comment_generator import (
    CommentGenerationError,
    generate_project_comment,
)
from application.services.email_service import send_admin_email
from application.utilities.spa import frontend_url
from flask import jsonify, request
from sqlalchemy import case, func
from sqlalchemy.orm import joinedload

from .blueprint import admin_bp
from .user_mgmt import MAX_ADMIN_ADJUSTMENT

logger = logging.getLogger(__name__)

# Page size of the filters other than "pending" when ?limit= is not given, and the largest
# page any filter can be asked for. The review queue ("pending") is returned whole unless
# a limit is asked for, because the review page works through all of it.
DEFAULT_PROJECTS_LIMIT = 100
MAX_PROJECTS_LIMIT = 200


@admin_bp.route("/manage-projects", methods=["GET"])
@admin_only
def manage_projects():
    filter_type = request.args.get("filter", "pending")

    # Both counts in one query
    pending_count, total_count = db.session.query(
        func.coalesce(func.sum(case((Project.status == "pending", 1), else_=0)), 0),
        func.count(Project.id),
    ).one()

    query = Project.query
    if filter_type == "pending":
        query = query.filter(Project.status == "pending")
    elif filter_type == "rejected":
        query = query.filter(Project.status == "rejected")
    elif filter_type == "approved":
        query = query.filter(Project.status == "approved")

    limit = request.args.get("limit", type=int)
    if limit is None:
        limit = None if filter_type == "pending" else DEFAULT_PROJECTS_LIMIT
    else:
        limit = max(1, min(limit, MAX_PROJECTS_LIMIT))

    # The review queue goes by the latest submission, so a resubmitted project is not
    # filed under the day it was first made
    if filter_type == "pending":
        query = query.order_by(func.coalesce(Project.submitted_at, Project.created_at).desc())

    # to_dict() reads each project's student: load them with the projects
    query = query.options(joinedload(Project.user)).order_by(Project.id.desc())
    if limit is not None:
        page = max(1, request.args.get("page", 1, type=int))
        query = query.limit(limit).offset((page - 1) * limit)
    projects = query.all()

    return jsonify(
        {
            "status": "success",
            "data": {
                "projects": [p.to_dict() for p in projects],
                "pending_count": int(pending_count),
                "total_count": total_count,
            },
        }
    )


def _complete_linked_challenge(student, project):
    """Complete the Challenge linked to the project's template, if any.

    The template is resolved by ``project.template_id`` first; projects
    created before that column existed (or by clients that never set it) fall
    back to the unique template name. Returns (newly_completed, challenge_slug,
    failed); challenge_slug is the linked challenge whether or not it was new,
    so the admin UI can tell "already completed" from "not linked", and failed
    is True when the completion raised.
    Never raises: a problem here must not undo the project approval.
    """
    import logging

    from application.models.challenge import Challenge
    from application.models.project_template import ProjectTemplate
    from application.services.challenge_completion import grant_challenge_completion

    try:
        template = None
        if project.template_id:
            template = db.session.get(ProjectTemplate, project.template_id)
        if template is None:
            # By name only a live template counts: a deleted one is retired
            template = ProjectTemplate.query.filter_by(name=project.name, is_active=True).first()
        if not template or not template.challenge_slug:
            return False, None, False
        challenge = Challenge.query.filter_by(slug=template.challenge_slug).first()
        if not challenge:
            return False, None, False

        from application.models.configuration import Configuration

        config = Configuration.get_current()
        # An unset multiplier means no scaling; a configured 0 stays 0, as on the challenge routes
        multiplier = config.duck_multiplier if config else None
        if multiplier is None:
            multiplier = 1
        if student.has_double_duck:
            multiplier *= 2

        created = grant_challenge_completion(
            student,
            challenge,
            reason=f"Project approved: {project.name}",
            duck_multiplier=multiplier,
            evaluate=False,  # the caller runs evaluate_user right after
        )
        return created, challenge.slug, False
    except Exception:
        db.session.rollback()
        logging.getLogger(__name__).exception(
            "Failed to complete linked challenge for project %s", project.id
        )
        return False, None, True


def _packet_reward(data):
    """The packets an approval awards (0.006 when the request names none), or None
    when the value is not a finite number from 0 to MAX_ADMIN_ADJUSTMENT."""
    raw = data.get("packet_reward", 0.006)
    if isinstance(raw, bool):
        return None
    try:
        value = float(raw)
    except (TypeError, ValueError, OverflowError):
        return None
    return value if math.isfinite(value) and 0 <= value <= MAX_ADMIN_ADJUSTMENT else None


@admin_bp.route("/handle-project-review/<int:project_id>", methods=["POST"])
@admin_only
def handle_project_review(project_id):
    project = Project.query.get_or_404(project_id)

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(
            {"status": "error", "message": "Request body must be a JSON object."}
        ), 400
    action = data.get("action")
    comment = data.get("teacher_comment")
    if comment is not None and not isinstance(comment, str):
        return jsonify({"status": "error", "message": "teacher_comment must be text."}), 400
    reason = (comment or "").strip()

    if action == "reject":
        if not reason:
            return jsonify(
                {"status": "error", "message": "A reason is required to request a revision."}
            ), 400
        # Retract previously awarded packets if any
        if project.packets_awarded and project.packets_awarded > 0:
            student = project.user
            if student:
                note = f"Project sent back: {project.name}"
                if not student.add_packets(
                    -project.packets_awarded, min_balance=0.0, reason=note
                ):
                    # Part of it is spent already: take what is left. The refused update
                    # holds the write lock, so nobody else can spend it meanwhile.
                    db.session.refresh(student, ["packets"])
                    student.add_packets(-(student.packets or 0.0), reason=note)

        project.packets_awarded = 0.0
        project.status = "rejected"
        project.teacher_comment = reason
        db.session.commit()
        return jsonify(
            {
                "status": "success",
                "message": f"Project '{project.name}' marked for revision.",
            }
        )
    elif action == "approve":
        # Decoupled packets: handle reward input
        packet_reward = _packet_reward(data)
        if packet_reward is None:
            return jsonify(
                {
                    "status": "error",
                    "message": f"packet_reward must be a number from 0 to {MAX_ADMIN_ADJUSTMENT}.",
                }
            ), 400
        student = project.user
        newly_approved = project.status != "approved"
        if student:
            previous_award = project.packets_awarded or 0.0
            student.add_packets(
                packet_reward - previous_award,
                reason=(
                    f"Project award changed: {project.name}"
                    if previous_award
                    else f"Project approved: {project.name}"
                ),
            )

        project.packets_awarded = packet_reward
        project.teacher_comment = reason or None
        project.status = "approved"
        db.session.commit()

        # Mini-project templates can be linked to a Challenge (e.g. the 3D
        # modeling track): approving the project completes that challenge.
        challenge_completed = False
        completed_challenge_slug = None
        challenge_failed = False
        if student:
            challenge_completed, completed_challenge_slug, challenge_failed = (
                _complete_linked_challenge(student, project)
            )

        # The approval is committed: these side effects must not fail the request.
        # Awarding is idempotent, so approving again re-runs it after a failure.
        if student:
            from application.services.achievement_engine import evaluate_user_safely

            evaluate_user_safely(student, force=True)

        if newly_approved:
            try:
                student_nickname = student.nickname if student else "A student"
                student_slug = student.slug if student else ""
                possessive = student.pronoun_forms[2] if student else "their"

                profile_link = frontend_url(f"profile/{student_slug}")

                subject = f"Project Approved: {project.name}"
                body = f"We are pleased to inform you that {student_nickname} has successfully completed a new project: {project.name}.\n\nYou can review {possessive} accomplishment at the link below:\n{profile_link}"
                send_admin_email(subject, body)
            except Exception:
                logger.exception("Could not send the approval email for project %s", project_id)

        return jsonify(
            {
                "status": "success",
                "message": f"Project '{project.name}' approved with {packet_reward:.3f} packets.",
                "challenge_completed": challenge_completed,
                "challenge_slug": completed_challenge_slug,
                "challenge_failed": challenge_failed,
            }
        )

    return jsonify({"status": "error", "message": "Invalid action."}), 400


@admin_bp.route("/generate-project-comment/<int:project_id>", methods=["POST"])
@admin_only
@limiter.limit("60 per hour")
def generate_project_comment_route(project_id):
    """Draft a parent-facing teacher comment for a project; nothing is saved."""
    project = Project.query.get_or_404(project_id)
    try:
        comment = generate_project_comment(project)
    except CommentGenerationError as error:
        return jsonify({"status": "error", "message": error.message}), error.status
    return jsonify({"status": "success", "data": {"comment": comment}})


@admin_bp.route("/assign-project", methods=["POST"])
@admin_only
def assign_project():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(
            {"status": "error", "message": "Request body must be a JSON object."}
        ), 400

    user_id = data.get("user_id")
    name = data.get("name")

    if not user_id or not name:
        return jsonify(
            {"status": "error", "message": "Student ID and Project Name are required."}
        ), 400

    # SQLite does not enforce the foreign key: an unknown id would make an orphan project
    digits = str(user_id)
    student = db.session.get(User, int(digits)) if digits.isdecimal() and len(digits) < 19 else None
    if student is None or student.role != "student":
        return jsonify({"status": "error", "message": "Choose an existing student."}), 400

    description = data.get("description")
    link = data.get("link")
    github_link = data.get("github_link")
    video_url = data.get("video_url")
    code_snippet = data.get("code_snippet")
    image_url = data.get("image_url")

    from application.models.project_template import ProjectTemplate

    template_id = data.get("template_id")
    matched_template = None
    if template_id is not None and template_id != "":
        try:
            matched_template = db.session.get(ProjectTemplate, int(template_id))
        except (ValueError, TypeError):
            matched_template = None
        if not matched_template:
            return jsonify({"status": "error", "message": "Invalid template."}), 400
    else:
        matched_template = ProjectTemplate.query.filter_by(name=name, is_active=True).first()
    project_type = read_project_type(
        data.get("project_type"),
        matched_template.project_type if matched_template else DEFAULT_PROJECT_TYPE,
    )
    if project_type is None:
        return jsonify({"status": "error", "message": INVALID_PROJECT_TYPE_MESSAGE}), 400

    project = Project(
        user_id=student.id,
        name=name,
        template_id=matched_template.id if matched_template else None,
        project_type=project_type,
        description=description,
        link=link,
        github_link=github_link,
        video_url=video_url,
        code_snippet=code_snippet,
        image_url=image_url,
        status="pending",
    )

    db.session.add(project)
    db.session.commit()

    return jsonify(
        {
            "status": "success",
            "message": f"Project '{name}' has been assigned to student #{user_id}.",
        }
    )
