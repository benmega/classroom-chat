import contextlib
import os
import re
import tempfile
import threading
import time
from io import BytesIO

from application.config import Config
from application.decorators.api_response import api_response
from application.extensions import csrf, db, limiter
from application.models.achievements import UserAchievement
from application.models.project import (
    DEFAULT_PROJECT_TYPE,
    INVALID_PROJECT_TYPE_MESSAGE,
    Project,
    read_project_type,
)
from application.models.project_file import PROJECT_FILES_DIR, ProjectFile
from application.models.project_template import ProjectTemplate
from application.models.skill import Skill
from application.models.user import MIN_PASSWORD_LENGTH, User, save_new_user
from application.models.user_certificate import UserCertificate
from application.services import two_factor
from application.utilities.db_helpers import is_reserved_username
from application.utilities.helper_functions import allowed_file, get_s3_client, utcnow_naive
from application.utilities.image_upload import (
    AVATAR_MAX_EDGE,
    PROJECT_MAX_EDGE,
    ImageUploadError,
    delete_stored_image,
    save_validated_image,
)
from application.utilities.project_files import (
    ProjectFileError,
    file_ids_to_remove,
    served_content_type,
    store_project_files,
    uploads_from,
)
from application.utilities.stored_files import remove_unless_committed, stored_file_path
from flask import (
    Blueprint,
    abort,
    current_app,
    flash,
    jsonify,
    redirect,
    request,
    send_file,
    send_from_directory,
    session,
    url_for,
)
from flask_limiter.util import get_remote_address
from flask_wtf import FlaskForm
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import selectinload
from werkzeug.datastructures import MultiDict
from werkzeug.utils import secure_filename
from wtforms import PasswordField, StringField, SubmitField
from wtforms.validators import DataRequired

user = Blueprint("user", __name__)


from application.decorators.login_required import require_login


class LoginForm(FlaskForm):
    username = StringField(
        "Username",
        validators=[DataRequired()],
        render_kw={"id": "username", "required": "required"},
    )
    password = PasswordField(
        "Password",
        validators=[DataRequired()],
        render_kw={"id": "password", "required": "required"},
    )
    submit = SubmitField("Login", render_kw={"class": "login-button"})


@csrf.exempt
@user.route("/login", methods=["GET", "POST"])
@limiter.limit(
    "10 per minute; 100 per hour", methods=["POST"], key_func=get_remote_address
)
def login():
    if request.is_json:
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            data = {}
        username = str(data.get("username") or "").lower()
        password = str(data.get("password") or "")
    else:
        # Not built for JSON: the form reads a JSON body too, and fails on a non-object one
        form = LoginForm()
        if form.validate_on_submit():
            username = form.username.data.lower()
            password = form.password.data
        else:
            username = None
            password = None

    if username and password:
        user_obj = User.query.filter_by(username=username).first()

        if user_obj and user_obj.check_password(password):
            if not user_obj.is_approved and user_obj.role != 'admin':
                if request.is_json:
                    return {
                        "error": "Your account is awaiting admin approval.",
                        "is_approved": False,
                    }, 403
                flash("Your account is awaiting admin approval.", "warning")
                return redirect(url_for("user.login"))

            base_ducks = user_obj.daily_duck_base(password)
            if two_factor.required(user_obj):
                # Not signed in yet: the code step (login_two_factor) does that
                return two_factor.begin(user_obj, base_ducks), 200

            awarded = _sign_in(user_obj, base_ducks)

            if request.is_json:
                return _signed_in_answer(user_obj, base_ducks, awarded), 200

            flash("Login successful!", "success")
            if awarded:
                flash("Welcome! Daily duck awarded.", "success")
            return redirect(url_for("general.index"))
        else:
            if request.is_json:
                return {"error": "Invalid username or password."}, 401
            flash("Invalid username or password.", "error")
            return "Invalid username or password.", 200

    if request.is_json or request.accept_mimetypes.accept_json:
        if request.method == "POST":
            return {"error": "Username and password are required."}, 400
        return {"error": "Method not allowed for JSON. Use POST to login."}, 405
    return "Login Page", 200


def _sign_in(user_obj, base_ducks):
    """Start ``user_obj``'s session; return whether today's daily duck was awarded."""
    session["user"] = user_obj.id
    session.permanent = True
    two_factor.forget()
    User.set_online(user_obj.id)

    awarded = user_obj.award_daily_duck(amount=base_ducks)
    if awarded:
        db.session.commit()

    from application.services.achievement_engine import evaluate_user
    evaluate_user(user_obj)
    return awarded


def _signed_in_answer(user_obj, base_ducks, awarded):
    return {
        "user": user_obj.to_dict(),
        "awarded_duck": awarded,
        "daily_ducks": user_obj.daily_duck_total(base_ducks) if awarded else 0,
    }


def _two_factor_limit_key():
    """Code attempts are limited per account as well as per address."""
    return f"two-factor:{two_factor.pending_user_id() or get_remote_address()}"


