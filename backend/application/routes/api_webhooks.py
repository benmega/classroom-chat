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
    if expected_secret and incoming_secret == expected_secret:
        return True
    logger.warning(
        f"Webhook call to {request.path} refused: "
        f"{'bad X-API-KEY' if expected_secret else 'WEBHOOK_SECRET is not set'}"
    )
    return False


@webhooks_api.route("/youtube", methods=["POST"])
@csrf.exempt
def youtube_callback():
    if not validate_secret():
        return jsonify({"success": False, "error": "Unauthorized"}), 401

    data = request.json
    project_id = data.get("project_id")
    video_id = data.get("video_id")

    if not project_id or not video_id:
        return (
            jsonify({"success": False, "error": "Missing project_id or video_id"}),
            400,
        )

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

    data = request.json
    project_id = data.get("project_id")
    transcript = data.get("transcript")

    # A silent video transcribes to "": that is a result, not a missing field
    if not project_id or not isinstance(transcript, str):
        return (
            jsonify({"success": False, "error": "Missing project_id or transcript"}),
            400,
        )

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
