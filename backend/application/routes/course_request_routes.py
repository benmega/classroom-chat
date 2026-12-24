

from application.extensions import db
from application.models.classroom import Classroom
from application.models.course import Course
from application.models.course_instance import CourseInstance
from application.models.course_instance_request import CourseInstanceRequest
from application.utilities.db_helpers import find_user
from flask import Blueprint, jsonify, request, session

course_request_bp = Blueprint(
    "course_request", __name__, url_prefix="/api/course-requests"
)


def _body_error(data, fields):
    """A message when the body is not an object or one of ``fields`` is not text, else None."""
    if not isinstance(data, dict):
        return "Request body must be a JSON object."
    for field in fields:
        if data.get(field) is not None and not isinstance(data[field], str):
            return f"{field} must be text."
    return None


@course_request_bp.route("/submit", methods=["POST"])
def submit_request():
    session_userid = session.get("user")
    if not session_userid:
        return jsonify({"success": False, "message": "Unauthorized"}), 401

    user = find_user(session_userid)
    if not user:
        return jsonify({"success": False, "message": "Unknown user"}), 401

    if user.role in ("parent", "observer"):
        return jsonify({"success": False, "message": "Only students can request courses"}), 403

    data = request.get_json() or {}
    problem = _body_error(data, ("course_instance_id", "requested_course_id", "url"))
    if problem:
        return jsonify({"success": False, "message": problem}), 400
    course_instance_id = data.get("course_instance_id")
    requested_course_id = data.get("requested_course_id")
    url = data.get("url")

    if not course_instance_id or not url:
        return jsonify({"success": False, "message": "Missing required fields"}), 400

    # A rejected request does not block asking again
    existing = CourseInstanceRequest.query.filter(
        CourseInstanceRequest.course_instance_id == course_instance_id,
        CourseInstanceRequest.status.in_(("pending", "approved")),
    ).first()

    if existing:
        return jsonify(
            {
                "success": True,
                "message": "A request for this course has already been submitted.",
            }
        ), 200

    new_request = CourseInstanceRequest(
        student_id=user.id,
        course_instance_id=course_instance_id,
        requested_course_id=requested_course_id,
        url=url,
        status="pending",
    )
    db.session.add(new_request)
    db.session.commit()

    return jsonify(
        {
            "success": True,
            "message": "Request submitted successfully. An admin will review it.",
        }
    ), 201


@course_request_bp.route("/pending", methods=["GET"])
def get_pending_requests():
    session_userid = session.get("user")
    if not session_userid:
        return jsonify({"success": False, "message": "Unauthorized"}), 401

    user = find_user(session_userid)
    if not user or user.role != 'admin':
        return jsonify({"success": False, "message": "Forbidden"}), 403

    requests = CourseInstanceRequest.query.filter_by(status="pending").all()

    # We can also enrich the response with the student's classroom info for convenience
    enriched_requests = []
    for req in requests:
        req_dict = req.to_dict()
        student = find_user(req.student_id)
        if student:
            req_dict["student_username"] = student.username
            classrooms = Classroom.to_dicts(student.classrooms)
            req_dict["student_classrooms"] = classrooms
        enriched_requests.append(req_dict)

    return jsonify({"success": True, "requests": enriched_requests})


@course_request_bp.route("/<int:request_id>/approve", methods=["POST"])
def approve_request(request_id):
    session_userid = session.get("user")
    if not session_userid:
        return jsonify({"success": False, "message": "Unauthorized"}), 401

    user = find_user(session_userid)
    if not user or user.role != 'admin':
        return jsonify({"success": False, "message": "Forbidden"}), 403

    data = request.get_json() or {}
    problem = _body_error(data, ("classroom_id", "course_id"))
    if problem:
        return jsonify({"success": False, "message": problem}), 400
    classroom_id = data.get("classroom_id")
    course_id = data.get("course_id")

    if not classroom_id or not course_id:
        return jsonify(
            {
                "success": False,
                "message": "Classroom and Course are required to approve",
            }
        ), 400

    req = db.session.get(CourseInstanceRequest, request_id)
    if not req:
        return jsonify({"success": False, "message": "Request not found"}), 404

    if req.status != "pending":
        return jsonify(
            {"success": False, "message": f"Request already {req.status}"}
        ), 400

    # Check if instance already exists just in case
    existing = db.session.get(CourseInstance, req.course_instance_id)
    if existing and (existing.classroom_id != classroom_id or existing.course_id != course_id):
        return jsonify(
            {
                "success": False,
                "message": "That course instance already exists in another classroom or course.",
            }
        ), 409
    if not existing:
        # SQLite does not enforce the foreign keys, and the page's lists can be stale
        if db.session.get(Classroom, classroom_id) is None:
            return jsonify({"success": False, "message": "Classroom not found"}), 404
        if db.session.get(Course, course_id) is None:
            return jsonify({"success": False, "message": "Course not found"}), 404
        new_instance = CourseInstance(
            id=req.course_instance_id, classroom_id=classroom_id, course_id=course_id
        )
        db.session.add(new_instance)

    req.status = "approved"
    db.session.commit()

    from application.socket_events import emit_activity_resolved

    emit_activity_resolved(req.student_id, "course_request", req.id, "approved")

    return jsonify(
        {"success": True, "message": "Course instance added and request approved."}
    )


@course_request_bp.route("/<int:request_id>/reject", methods=["POST"])
def reject_request(request_id):
    session_userid = session.get("user")
    if not session_userid:
        return jsonify({"success": False, "message": "Unauthorized"}), 401

    user = find_user(session_userid)
    if not user or user.role != 'admin':
        return jsonify({"success": False, "message": "Forbidden"}), 403

    req = db.session.get(CourseInstanceRequest, request_id)
    if not req:
        return jsonify({"success": False, "message": "Request not found"}), 404

    if req.status != "pending":
        return jsonify(
            {"success": False, "message": f"Request already {req.status}"}
        ), 400

    req.status = "rejected"
    db.session.commit()

    from application.socket_events import emit_activity_resolved

    emit_activity_resolved(req.student_id, "course_request", req.id, "rejected")

    return jsonify({"success": True, "message": "Request rejected."})