@user.route("/login/two-factor", methods=["POST"])
@limiter.limit("10 per minute; 100 per hour", key_func=get_remote_address)
@limiter.limit("10 per 10 minutes; 30 per hour", key_func=_two_factor_limit_key)
def login_two_factor():
    """The code step of an admin's login: a code from their authenticator app."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    try:
        user_obj, base_ducks = two_factor.finish(data.get("code"))
    except two_factor.TwoFactorError as error:
        answer = {"error": str(error)}
        if error.expired:
            answer["expired"] = True
        return answer, 401

    awarded = _sign_in(user_obj, base_ducks)
    two_factor.mark_verified(user_obj)
    return _signed_in_answer(user_obj, base_ducks, awarded), 200


@user.route("/api/auth/status", methods=["GET"])
@api_response
def auth_status():
    try:
        user_id = session.get("user")
        if user_id:
            user_obj = db.session.get(User, user_id)
            if user_obj:
                return {"logged_in": True, "user": user_obj.to_dict_auth()}
        return {"logged_in": False}, 200
    except Exception as e:
        current_app.logger.error(f"Auth status error: {e!s}", exc_info=True)
        return {
            "logged_in": False,
            "error": "Internal server error during auth check",
        }, 500



@user.route("/api/auth/tutorial/complete", methods=["POST"])
@require_login
@api_response
def tutorial_complete():
    try:
        user_id = session.get("user")
        if user_id:
            user_obj = db.session.get(User, user_id)
            if user_obj:
                user_obj.has_seen_tutorial = True
                db.session.commit()
                return {
                    "message": "Tutorial marked as seen",
                    "has_seen_tutorial": True,
                }, 200
        return {"error": "Unauthorized"}, 401
    except Exception as e:
        current_app.logger.error(f"Error completing tutorial: {e!s}", exc_info=True)
        return {"error": "Internal server error"}, 500


@csrf.exempt
@user.route("/logout", methods=["POST"])
def logout():
    user_id = session.get("user")
    # Checked for a CSRF token here rather than by the automatic hook: a
    # session that has already expired has no token left to validate and
    # nothing to end, so it is answered as signed out instead of with a 400.
    if request.method == "POST" and user_id and current_app.config["WTF_CSRF_ENABLED"]:
        csrf.protect()
    # The session ends first: a failure in the clean-up below (a locked
    # database, say) must not leave the user signed in.
    session.pop("user", None)
    two_factor.forget()
    if user_id:
        # An open socket keeps the rooms and session it had at handshake time,
        # so it must not outlive this login (a different user may sign in next)
        from application.socket_events import disconnect_user_sockets

        try:
            disconnect_user_sockets(user_id)
            User.set_online(user_id, False)
        except Exception:
            db.session.rollback()
            current_app.logger.exception("Logout clean-up failed for user %s", user_id)

    if request.is_json or request.accept_mimetypes.accept_json:
        return jsonify({"status": "success", "message": "Logged out"}), 200
    flash("You have been logged out.", "success")
    return redirect("/login")


@csrf.exempt
@user.route("/signup", methods=["POST"])
@limiter.limit("5 per minute; 30 per hour", key_func=get_remote_address)
@api_response
def signup():
    data = request.get_json()
    if not isinstance(data, dict):
        data = {}
    username = data.get("username")
    password = data.get("password")
    if not isinstance(username, str) or not isinstance(password, str):
        return "Username and password are required.", 400
    username = username.strip().lower()

    if not username or not password:
        return "Username and password are required.", 400

    if len(password) < MIN_PASSWORD_LENGTH:
        return f"Password must be at least {MIN_PASSWORD_LENGTH} characters long.", 400

    if not re.fullmatch(r"[a-z0-9_]{3,30}", username):
        return (
            "Username must be 3-30 chars: lowercase letters, numbers, or underscores only.",
            400,
        )

    # A reserved name is answered exactly like a taken one, so the reply does
    # not reveal which names are in use.
    if is_reserved_username(username) or User.query.filter_by(username=username).first():
        return "Username already exists.", 409

    try:
        new_user = User(username=username, is_approved=False)
        new_user.set_password(password)
        save_new_user(new_user)
        return {"message": "Account created! Awaiting admin approval."}, 201
    except Exception as e:
        db.session.rollback()
        current_app.logger.exception(f"Error during signup: {e}")
        return "An error occurred during registration.", 500


@user.route("/profile", methods=["GET"])
@api_response
def profile():
    user_id = session.get("user")
    if not user_id:
        return "Authentication required. Please log in.", 401

    user_obj = (
        User.query.options(
            selectinload(User.skills),
            selectinload(User.projects),
            selectinload(User.certificates).selectinload(UserCertificate.achievement),
            selectinload(User.achievements).selectinload(UserAchievement.achievement),
            selectinload(User.notes),
        )
        .filter_by(id=user_id)
        .first()
    )
    if not user_obj:
        return "User not found", 404

    if request.accept_mimetypes.best == "application/json" or request.is_json:
        return {"target": user_obj.to_dict(), "viewer": user_obj.to_dict_summary()}

    return redirect("/profile")


@user.route("/profile/<slug>", methods=["GET"])
@api_response
def view_user_profile(slug):
    # Intentionally public: profile pages are shareable, and this tradeoff is
    # disclosed and accepted during onboarding.
    # Determine who is looking at the page
    viewer_id = session.get("user")
    viewer = db.session.get(User, viewer_id) if viewer_id else None

    # Use slug column for the lookup
    target_profile = (
        User.query.options(
            selectinload(User.skills),
            selectinload(User.projects),
            selectinload(User.certificates).selectinload(UserCertificate.achievement),
            selectinload(User.achievements).selectinload(UserAchievement.achievement),
            selectinload(User.notes),
        )
        .filter_by(slug=slug)
        .first_or_404()
    )

    if request.accept_mimetypes.best == "application/json" or request.is_json:
        return {
            "target": target_profile.to_dict(),
            "viewer": viewer.to_dict_summary() if viewer else None,
        }

    return redirect(f"/profile/{slug}")


@user.route("/profile/<slug>/course-progress", methods=["GET"])
@api_response
def view_course_progress(slug):
    # Public like the profile it is cut from: what the learning-path pages read,
    # without the skills, notes and contribution grid of the whole profile
    target = (
        User.query.options(
            selectinload(User.projects),
            selectinload(User.certificates).selectinload(UserCertificate.achievement),
            selectinload(User.achievements).selectinload(UserAchievement.achievement),
        )
        .filter_by(slug=slug)
        .first_or_404()
    )
    return {
        "target": {
            "id": target.id,
            "slug": target.slug,
            "active_track": target.active_track,
            "projects": [p.to_dict() for p in target.projects],
            "certificates": [c.to_dict() for c in target.certificates],
            "achievements": [a.to_dict() for a in target.achievements],
            "course_progress": target.get_course_progress_data(),
        }
    }


@user.route("/edit_profile", methods=["GET", "POST"])
@require_login
@api_response
def edit_profile():
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)
    if not user_obj:
        session.clear()  # the account behind this session is gone
        return "Not authenticated.", 401

    if request.method == "POST":
        new_picture = None
        data = request.get_json(silent=True) if request.is_json else request.form
        if not isinstance(data, (dict, MultiDict)):
            return "Invalid request body.", 400
        skills = _submitted_skills(data)
        if skills is _INVALID_SKILLS:
            return "Skills must be a list of names.", 400
        text_error = _profile_text_error(user_obj, data)
        if text_error:
            return text_error, 400
        try:
            old_picture = user_obj.profile_picture
            # 1. Update Basic Info (Password, IP)
            if not update_basic_user_info(user_obj, data):
                return "Passwords do not match.", 400

            # 2. Update Skills (Clear and Re-add) - only when skills were sent
            if skills is not None:
                clear_user_skills(user_obj)
                add_user_skills(user_obj, skills)

            # 3. Handle Profile Picture (if uploaded via this form, currently only form-data)
            if not request.is_json:
                new_picture = handle_profile_picture_upload(user_obj)

            db.session.commit()
            # Only once the new picture is committed is the old file safe to remove.
            if new_picture:
                delete_profile_picture_file(old_picture)
            return {"message": "Account settings updated successfully!"}, 200

        except ImageUploadError as e:
            db.session.rollback()
            return e.message, e.status
        except Exception as e:
            db.session.rollback()
            if new_picture:
                delete_profile_picture_file(new_picture)
            current_app.logger.exception(f"Error during profile update: {e}")
            return "An error occurred while updating the profile.", 500

    if request.accept_mimetypes.best == "application/json" or request.is_json:
        return {"user": user_obj.to_dict()}
    return redirect("/edit-profile")


@user.route("/api/parent-code", methods=["GET"])
@require_login
@api_response
def get_parent_connection_code():
    """Returns the student's connection code for parents to use."""
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    if not user_obj:
        return "User not found", 404

    if user_obj.role in ("parent", "observer"):
        return "Parents cannot use connection codes.", 400

    code = user_obj.get_connection_code()
    db.session.commit()

    return {
        "connection_code": code,
        "student_id": user_obj.id,
        "username": user_obj.username,
        "nickname": user_obj.nickname,
    }


