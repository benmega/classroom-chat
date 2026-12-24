"""
File: upload_request.py
Type: py
Summary: The request class that stops an oversized work submission while it arrives.
"""

from application.config import Config
from flask import Request
from werkzeug.exceptions import RequestEntityTooLarge


class SubmissionTooLarge(RequestEntityTooLarge):
    description = "File too large"


def file_extension(filename):
    """The lower-cased extension of an uploaded file name, "" when it has none.

    Windows drops trailing dots and spaces, so "a.exe " and "a.exe." are "a.exe".
    """
    name = (filename or "").rstrip(". ")
    return name.rsplit(".", 1)[1].lower() if "." in name else ""


class _BudgetedStream:
    """An upload's temporary file that refuses bytes past a shared budget."""

    def __init__(self, stream, request):
        self._stream = stream
        self._request = request

    def write(self, data):
        self._request.ordinary_upload_bytes += len(data)
        if self._request.ordinary_upload_bytes > Config.SUBMISSION_MAX_BYTES:
            raise SubmissionTooLarge()
        return self._stream.write(data)

    def __getattr__(self, name):
        return getattr(self._stream, name)


class UploadRequest(Request):
    """Submissions share one endpoint, and so one large body limit (for videos).

    The form parser writes every file to disk before the view can look at it, so
    the smaller cap on everything that is not a video is applied while writing.
    """

    ordinary_upload_bytes = 0

    def _get_file_stream(
        self, total_content_length, content_type, filename=None, content_length=None
    ):
        stream = super()._get_file_stream(
            total_content_length, content_type, filename, content_length
        )
        if (
            self.endpoint != "submission.submit_work"
            or file_extension(filename) in Config.ALLOWED_VIDEO_EXTENSIONS
        ):
            return stream
        return _BudgetedStream(stream, self)
