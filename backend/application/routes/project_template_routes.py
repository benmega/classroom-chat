from application.decorators.admin_required import admin_only
from application.decorators.api_response import api_response
from application.decorators.login_required import require_login
from application.extensions import db
from application.models.project import (
    DEFAULT_PROJECT_TYPE,
    INVALID_PROJECT_TYPE_MESSAGE,
    read_project_type,
)
from application.models.project_template import ProjectTemplate
from application.routes.user_routes import (
    TEMPLATE_UPLOAD_PREFIX,
    _delete_project_image_if_unreferenced,
    delete_abandoned_template_uploads,
    handle_project_image_upload,
)
from application.utilities.helper_functions import allowed_file
from application.utilities.image_upload import ImageUploadError
from flask import Blueprint, current_app, request, url_for

project_templates_bp = Blueprint("project_templates", __name__)


@project_templates_bp.route("", methods=["GET"])
@require_login
@api_response
def list_templates():
    templates = ProjectTemplate.query.filter_by(is_active=True).all()
    templates_info = {
        t.name: t.to_dict()
        for t in templates
    }
    return {"templates": templates_info}


def _body_error(data):
    """Why a template body cannot be stored, else None."""
    if not isinstance(data, dict):
        return "Invalid request body"
    for key in ("concepts", "goals"):
        if key in data:
            value = data[key]
            if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
                return f"{key.capitalize()} must be a list of text."
    return None


@project_templates_bp.route("", methods=["POST"])
@admin_only
@api_response
def create_template():
    data = request.get_json() or {}
    error = _body_error(data)
    if error:
        return {"error": error}, 400
    name = data.get("name")
    description = data.get("description")

    if not name or not description:
        return {"error": "Name and description are required"}, 400

    project_type = read_project_type(data.get("project_type"), DEFAULT_PROJECT_TYPE)
    if project_type is None:
        return {"error": INVALID_PROJECT_TYPE_MESSAGE}, 400

    existing = ProjectTemplate.query.filter_by(name=name).first()
    if existing and existing.is_active:
        return {"error": "A template with this name already exists"}, 400
    if existing and not existing.is_active:
        existing.is_active = True
        existing.description = description
        existing.chapter = data.get("chapter")
        existing.link = data.get("link")
        existing.github_link = data.get("github_link")
        existing.video_url = data.get("video_url")
        existing.code_snippet = data.get("code_snippet")
        existing.image_url = data.get("image_url")
        existing.icon_url = data.get("icon_url")
        existing.difficulty = data.get("difficulty", "Intermediate")
        existing.concepts = data.get("concepts", [])
        existing.goals = data.get("goals", [])
        existing.challenge_slug = data.get("challenge_slug") or None
        existing.project_type = project_type
        db.session.commit()
        return {
            "message": f"Project template '{name}' created successfully.",
            "template": existing.to_dict(),
        }

    template = ProjectTemplate(
        name=name,
        description=description,
        chapter=data.get("chapter"),
        link=data.get("link"),
        github_link=data.get("github_link"),
        video_url=data.get("video_url"),
        code_snippet=data.get("code_snippet"),
        image_url=data.get("image_url"),
        icon_url=data.get("icon_url"),
        difficulty=data.get("difficulty", "Intermediate"),
        concepts=data.get("concepts", []),
        goals=data.get("goals", []),
        challenge_slug=(data.get("challenge_slug") or None),
        project_type=project_type,
    )
    db.session.add(template)
    db.session.commit()

    return {
        "message": f"Project template '{name}' created successfully.",
        "template": template.to_dict(),
    }


@project_templates_bp.route("/<int:template_id>", methods=["PUT"])
@admin_only
@api_response
def update_template(template_id):
    template = db.session.get(ProjectTemplate, template_id)
    if not template:
        return {"error": "Template not found"}, 404

    data = request.get_json() or {}
    error = _body_error(data)
    if error:
        return {"error": error}, 400
    name = data.get("name")
    description = data.get("description")

    project_type = read_project_type(data.get("project_type"), template.project_type)
    if project_type is None:
        return {"error": INVALID_PROJECT_TYPE_MESSAGE}, 400

    if name:
        existing = ProjectTemplate.query.filter(
            ProjectTemplate.name == name, ProjectTemplate.id != template_id
        ).first()
        if existing and existing.is_active:
            return {"error": "A template with this name already exists"}, 400
        if existing:
            # No list shows a deleted template, but its name stays taken
            return {
                "error": "A deleted template has this name. "
                "Create a template with that name to restore it."
            }, 400
        template.name = name
    if description:
        template.description = description
    if "chapter" in data:
        template.chapter = data.get("chapter")
    if "link" in data:
        template.link = data.get("link")
    if "github_link" in data:
        template.github_link = data.get("github_link")
    if "video_url" in data:
        template.video_url = data.get("video_url")
    if "code_snippet" in data:
        template.code_snippet = data.get("code_snippet")
    replaced_urls = []
    if "image_url" in data:
        replaced_urls.append(template.image_url)
        template.image_url = data.get("image_url")
    if "icon_url" in data:
        replaced_urls.append(template.icon_url)
        template.icon_url = data.get("icon_url")
    if "difficulty" in data:
        template.difficulty = data.get("difficulty")
    if "concepts" in data:
        template.concepts = data.get("concepts")
    if "goals" in data:
        template.goals = data.get("goals")
    if "challenge_slug" in data:
        template.challenge_slug = data.get("challenge_slug") or None
    template.project_type = project_type

    db.session.commit()
    for url in replaced_urls:
        _delete_project_image_if_unreferenced(url)

    return {
        "message": f"Project template '{template.name}' updated successfully.",
        "template": template.to_dict(),
    }


@project_templates_bp.route("/<int:template_id>", methods=["DELETE"])
@admin_only
@api_response
def delete_template(template_id):
    template = db.session.get(ProjectTemplate, template_id)
    if not template:
        return {"error": "Template not found"}, 404

    template.is_active = False
    db.session.commit()

    return {"message": "Project template deleted successfully."}


@project_templates_bp.route("/upload-image", methods=["POST"])
@admin_only
@api_response
def upload_template_image():
    file = (
        request.files.get("file")
        or request.files.get("image")
        or request.files.get("project_image")
    )
    if not file or file.filename == "":
        return {"error": "No image file provided"}, 400

    if not allowed_file(file.filename):
        return {"error": "Invalid file format."}, 400

    delete_abandoned_template_uploads()

    try:
        filename = handle_project_image_upload(file, prefix=TEMPLATE_UPLOAD_PREFIX)
        if not filename:
            return {"error": "Failed to process image."}, 500

        image_url = url_for("user.project_image", filename=filename)
        return {
            "new_url": image_url,
            "image_url": image_url,
            "filename": filename,
        }
    except ImageUploadError as e:
        return {"error": e.message}, e.status
    except Exception:
        current_app.logger.exception("Template image upload failed")
        return {"error": "Could not save the image."}, 500