_TEMPLATE_ID_ABSENT = object()


def _read_template_id(data):
    """Parse the optional ``template_id`` form field.

    Returns ``(value, error)``. ``value`` is ``_TEMPLATE_ID_ABSENT`` when the
    field was not sent, ``None`` when it was sent empty/"null" (custom project)
    and otherwise the id of an existing ProjectTemplate. ``error`` is a
    ``(message, status)`` tuple for invalid input.
    """
    from application.models.project_template import ProjectTemplate

    if "template_id" not in data:
        return _TEMPLATE_ID_ABSENT, None
    raw = data.get("template_id")
    if raw is None or str(raw).strip().lower() in ("", "null", "none", "undefined"):
        return None, None
    try:
        template_id = int(str(raw).strip())
    except (TypeError, ValueError):
        return None, ("Invalid template.", 400)
    if not db.session.get(ProjectTemplate, template_id):
        return None, ("Invalid template.", 400)
    return template_id, None


_PROJECT_SAVE_FAILED_MESSAGE = "Could not save the project right now. Please try again."


def _commit_project():
    """Commit a project save; False (rolled back, logged) when the database refuses it."""
    try:
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()  # the files written for the save go with it
        current_app.logger.exception("Could not commit a project save")
        return False
    return True


@user.route("/project/new", methods=["GET", "POST"])
@require_login
@api_response
def new_project():
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    if request.method == "POST":
        if getattr(user_obj, "role", "") in ("parent", "observer"):
            return "Observers cannot create projects.", 403
        data = request.form  # Using form because of file uploads
        # Defense: Strip any local file paths if somehow provided
        name = (data.get("name") or "").split("\\")[-1].split("/")[-1].strip()

        if not name:
            return "Project name is required.", 400

        target_user_id = user_id
        if getattr(user_obj, "role", "") == "admin":
            target_user_id = data.get("student_id") or user_id

        target_user = db.session.get(User, target_user_id)
        if not target_user:
            return "Invalid student selection.", 400

        template_id, template_error = _read_template_id(data)
        if template_error:
            return template_error
        if template_id is _TEMPLATE_ID_ABSENT:
            # Older clients only send the name: link when it exactly matches.
            matched = ProjectTemplate.query.filter_by(name=name, is_active=True).first()
            template_id = matched.id if matched else None

        # A project sent without a type takes the type of its template
        template = db.session.get(ProjectTemplate, template_id) if template_id else None
        project_type = read_project_type(
            data.get("project_type"),
            template.project_type if template else DEFAULT_PROJECT_TYPE,
        )
        if project_type is None:
            return INVALID_PROJECT_TYPE_MESSAGE, 400

        new_proj = Project(
            name=name,
            description=data.get("description"),
            link=data.get("link"),
            github_link=data.get("github_link"),
            video_url=data.get("video_url"),
            code_snippet=data.get("code_snippet"),
            teacher_comment=(
                data.get("teacher_comment")
                if getattr(user_obj, "role", "") == "admin"
                else None
            ),
            user_id=target_user.id,
            template_id=template_id,
            project_type=project_type,
            status="pending",
        )

        db.session.add(new_proj)

        target_user.current_activity = f"Working on project: {new_proj.name}"
        target_user.last_activity_time = utcnow_naive()

        db.session.flush()

        try:
            store_project_files(new_proj, uploads_from(request.files), file_ids_to_remove(data))
        except ProjectFileError as e:
            db.session.rollback()  # the new project is not kept, nor any file stored for it
            return e.message, e.status

        if "project_image" in request.files:
            file = request.files["project_image"]
            if file and file.filename != "":
                try:
                    filename = handle_project_image_upload(file)
                except ImageUploadError as e:
                    db.session.rollback()  # the new project is not kept, nor the files stored for it
                    return e.message, e.status
                remove_unless_committed(db.session, f"projects/{filename}")
                new_proj.image_url = f"/user/project_images/{filename}"

        if not _commit_project():
            return _PROJECT_SAVE_FAILED_MESSAGE, 500

        # The project is saved: the video goes first, and a failed evaluation
        # must not make the student resubmit.
        video_started = False
        if "project_video" in request.files:
            video_file = request.files["project_video"]
            if video_file.filename != "":
                video_started = start_video_upload_thread(
                    video_file, user_obj, name, project_id=new_proj.id
                )

        from application.services.achievement_engine import evaluate_user_safely
        evaluate_user_safely(target_user)

        return {
            "message": "Project created successfully!",
            "project_id": new_proj.id,
            "video_processing": video_started,
        }

    # GET logic
    if request.is_json or request.accept_mimetypes.accept_json:
        # Only three columns are needed for the picker: no full User rows
        student_list = (
            [
                {"id": uid, "username": username, "slug": slug}
                for uid, username, slug in db.session.query(
                    User.id, User._username, User.slug
                ).order_by(User.id)
            ]
            if getattr(user_obj, "role", "") == "admin"
            else None
        )
        return {"students": student_list}

    return redirect("/project/new")


