"""
File: submission_routes.py
Type: py
Summary: Student-facing endpoint for submitting homework/files to the teacher.
"""

import os
import time
import uuid

from application import limiter
from application.config import Config
from application.decorators.api_response import api_response
from application.decorators.login_required import require_login
from application.extensions import db
from application.models.submission import Submission
from application.models.user import User
from application.utilities.helper_functions import clean_client_request_id
from application.utilities.stored_files import remove_unless_committed
from flask import Blueprint, request, session
from sqlalchemy.exc import IntegrityError
from werkzeug.utils import secure_filename

submission_bp = Blueprint("submission", __name__)


@submission_bp.route("", methods=["POST"])
@require_login
@limiter.limit("10 per minute; 30 per day")
@api_response
def submit_work():
    file = request.files.get("file")
    if not file or not file.filename:
        return {"error": "No file provided"}, 400

    # Windows drops trailing dots and spaces, so "a.exe " and "a.exe." are "a.exe"
    filename = file.filename.rstrip(". ")
    if "." not in filename:
        return {"error": "Invalid file type"}, 400

    extension = filename.rsplit(".", 1)[1].lower()
    if extension in Config.SUBMISSION_BLOCKED_EXTENSIONS:
        return {"error": f"File type .{extension} is not allowed for security reasons"}, 400

    file.seek(0, os.SEEK_END)
    size = file.tell()
    file.seek(0)
    max_bytes = (
        Config.SUBMISSION_VIDEO_MAX_BYTES
        if extension in Config.ALLOWED_VIDEO_EXTENSIONS
        else Config.SUBMISSION_MAX_BYTES
    )
    if size > max_bytes:
        return {"error": "File too large"}, 413

    user = db.session.get(User, session.get("user"))
    if not user:
        return {"error": "User not found"}, 401
    if user.role in ("parent", "observer"):
        return {"error": "Only students can submit work"}, 403

    # A resend of an upload that already went through (a double click, a retry
    # after a lost response) gets the first submission back: no second file
    client_request_id = clean_client_request_id(request.form.get("client_request_id"))
    earlier = _earlier_submission(user.id, client_request_id)
    if earlier:
        return {"submission": earlier.to_dict()}, 200

    directory = os.path.join(Config.UPLOAD_FOLDER, "submissions")
    os.makedirs(directory, exist_ok=True)

    stored_filename = f"{uuid.uuid4().hex}.{extension}"
    dest_path = os.path.join(directory, stored_filename)
    with open(dest_path, "wb") as dest:
        while True:
            chunk = file.read(64 * 1024)
            if not chunk:
                break
            dest.write(chunk)
            time.sleep(0)
    stored_path = f"submissions/{stored_filename}"

    # Only a student in exactly one class has an unambiguous classroom
    classroom_id = user.classrooms[0].id if len(user.classrooms) == 1 else None

    original_filename = secure_filename(filename)[:255]
    note = request.form.get("note", "")[:500]

    submission = Submission(
        user_id=user.id,
        classroom_id=classroom_id,
        original_filename=original_filename,
        stored_path=stored_path,
        file_size=size,
        note=note,
        status="pending",
        client_request_id=client_request_id,
    )
    db.session.add(submission)
    remove_unless_committed(db.session, stored_path)
    try:
        db.session.commit()
    except IntegrityError:
        # The same upload, sent twice at once: the other request stored it first.
        # The rollback removes the file this one wrote.
        db.session.rollback()
        earlier = _earlier_submission(user.id, client_request_id)
        if not earlier:
            raise
        return {"submission": earlier.to_dict()}, 200

    return {"submission": submission.to_dict()}, 201


def _earlier_submission(user_id, client_request_id):
    if not client_request_id:
        return None
    return Submission.query.filter_by(
        user_id=user_id, client_request_id=client_request_id
    ).first()
