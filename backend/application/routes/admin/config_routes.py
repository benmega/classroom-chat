import math

from application.decorators.admin_required import admin_only
from application.decorators.api_response import api_response
from application.extensions import db
from application.models.banned_words import BannedWords
from application.models.configuration import Configuration
from application.services import moderation_service
from application.services.comment_generator import (
    DEFAULT_INSTRUCTIONS,
    MAX_INSTRUCTIONS_CHARS,
    get_instructions,
)
from application.utilities.db_helpers import banned_word_exists
from flask import jsonify, request

from .blueprint import admin_bp

# Upper bound for the global duck multiplier; it scales challenge rewards, so it
# must stay finite and non-negative (a negative value would deduct ducks).
MAX_DUCK_MULTIPLIER = 100


@admin_bp.route("/toggle-message-sending", methods=["POST"])
@admin_only
def toggle_message_sending():
    config = Configuration.get_or_create()

    config.message_sending_enabled = not config.message_sending_enabled
    db.session.commit()

    return jsonify(
        {
            "success": True,
            "message": f"Message sending has been {'enabled' if config.message_sending_enabled else 'disabled'}",
            "status": config.message_sending_enabled,
        }
    )


@admin_bp.route("/update_duck_multiplier", methods=["POST"])
@admin_only
def update_duck_multiplier():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    new_multiplier = data.get("multiplier")

    if new_multiplier is None:
        return jsonify({"success": False, "error": "No multiplier provided"}), 400

    try:
        new_multiplier = float(new_multiplier)
        if not math.isfinite(new_multiplier) or not (
            0 <= new_multiplier <= MAX_DUCK_MULTIPLIER
        ):
            return (
                jsonify(
                    {
                        "success": False,
                        "error": f"Multiplier must be between 0 and {MAX_DUCK_MULTIPLIER}",
                    }
                ),
                400,
            )
        config = Configuration.get_or_create()
        config.duck_multiplier = new_multiplier
        db.session.commit()
        return jsonify({"success": True, "new_multiplier": new_multiplier})
    except (ValueError, TypeError, OverflowError):
        return jsonify({"success": False, "error": "Invalid multiplier value"}), 400
    except Exception:
        db.session.rollback()
        return jsonify({"success": False, "error": "Internal server error"}), 500


def _comment_prompt_payload():
    return {
        "prompt": get_instructions(),
        "default_prompt": DEFAULT_INSTRUCTIONS,
        "max_length": MAX_INSTRUCTIONS_CHARS,
    }


@admin_bp.route("/comment-prompt", methods=["GET"])
@admin_only
@api_response
def get_comment_prompt():
    return _comment_prompt_payload()


@admin_bp.route("/comment-prompt", methods=["PUT"])
@admin_only
@api_response
def update_comment_prompt():
    """Save the "Generate comment" instructions."""
    data = request.get_json(silent=True)
    prompt = data.get("prompt") if isinstance(data, dict) else None
    if not isinstance(prompt, str) or not prompt.strip():
        return {"error": "The prompt cannot be empty."}, 400

    prompt = prompt.replace("\r\n", "\n").strip()
    if len(prompt) > MAX_INSTRUCTIONS_CHARS:
        return {
            "error": f"The prompt cannot be longer than {MAX_INSTRUCTIONS_CHARS} characters."
        }, 400

    # The built-in text is not stored, so later improvements to it still apply
    Configuration.get_or_create().comment_prompt = (
        None if prompt == DEFAULT_INSTRUCTIONS else prompt
    )
    db.session.commit()
    return _comment_prompt_payload()


@admin_bp.route("/add-banned-word", methods=["POST"])
@admin_only
def add_banned_word():
    word = (request.form.get("word") or "").strip()
    reason = request.form.get("reason", None)

    if not word:
        return jsonify({"success": False, "message": "Word cannot be empty"}), 400

    if banned_word_exists(word):
        return jsonify({"success": False, "message": "Word already banned"}), 400

    new_banned_word = BannedWords(word=word, reason=reason)
    db.session.add(new_banned_word)
    db.session.commit()
    moderation_service.clear_cache()

    return jsonify(
        {"success": True, "message": f"'{word}' has been added to banned words"}
    )