@user.route("/project/edit/<int:project_id>", methods=["GET", "POST"])
@require_login
@api_response
def edit_project(project_id):
    user_id = session.get("user")
    current_user = db.session.get(User, user_id)
    project = db.get_or_404(Project, project_id)

    if project.user_id != user_id and getattr(current_user, "role", "") != "admin":
        return "You do not have permission to edit this project.", 403

    if request.method == "POST":
        data = request.form  # Using form because of file uploads
        action = data.get("action")

        if action == "delete":
            image_url = project.image_url
            video_url = project.video_url
            db.session.delete(project)
            db.session.commit()
            _delete_project_image_if_unreferenced(image_url)
            _delete_project_video_if_unreferenced(video_url)
            return {"message": "Project deleted successfully."}

        if action == "upload_video":
            video_file = request.files.get("project_video")
            if not video_file or not video_file.filename:
                return "No video file provided.", 400
            video_started = start_video_upload_thread(
                video_file, current_user, project.name, project_id=project.id
            )
            if not video_started:
                return "Invalid video file format.", 400
            return {
                "message": "Video upload started.",
                "project": project.to_dict(),
                "video_processing": True,
            }

        template_id, template_error = _read_template_id(data)
        if template_error:
            return template_error
        project_type = read_project_type(data.get("project_type"), project.project_type)
        if project_type is None:
            return INVALID_PROJECT_TYPE_MESSAGE, 400

        # Default action is save
        # Strip local paths if somehow accidentally passed
        name = (data.get("name") or "").split("\\")[-1].split("/")[-1].strip()
        if not name:
            return "Project name is required.", 400
        project.name = name
        project.description = data.get("description")
        project.link = data.get("link")
        project.github_link = data.get("github_link")
        # The upload thread writes this column too: an editor that did not change
        # the link leaves it out, so a finished upload is not overwritten
        if "video_url" in data:
            # A transcript belongs to the video it was made from
            if (data.get("video_url") or "") != (project.video_url or ""):
                project.video_transcript = None
            project.video_url = data.get("video_url")
        project.code_snippet = data.get("code_snippet")
        if template_id is not _TEMPLATE_ID_ABSENT:
            project.template_id = template_id
        project.project_type = project_type

        if getattr(current_user, "role", "") == "admin":
            if "teacher_comment" in data:
                project.teacher_comment = data.get("teacher_comment")
            if "status" in data:
                project.status = data.get("status")

            # Allow admin to reassign student
            new_student_id = data.get("student_id")
            if new_student_id:
                target_user = db.session.get(User, new_student_id)
                if not target_user:
                    return "Invalid student selection.", 400
                awarded = project.packets_awarded or 0.0
                previous_owner = project.user
                if awarded > 0 and previous_owner and previous_owner.id != target_user.id:
                    # The award moves with the project: later rejects and re-approvals
                    # then adjust the account that holds it
                    previous_owner.add_packets(
                        -min(awarded, previous_owner.packets or 0.0),
                        reason=f"Project reassigned: {project.name}",
                    )
                    target_user.add_packets(
                        awarded, reason=f"Project reassigned: {project.name}"
                    )
                project.user_id = target_user.id
        else:
            # Student is updating project
            # If the project was rejected, mark it as pending (resubmission)
            if project.status == "rejected":
                project.status = "pending"
                project.submitted_at = utcnow_naive()

        try:
            store_project_files(project, uploads_from(request.files), file_ids_to_remove(data))
        except ProjectFileError as e:
            db.session.rollback()  # none of the other edits is kept, nor any file stored for them
            return e.message, e.status

        replaced_image_url = None
        if "project_image" in request.files:
            file = request.files["project_image"]
            if file and file.filename != "":
                try:
                    filename = handle_project_image_upload(file)
                except ImageUploadError as e:
                    db.session.rollback()  # none of the other edits is kept, nor the files stored for them
                    return e.message, e.status
                remove_unless_committed(db.session, f"projects/{filename}")
                replaced_image_url = project.image_url
                project.image_url = f"/user/project_images/{filename}"

        if not _commit_project():
            return _PROJECT_SAVE_FAILED_MESSAGE, 500
        _delete_project_image_if_unreferenced(replaced_image_url)

        video_started = False
        if "project_video" in request.files:
            video_file = request.files["project_video"]
            if video_file.filename != "":
                video_started = start_video_upload_thread(
                    video_file, current_user, project.name, project_id=project.id
                )
                if not video_started:
                    current_app.logger.warning(
                        f"Video upload rejected for project {project.id}: invalid file."
                    )

        return {
            "message": "Project updated successfully!",
            "project": project.to_dict(),
            "video_processing": video_started,
        }

    # GET logic
    if request.is_json or request.accept_mimetypes.accept_json:
        return {"project": project.to_dict()}

    return redirect(f"/project/edit/{project_id}")


