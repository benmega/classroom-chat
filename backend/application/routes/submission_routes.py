"""
File: submission_routes.py
Type: py
Summary: Student-facing endpoint for submitting homework/files to the teacher.
"""

import os
import re
import time
import unicodedata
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
from application.utilities.upload_request import file_extension
from flask import Blueprint, request, session
from sqlalchemy.exc import IntegrityError

submission_bp = Blueprint("submission", __name__)

# The extension becomes part of the stored path. The + and # are those of c++ and c#.
_EXTENSION = re.compile(r"[a-z0-9+#]{1,16}")


@submission_bp.route("", methods=["POST"])
@require_login
@limiter.limit("10 per minute; 30 per day")
@api_response
def submit_work():
    file = request.files.get("file")
    if not file or not file.filename:
        return {"error": "No file provided"}, 400

    # The checks are made on the very name the teacher downloads the file under
    original_filename = _display_filename(file.filename)
    extension = file_extension(original_filename)
    if not _EXTENSION.fullmatch(extension):
        return {"error": "Invalid file type"}, 400

    if extension in Config.SUBMISSION_BLOCKED_EXTENSIONS:
        return {"error": f"File type .{extension} is not allowed for security reasons"}, 400

    file.seek(0, os.SEEK_END)
    size = file.tell()
    file.seek(0)
    if size == 0:
        return {"error": "File is empty"}, 400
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
    stored_path = f"submissions/{stored_filename}"
    # Before the write, so a write that fails part way (disk full) leaves no file behind
    remove_unless_committed(db.session, stored_path)
    with open(dest_path, "wb") as dest:
        while True:
            chunk = file.read(64 * 1024)
            if not chunk:
                break
            dest.write(chunk)
            time.sleep(0)

    # Only a student in exactly one class has an unambiguous classroom
    classroom_id = user.classrooms[0].id if len(user.classrooms) == 1 else None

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


def _display_filename(filename):
    """The student's own name for the file, in any script, to list and to download as.

    The stored path is a uuid, so this only drops folders, control and
    text-direction characters, and trailing dots and spaces, and replaces what
    Windows refuses in a name. "" when the name has no extension.
    """
    name = re.split(r"[\\/]", filename)[-1]
    name = "".join(
        ch
        for ch in name
        # Zero-width (non-)joiners are format characters that some scripts need
        if ch in "\u200c\u200d" or not unicodedata.category(ch).startswith("C")
    )
    # Also the wide space of a Chinese or Japanese keyboard and the no-break space
    name = re.sub(r'[<>:"|?*]', "_", name).rstrip(". \u3000\u00a0")
    stem, dot, suffix = name.rpartition(".")
    if not dot:
        return ""
    stem = stem.strip(" .") or "submission"
    return f"{stem[: max(254 - len(suffix), 1)]}.{suffix}"[:255]


def _earlier_submission(user_id, client_request_id):
    if not client_request_id:
        return None
    return Submission.query.filter_by(
        user_id=user_id, client_request_id=client_request_id
    ).first()
