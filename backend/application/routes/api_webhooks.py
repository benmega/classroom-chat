import hmac
import logging
import os

from application.extensions import csrf, db
from application.models.project import Project
from flask import Blueprint, jsonify, request

logger = logging.getLogger(__name__)

webhooks_api = Blueprint("webhooks_api", __name__, url_prefix="/api/webhooks")


def validate_secret():
    """Validates the incoming request against the WEBHOOK_SECRET environment variable."""
    expected_secret = os.environ.get("WEBHOOK_SECRET")
    incoming_secret = request.headers.get("X-API-KEY")
    if expected_secret and incoming_secret and hmac.compare_digest(
        incoming_secret.encode(), expected_secret.encode()
    ):
        return True
    logger.warning(
        f"Webhook call to {request.path} refused: "
        f"{'bad X-API-KEY' if expected_secret else 'WEBHOOK_SECRET is not set'}"
    )
    return False


def _payload(*text_fields, allow_empty=()):
    """((project_id, *text_fields), None) from the JSON body, or (None, error response) when the
    body is not an object with a project_id and a non-empty string for each field. S3 metadata
    reaches the Lambda as text, so a project_id of digits in a string is accepted."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return None, (jsonify({"success": False, "error": "JSON object body required"}), 400)
    project_id = data.get("project_id")
    texts = [data.get(name) for name in text_fields]
    # A silent video transcribes to "": that is a result, not a missing field
    if not project_id or any(
        text is None or (text == "" and name not in allow_empty)
        for name, text in zip(text_fields, texts, strict=True)
    ):
        missing = " or ".join(["project_id", *text_fields])
        return None, (jsonify({"success": False, "error": f"Missing {missing}"}), 400)
    if isinstance(project_id, str) and project_id.strip().isdecimal():
        project_id = int(project_id)
    if (
        isinstance(project_id, bool)
        or not isinstance(project_id, int)
        or not all(isinstance(text, str) for text in texts)
    ):
        return None, (jsonify({"success": False, "error": "Invalid field type"}), 400)
    return (project_id, *texts), None


@webhooks_api.route("/youtube", methods=["POST"])
@csrf.exempt
def youtube_callback():
    if not validate_secret():
        return jsonify({"success": False, "error": "Unauthorized"}), 401

    fields, error = _payload("video_id")
    if error:
        return error
    project_id, video_id = fields

    project = db.session.get(Project, project_id)
    if not project:
        return jsonify({"success": False, "error": "Project not found"}), 404

    try:
        project.video_url = f"https://youtu.be/{video_id}"
        project.image_url = f"https://img.youtube.com/vi/{video_id}/hqdefault.jpg"
        db.session.commit()
        return jsonify({"success": True, "message": "YouTube info updated"})
    except Exception:
        db.session.rollback()
        return jsonify({"success": False, "error": "Internal server error"}), 500


@webhooks_api.route("/transcribe", methods=["POST"])
@csrf.exempt
def transcribe_callback():
    if not validate_secret():
        return jsonify({"success": False, "error": "Unauthorized"}), 401

    fields, error = _payload("transcript", allow_empty=("transcript",))
    if error:
        return error
    project_id, transcript = fields

    project = db.session.get(Project, project_id)
    if not project:
        return jsonify({"success": False, "error": "Project not found"}), 404

    try:
        project.video_transcript = transcript
        db.session.commit()
        return jsonify({"success": True, "message": "Transcript updated"})
    except Exception:
        db.session.rollback()
        return jsonify({"success": False, "error": "Internal server error"}), 500