@user.route("/api/profile-picture", methods=["POST"])
@require_login
@api_response
def api_edit_profile_picture():
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    if "profile_picture" not in request.files:
        return "No file part in request", 400

    file = request.files["profile_picture"]
    if file.filename == "":
        return "No file selected", 400

    if not allowed_file(file.filename):
        return (
            "Invalid file format. Allowed: " + ", ".join(Config.ALLOWED_EXTENSIONS),
            400,
        )

    filename = None
    try:
        # Verified, shrunk to AVATAR_MAX_EDGE and stored under a name made from its real
        # format; an animated image keeps its frames.
        filename = save_validated_image(
            file,
            _upload_dir("profile_pictures"),
            max_bytes=current_app.config["IMAGE_MAX_BYTES_AVATAR"],
            max_edge=AVATAR_MAX_EDGE,
            preserve_animation=True,
        )

        old_picture = user_obj.profile_picture
        user_obj.profile_picture = filename
        db.session.commit()
        # Only once the new picture is committed is the old file safe to remove.
        delete_profile_picture_file(old_picture)

        new_url = url_for("user.profile_picture", filename=filename)
        return {"new_url": new_url, "filename": filename}

    except ImageUploadError as e:
        return e.message, e.status
    except Exception as e:
        db.session.rollback()
        if filename:
            delete_profile_picture_file(filename)
        current_app.logger.exception(f"Error updating profile picture: {e}")
        return "Server error during image processing.", 500


@user.route("/api/profile-wallpaper", methods=["POST"])
@require_login
@api_response
def api_edit_profile_wallpaper():
    user_id = session.get("user")
    user_obj = db.session.get(User, user_id)

    if not user_obj.has_custom_wallpaper:
        return "You do not own the Custom Profile Wallpaper perk.", 403

    if "profile_wallpaper" not in request.files:
        return "No file part in request", 400

    file = request.files["profile_wallpaper"]
    if file.filename == "":
        return "No file selected", 400

    if not allowed_file(file.filename):
        return (
            "Invalid file format. Allowed: " + ", ".join(Config.ALLOWED_EXTENSIONS),
            400,
        )

    wallpaper_dir = _upload_dir("profile_wallpapers")
    filename = None
    try:
        filename = save_validated_image(
            file,
            wallpaper_dir,
            max_bytes=current_app.config["IMAGE_MAX_BYTES_WALLPAPER"],
            preserve_animation=True,
        )

        old_wallpaper = unshown_wallpaper(user_obj.profile_wallpaper, user_obj.id)
        user_obj.profile_wallpaper = filename
        db.session.commit()
        delete_wallpaper_file(old_wallpaper)

        new_url = url_for("user.profile_wallpaper", filename=filename)
        return {
            "new_url": new_url,
            "filename": filename,
            "message": "Profile wallpaper updated successfully!",
        }
    except ImageUploadError as e:
        return e.message, e.status
    except Exception as e:
        db.session.rollback()
        if filename:
            delete_stored_image(wallpaper_dir, filename)
        current_app.logger.exception(f"Error saving wallpaper: {e!s}")
        return "Error saving wallpaper", 500


@limiter.limit("50 per minute")
@user.route("/profile_pictures/<path:filename>")
def profile_picture(filename):
    static_images_folder = os.path.join(Config.STATIC_FOLDER, "images")

    if filename == "Default_pfp.jpg":
        return send_from_directory(static_images_folder, filename)

    upload_folder = os.path.join(Config.UPLOAD_FOLDER, "profile_pictures")
    safe_path = os.path.normpath(filename)

    if os.path.isabs(safe_path) or safe_path.startswith(".."):
        abort(400)

    full_path = os.path.join(upload_folder, safe_path)

    if os.path.exists(full_path) and os.path.isfile(full_path):
        return send_from_directory(upload_folder, safe_path)
    else:
        # Fallback to default if not found on disk
        return send_from_directory(static_images_folder, "Default_pfp.jpg")


@limiter.limit("50 per minute")
@user.route("/profile_wallpapers/<path:filename>")
def profile_wallpaper(filename):
    upload_folder = os.path.join(Config.UPLOAD_FOLDER, "profile_wallpapers")
    safe_path = os.path.normpath(filename)

    if os.path.isabs(safe_path) or safe_path.startswith(".."):
        abort(400)

    full_path = os.path.join(upload_folder, safe_path)

    if os.path.exists(full_path) and os.path.isfile(full_path):
        return send_from_directory(upload_folder, safe_path)
    else:
        return "", 404


@limiter.limit("100 per minute")
@user.route("/project_images/<path:filename>")
def project_image(filename):
    """Serves project thumbnails from the persistent userData/projects folder."""
    upload_folder = os.path.join(Config.UPLOAD_FOLDER, "projects")
    safe_path = os.path.normpath(filename)

    if os.path.isabs(safe_path) or safe_path.startswith(".."):
        abort(400)

    full_path = os.path.join(upload_folder, safe_path)

    if os.path.exists(full_path) and os.path.isfile(full_path):
        return send_from_directory(upload_folder, safe_path)
    else:
        # Fallback to static placeholder if not found in uploads
        return send_from_directory(
            os.path.join(Config.STATIC_FOLDER, "images"), "Project_placeholder.png"
        )


# A file id always serves the same content (replacing a path creates a new file), so
# browsers may keep what they fetched.
_PROJECT_FILE_MAX_AGE = 24 * 60 * 60


# The limit goes under the route decorator: above it, the limit wraps a function the
# route has already registered, and no limit applies at all
@user.route("/project_files/<int:file_id>/<path:filename>")
@limiter.limit("100 per minute")
def project_file(file_id, filename):
    """Serves a file of a project: a 3D model, a source file or an asset.

    Public, like the profiles that show it. The URL must end in the file's own name,
    which the browser shows and saves it under. ``?download=1`` asks for a download.
    """
    record = db.session.get(ProjectFile, file_id)
    if record is None or filename != record.name:
        abort(404)
    full_path = stored_file_path(record.stored_path, subfolder=PROJECT_FILES_DIR)
    if full_path is None or not os.path.isfile(full_path):
        abort(404)

    content_type = served_content_type(record)
    response = send_file(
        full_path,
        mimetype=content_type,
        as_attachment=request.args.get("download") == "1",
        download_name=record.name,
        max_age=_PROJECT_FILE_MAX_AGE,
    )
    # Set again: werkzeug appends a charset to a text type that already names one
    response.headers["Content-Type"] = content_type
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Cache-Control"] = f"public, max-age={_PROJECT_FILE_MAX_AGE}"
    return response


SEARCH_MIN_CHARS = 2


def _like_escape(text):
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@user.route("/api/users/search", methods=["GET"])
@require_login
@limiter.limit("60 per minute")
@api_response
def search_users():
    query = request.args.get("q", "").strip()
    if len(query) < SEARCH_MIN_CHARS:
        return {"users": []}

    pattern = f"%{_like_escape(query)}%"
    filters = [
        db.or_(
            User._username.ilike(pattern, escape="\\"),
            User.nickname.ilike(pattern, escape="\\"),
        )
    ]
    # Parents and observers are named after their email address, so only
    # the teacher may look them up.
    caller = db.session.get(User, session.get("user"))
    if not caller or caller.role != "admin":
        filters += [User.role == "student", User.is_approved.is_(True)]
    users = User.query.filter(*filters).limit(10).all()

    return {
        "users": [
            {
                "id": u.id,
                "username": u.username,
                "nickname": u.nickname,
                "slug": u.slug,
                "profile_picture_url": (
                    f"/user/profile_pictures/{u.profile_picture}"
                    if u.profile_picture
                    else "/static/images/Default_pfp.jpg"
                ),
            }
            for u in users
        ]
    }


BIO_MAX_CHARS = User.bio.type.length  # SQLite does not enforce it


def _bio_text(value):
    """A form post sends line breaks as CRLF, which the editor counts as one character."""
    return None if value is None else value.replace("\r\n", "\n")


def _profile_text_error(user_obj, data):
    """Why the bio, nickname or new password of a profile edit cannot be stored, else None."""
    bio = data.get("bio")
    if bio is not None:
        if not isinstance(bio, str):
            return "Bio must be text."
        if len(_bio_text(bio)) > BIO_MAX_CHARS:
            return f"Bio must be {BIO_MAX_CHARS} characters or fewer."
    # A student's nickname is ignored, so whatever they send for it is too
    nickname = data.get("nickname")
    if user_obj.role != "student" and nickname is not None and not isinstance(nickname, str):
        return "Nickname must be text."
    # The signup rule. Only this self-service change: an admin may set a shorter password
    password = data.get("password")
    if password and (not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH):
        return f"Password must be at least {MIN_PASSWORD_LENGTH} characters long."
    return None


def update_basic_user_info(user_obj, data):
    """Updates basic user settings (IP, Password, Bio, Nickname)."""
    # remote_addr is the proxy-corrected address; X-Forwarded-For is whatever the client sent
    if request.remote_addr:
        user_obj.ip_address = request.remote_addr[:45]
    # Update bio if provided
    if "bio" in data:
        user_obj.bio = _bio_text(data.get("bio"))

    # Update nickname if provided (students cannot change their own nickname;
    # the existing profile slug is left unchanged)
    if "nickname" in data and user_obj.role != "student":
        nickname = (data.get("nickname") or "").strip()
        if nickname:
            user_obj.nickname = nickname[:50]

    password = data.get("password")
    confirm_password = data.get("confirm_password")

    if password:
        if password != confirm_password:
            return False  # Or raise an exception
        user_obj.set_password(password)
    return True


_INVALID_SKILLS = object()


def _submitted_skills(data):
    """The skill names a profile edit sent under ``skills`` or ``skills[]``.

    None when neither key is present (skills are left alone), ``_INVALID_SKILLS``
    when the value is not a list of strings.
    """
    if hasattr(data, "getlist"):
        if "skills" not in data and "skills[]" not in data:
            return None
        return [*data.getlist("skills[]"), *data.getlist("skills")]
    if "skills" not in data and "skills[]" not in data:
        return None
    skills = data["skills"] if "skills" in data else data["skills[]"]
    if skills is None:
        return []
    if not isinstance(skills, list) or not all(isinstance(name, str) for name in skills):
        return _INVALID_SKILLS
    return skills


def clear_user_skills(user_obj):
    """Clears all skills for the user."""
    with db.session.no_autoflush:
        for skill in user_obj.skills:
            db.session.delete(skill)


def add_user_skills(user_obj, skills):
    """Adds new skills to the user."""
    user_obj.skills = []
    for skill_name in skills:
        skill_name = skill_name.strip()
        if skill_name:
            user_obj.skills.append(Skill(name=skill_name))


def _upload_dir(name):
    """A folder of the persistent userData directory."""
    return os.path.join(current_app.config["UPLOAD_FOLDER"], name)


def _invalid_image_format_error():
    return ImageUploadError("Invalid image format. Allowed: " + ", ".join(sorted(Config.ALLOWED_EXTENSIONS)))


def delete_profile_picture_file(filename):
    """Removes a stored profile picture. The shared default picture and non-file names are left alone."""
    delete_stored_image(_upload_dir("profile_pictures"), filename, keep=("Default_pfp.jpg",))


def unshown_wallpaper(filename, user_id):
    """``filename`` if only ``user_id`` shows that wallpaper, else None: the shop accepts the
    name of any stored one. Ask before their row lets go of it.
    """
    shown = User.query.filter(User.id != user_id, User.profile_wallpaper == filename).first()
    return None if shown else filename


def delete_wallpaper_file(filename):
    """Removes a stored wallpaper."""
    delete_stored_image(_upload_dir("profile_wallpapers"), filename)


def handle_profile_picture_upload(user_obj):
    """
    Saves an uploaded profile picture and points ``user_obj`` at it.

    Returns the new file name, or None when the request has no picture. The caller
    removes the previous file (see delete_profile_picture_file) once the change is
    committed. Raises ImageUploadError for a picture that is not an acceptable image.
    """
    if "profile_picture" in request.files:
        file = request.files["profile_picture"]
        if file and file.filename:
            if not allowed_file(file.filename):
                raise _invalid_image_format_error()
            filename = save_validated_image(
                file,
                _upload_dir("profile_pictures"),
                max_bytes=current_app.config["IMAGE_MAX_BYTES_AVATAR"],
                max_edge=AVATAR_MAX_EDGE,
                preserve_animation=True,
            )
            user_obj.profile_picture = filename
            return filename
    return None


def handle_project_image_upload(file, prefix=""):
    """
    Saves a project image to the persistent userData directory and returns the filename.

    Returns None when there is no file. Raises ImageUploadError for an image that is
    not acceptable (wrong type, too large, not a readable image).
    """
    if not file or not file.filename:
        return None
    if not allowed_file(file.filename):
        raise _invalid_image_format_error()
    return save_validated_image(
        file,
        _upload_dir("projects"),
        max_bytes=current_app.config["IMAGE_MAX_BYTES_PROJECT"],
        max_edge=PROJECT_MAX_EDGE,
        preserve_animation=True,
        prefix=prefix,
    )


# A template image is uploaded before the template is saved, and may never be: the
# prefix lets the ones nothing came to use be found again.
TEMPLATE_UPLOAD_PREFIX = "tpl-"
_TEMPLATE_UPLOAD_RE = re.compile(rf"{TEMPLATE_UPLOAD_PREFIX}[0-9a-f]{{32}}\.\w+")
_ABANDONED_UPLOAD_AGE_SECONDS = 24 * 60 * 60
_PROJECT_IMAGE_URL_RE = re.compile(
    rf"/user/project_images/((?:{TEMPLATE_UPLOAD_PREFIX})?[0-9a-f]{{32}}\.\w+)"
)


def delete_abandoned_template_uploads():
    """
    Removes template image uploads over a day old that no template or project uses.

    Only files the template upload stored are looked at. A failure is logged and
    never blocks the caller.
    """
    cutoff = time.time() - _ABANDONED_UPLOAD_AGE_SECONDS
    try:
        with os.scandir(_upload_dir("projects")) as entries:
            stale = [
                entry.name
                for entry in entries
                if _TEMPLATE_UPLOAD_RE.fullmatch(entry.name) and entry.stat().st_mtime < cutoff
            ]
    except FileNotFoundError:
        return
    except OSError:
        current_app.logger.exception("Could not look for abandoned template images")
        return
    for filename in stale:
        _delete_project_image_if_unreferenced(f"/user/project_images/{filename}")


def _delete_project_image_if_unreferenced(image_url):
    """
    Removes the uploaded file behind a project image URL once nothing uses it.

    The same /user/project_images/<file> URL can be shared: an assigned project copies
    its template's image, and a template can point at an uploaded file. Only files this
    app uploaded match; anything else (static images, YouTube thumbnails) is ignored.
    Call it after the project row was deleted or changed and committed. A failure is
    logged and never blocks the caller.
    """
    match = _PROJECT_IMAGE_URL_RE.fullmatch(image_url or "")
    if not match:
        return
    filename = match.group(1)
    try:
        in_use = (
            db.session.query(Project.id).filter(Project.image_url.endswith(filename)).first()
            or db.session.query(ProjectTemplate.id).filter(ProjectTemplate.image_url.endswith(filename)).first()
            or db.session.query(ProjectTemplate.id).filter(ProjectTemplate.icon_url.endswith(filename)).first()
        )
        if not in_use:
            delete_stored_image(_upload_dir("projects"), filename)
    except Exception:
        current_app.logger.exception(f"Could not clean up project image {filename}")


def _uploaded_video_key(video_url):
    """The S3 key behind a project video URL in the upload bucket, else None (YouTube, other hosts)."""
    bucket = current_app.config["S3_UPLOAD_BUCKET"]
    match = re.fullmatch(
        rf"https://{re.escape(bucket)}\.s3\.[\w-]+\.amazonaws\.com/(projects/.+)", video_url or ""
    )
    return match.group(1) if match else None


def _delete_project_video_if_unreferenced(video_url):
    """
    Removes a project's uploaded video from S3 once no project points at it.

    Call it after the project row was deleted and committed. A failure is logged and
    never blocks the caller.
    """
    key = _uploaded_video_key(video_url)
    if not key:
        return
    try:
        if db.session.query(Project.id).filter(Project.video_url == video_url).first():
            return
        s3_client = get_s3_client()
        if not s3_client:
            current_app.logger.error(f"Could not delete project video {key}: no S3 client")
            return
        s3_client.delete_object(Bucket=current_app.config["S3_UPLOAD_BUCKET"], Key=key)
    except Exception:
        current_app.logger.exception(f"Could not clean up project video {key}")


_STREAM_CHUNK_BYTES = 64 * 1024


class _YieldingFileReader:
    """File-like wrapper that yields to the gevent event loop on each chunk read."""

    def __init__(self, raw_file):
        self._file = raw_file

    def read(self, size=-1):
        time.sleep(0)
        return self._file.read(size)

    def seek(self, pos, whence=0):
        return self._file.seek(pos, whence)

    def tell(self):
        return self._file.tell()

    def close(self):
        return self._file.close()


def _set_video_status(project_id, status):
    """Record the state of a project's background video upload (None clears it)."""
    try:
        project = db.session.get(Project, project_id)
        if project:
            project.video_status = status
            db.session.commit()
    except Exception:
        db.session.rollback()
        current_app.logger.exception(f"Could not record video status for project {project_id}")


def _do_s3_upload(app, file_or_path, filename, content_type, project_name, project_id):
    """
    Performs the S3 upload in a background thread.

    This runs outside the original Flask request context, so we push a fresh
    app context and create our own DB session.  The caller streams the uploaded
    file to a temporary file on disk *before* the request context is torn down,
    then passes its path here (or plain ``bytes`` for backward compatibility).
    """
    try:
        with app.app_context():
            ext = filename.rsplit(".", 1)[1].lower()
            project_slug = secure_filename(project_name).replace("_", "-").lower() or "video"
            # The project id keeps projects that share a name (or an uploader) apart
            s3_filename = f"projects/{project_id}/{project_slug}.{ext}"

            s3_client = get_s3_client()
            if not s3_client:
                app.logger.error("S3 client not initialized. Check AWS credentials.")
                _set_video_status(project_id, "failed")
                return

            try:
                from boto3.s3.transfer import TransferConfig

                # Increase multipart threshold to 2 GB to force PutObject for large videos (600MB+).
                # S3 triggers are often configured only for s3:ObjectCreated:Put,
                # which ignores MultipartUpload events unless explicitly enabled.
                # use_threads=False keeps boto3 from spawning threadpool workers inside a gevent worker.
                config = TransferConfig(
                    multipart_threshold=2 * 1024 * 1024 * 1024,
                    use_threads=False,
                )

                bucket = app.config["S3_UPLOAD_BUCKET"]
                extra_args = {
                    "ContentType": content_type or "video/mp4",
                    "Metadata": {"project-id": str(project_id)},
                }
                if isinstance(file_or_path, (bytes, bytearray)):
                    s3_client.upload_fileobj(
                        _YieldingFileReader(BytesIO(file_or_path)),
                        bucket,
                        s3_filename,
                        ExtraArgs=extra_args,
                        Config=config,
                    )
                else:
                    with open(file_or_path, "rb") as raw_handle:
                        s3_client.upload_fileobj(
                            _YieldingFileReader(raw_handle),
                            bucket,
                            s3_filename,
                            ExtraArgs=extra_args,
                            Config=config,
                        )

                region = os.environ.get("AWS_REGION", Config.AWS_REGION)
                video_url = f"https://{bucket}.s3.{region}.amazonaws.com/{s3_filename}"

                project = db.session.get(Project, project_id)
                if project:
                    project.video_url = video_url
                    # The previous video's; the transcriber sends this one's later
                    project.video_transcript = None
                    project.video_status = None
                    db.session.commit()
                    app.logger.info(
                        f"Background S3 upload complete for project {project_id}: {video_url}"
                    )
                else:
                    # The project was deleted while the upload ran: nothing will point at it
                    s3_client.delete_object(Bucket=bucket, Key=s3_filename)

            except Exception as e:
                # NOTE: If S3 uploads or the transcriber Lambda fail, ensure AWS credentials
                # and S3 bucket permissions are correctly configured. The Lambda trigger might
                # need to be manually re-enabled if it was detached.
                app.logger.exception(f"Background S3 Upload Error for project {project_id}: {e}")
                db.session.rollback()
                _set_video_status(project_id, "failed")
    finally:
        if isinstance(file_or_path, str):
            with contextlib.suppress(OSError):
                os.unlink(file_or_path)


def start_video_upload_thread(file, user_obj, project_name, project_id):
    """
    Validates the uploaded video file, streams its bytes to a temporary file on disk,
    and starts a background thread to push the file to S3.

    Returns ``True`` if the thread was successfully started (validation passed),
    ``False`` if the file is missing or has an unsupported extension.

    The caller should respond to the client *after* calling this function; the
    upload continues after the HTTP response has been sent.
    """
    if not file or not getattr(file, "filename", ""):
        return False

    if "." not in file.filename:
        return False

    ext = file.filename.rsplit(".", 1)[1].lower()
    if ext not in Config.ALLOWED_VIDEO_EXTENSIONS:
        return False

    # Stream to a temporary file on disk while the request (and its file object) is still open,
    # yielding between chunks so a large upload never starves the gevent worker or spikes RAM.
    file.seek(0)
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=f".{ext}") as tmp_file:
            tmp_path = tmp_file.name
            while True:
                try:
                    chunk = file.read(_STREAM_CHUNK_BYTES)
                except TypeError:
                    chunk = file.read()
                    if chunk:
                        tmp_file.write(chunk)
                    break
                if not chunk:
                    break
                tmp_file.write(chunk)
                time.sleep(0)
    except BaseException:
        # No upload thread will own the partial file, so it is removed here
        if tmp_path:
            with contextlib.suppress(OSError):
                os.unlink(tmp_path)
        raise

    content_type = Config.VIDEO_CONTENT_TYPES[ext]

    _set_video_status(project_id, "processing")

    app = current_app._get_current_object()  # unwrap LocalProxy for the thread

    t = threading.Thread(
        target=_do_s3_upload,
        args=(app, tmp_path, file.filename, content_type, project_name, project_id),
        daemon=True,
    )
    t.start()
    return True
