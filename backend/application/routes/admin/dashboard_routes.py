from collections import deque
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from application.constants import ADMIN_MAX_PER_PAGE
from application.decorators.admin_required import admin_only
from application.decorators.api_response import api_response
from application.extensions import db
from application.models.configuration import Configuration
from application.models.duck_trade import DuckTradeLog
from application.models.duck_transaction import DuckTransaction
from application.models.packet_transaction import PacketTransaction
from application.models.user import User
from application.utilities.helper_functions import to_utc_iso, utcnow_naive
from flask import Response, current_app, request
from sqlalchemy import and_, case, func, literal, select, union_all

from .blueprint import admin_bp

# The longest chart range a caller can ask for by number of days ("all" follows the data)
MAX_CHART_DAYS = 365
# Rows in the "high value earners" list
TOP_EARNERS_COUNT = 5
# Transactions the CSV export loads per query
CSV_EXPORT_PAGE_SIZE = 1000
# The ledgers the transactions page and export can show, by the "currency" a caller asks for
LEDGERS = {"ducks": DuckTransaction, "packets": PacketTransaction}


def _requested_zone():
    """The caller's zone from the "tz" arg (an IANA name), or None when it names none."""
    name = request.args.get("tz", "", type=str)
    if not name:
        return None
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        return None


# Local time in these two is the caller's: by zone name, so each date gets the offset
# in force on it (daylight saving). Without a zone, "tz_offset" (minutes behind UTC,
# as the browser reports it) applies to every date. Stored times are naive UTC.


def _to_local(moment, zone, tz_offset):
    if zone is None:
        return moment - timedelta(minutes=tz_offset)
    return moment.replace(tzinfo=timezone.utc).astimezone(zone).replace(tzinfo=None)


def _to_utc(moment, zone, tz_offset):
    if zone is None:
        return moment + timedelta(minutes=tz_offset)
    return moment.replace(tzinfo=zone).astimezone(timezone.utc).replace(tzinfo=None)


def _offset_periods(zone, start, end):
    """[(from, minutes ahead of UTC)], oldest first: the stretches of the UTC range
    start..end over which the zone keeps one offset."""

    def offset(moment):
        ahead = _to_local(moment, zone, 0) - moment
        return int(ahead.total_seconds() // 60)

    periods = [(start, offset(start))]
    moment = start
    while moment < end:
        following = moment + timedelta(days=1)
        if offset(following) != periods[-1][1]:
            # The clocks changed during this day: find the minute they did
            low, high = moment, following
            while high - low > timedelta(minutes=1):
                middle = low + (high - low) / 2
                if offset(middle) == periods[-1][1]:
                    low = middle
                else:
                    high = middle
            periods.append((high.replace(second=0, microsecond=0), offset(following)))
        moment = following
    return periods


def _local_day(column, zone, tz_offset, start, end):
    """SQL for the caller's date of a stored time lying between start and end."""
    if zone is None:
        return func.date(column, f"{-tz_offset:+d} minutes")
    (_, first), *changes = _offset_periods(zone, start, end)
    earliest = func.date(column, f"{first:+d} minutes")
    if not changes:
        return earliest
    return case(
        *[
            (column >= since, func.date(column, f"{ahead:+d} minutes"))
            for since, ahead in reversed(changes)
        ],
        else_=earliest,
    )


@admin_bp.route("/dashboard", methods=["GET"])
@admin_only
@api_response
def dashboard_data():
    # Every roster-wide figure comes from one grouped query: no user is loaded
    roster = (
        db.session.query(
            User.role,
            User.is_online,
            func.count(User.id),
            func.sum(User.duck_balance),
            func.sum(
                case((and_(User.is_approved.is_(False), User.role != 'admin'), 1), else_=0)
            ),
        )
        .group_by(User.role, User.is_online)
        .all()
    )
    total_users_count = 0
    active_users = 0
    total_ducks = 0
    pending_users = 0
    student_count = 0
    student_ducks = 0
    user_distribution = {
        "active_students": 0,
        "inactive_students": 0,
        "parents": 0,
        "observers": 0,
        "admins": 0,
    }
    for role, is_online, role_count, role_ducks, role_pending in roster:
        total_users_count += role_count
        total_ducks += role_ducks or 0
        pending_users += int(role_pending or 0)
        if is_online:
            active_users += role_count
        if role == "student":
            student_count += role_count
            student_ducks += role_ducks or 0
            user_distribution["active_students" if is_online else "inactive_students"] += role_count
        elif role == "parent":
            user_distribution["parents"] += role_count
        elif role == "observer":
            user_distribution["observers"] += role_count
        elif role == "admin":
            user_distribution["admins"] += role_count

    top_earners = (
        db.session.query(User.id, User._username, User.nickname, User.duck_balance)
        .filter(User.role == "student")
        .order_by(User.duck_balance.desc(), User.id)
        .limit(TOP_EARNERS_COUNT)
        .all()
    )
    pending_trades = DuckTradeLog.query.filter_by(status="pending").count()
    config = Configuration.get_current()

    days_param = request.args.get("days", "7")
    tz_offset = request.args.get("tz_offset", 0, type=int)
    zone = _requested_zone()
    now_utc = utcnow_naive()
    now_local = _to_local(now_utc, zone, tz_offset)

    # The first transaction and this week's earnings in a single pass over the table
    last_week = now_utc - timedelta(days=7)
    first_tx_time, ducks_earned_week = db.session.query(
        func.min(DuckTransaction.timestamp),
        func.sum(
            case(
                (
                    and_(DuckTransaction.amount > 0, DuckTransaction.timestamp >= last_week),
                    DuckTransaction.amount,
                ),
                else_=0,
            )
        ),
    ).one()
    ducks_earned_week = ducks_earned_week or 0
    max_history_days = 0
    if first_tx_time:
        first_tx_local = _to_local(first_tx_time, zone, tz_offset)
        max_history_days = (now_local.date() - first_tx_local.date()).days + 1

    if days_param == "all":
        days = max_history_days if max_history_days > 0 else 7
    else:
        try:
            days = max(1, min(int(days_param), MAX_CHART_DAYS))
        except ValueError:
            days = 7

    # Generate chart data based on local midnight boundaries
    local_chart_start = (now_local - timedelta(days=days - 1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    chart_start_utc = _to_utc(local_chart_start, zone, tz_offset)

    # One row per local day, summed in SQL: the ledger itself never reaches Python
    local_day = _local_day(DuckTransaction.timestamp, zone, tz_offset, chart_start_utc, now_utc)
    results = (
        db.session.query(
            local_day,
            func.sum(case((DuckTransaction.amount > 0, DuckTransaction.amount), else_=0)),
            func.sum(case((DuckTransaction.amount > 0, 0), else_=DuckTransaction.amount)),
        )
        .filter(DuckTransaction.timestamp >= chart_start_utc)
        .group_by(local_day)
        .all()
    )
    stats_map = {day: {"earned": earned or 0, "spent": spent or 0} for day, earned, spent in results}

    labels = []
    dates = []
    earned = []
    spent = []
    for i in range(days - 1, -1, -1):
        day = (now_local - timedelta(days=i)).date()
        labels.append(day.strftime("%b %d"))
        dates.append(str(day))

        e = stats_map.get(str(day), {}).get("earned", 0)
        s = stats_map.get(str(day), {}).get("spent", 0)
        earned.append(float(e))
        spent.append(abs(float(s)))

    return {
        "total_ducks": total_ducks,
        "active_users_count": active_users,
        "pending_trades_count": pending_trades,
        "pending_users_count": pending_users,
        "ducks_earned_this_week": ducks_earned_week,
        "total_users_count": total_users_count,
        "avg_balance": student_ducks / student_count if student_count else 0,
        "user_distribution": user_distribution,
        "top_earners": [
            {
                "id": uid,
                "username": username,
                "nickname": nickname,
                "duck_balance": duck_balance,
            }
            for uid, username, nickname, duck_balance in top_earners
        ],
        "config": config.to_dict() if config else {},
        "chart_data": {
            "labels": labels,
            "dates": dates,
            "earned": earned,
            "spent": spent,
            "max_history_days": max_history_days,
        },
    }


@admin_bp.route("/logs", methods=["GET"])
@admin_only
@api_response
def get_logs():
    """Returns the last 500 lines of the application log file."""
    import os

    log_path = os.path.join(current_app.config["INSTANCE_FOLDER"], "app.log")

    if not os.path.exists(log_path):
        return {"logs": "Log file not found."}

    try:
        # The file can be 10 MB: stream it and keep only the last 500 lines
        with open(log_path, "r", errors="replace") as f:
            last_lines = deque(f, maxlen=500)
            return {"logs": "".join(last_lines)}
    except Exception:
        current_app.logger.exception("Reading the log file failed")
        return {"error": "Failed to read logs."}, 500


def _requested_ledgers():
    """(currency, model) pairs for the "currency" arg: ducks (default), packets or all."""
    currency = request.args.get("currency", "ducks", type=str)
    if currency == "all":
        return list(LEDGERS.items())
    return [(currency, LEDGERS[currency])] if currency in LEDGERS else [("ducks", DuckTransaction)]


def _requested_filters():
    """The transaction filters of the request: (type, search, UTC bounds of "date" or None)."""
    tx_type = request.args.get("type", "all", type=str)
    search_query = request.args.get("search", "", type=str)
    date_param = request.args.get("date", "", type=str)
    tz_offset = request.args.get("tz_offset", 0, type=int)

    day_bounds = None
    if date_param:
        try:
            day = datetime.strptime(date_param, "%Y-%m-%d")
            zone = _requested_zone()
            day_bounds = (
                _to_utc(day, zone, tz_offset),
                _to_utc(day + timedelta(days=1), zone, tz_offset),
            )
        except (ValueError, OverflowError):
            pass
    return tx_type, search_query, day_bounds


def _filter_ledger(query, model, tx_type, search_query, day_bounds):
    """Narrow a SELECT or Query over one ledger to the requested transactions."""
    if tx_type == "earned":
        query = query.where(model.amount > 0)
    elif tx_type == "spent":
        query = query.where(model.amount < 0)

    if day_bounds:
        query = query.where(model.timestamp >= day_bounds[0], model.timestamp < day_bounds[1])

    if search_query:
        query = query.join(User, User.id == model.user_id).where(
            db.or_(
                User._username.ilike(f"%{search_query}%"),
                User.nickname.ilike(f"%{search_query}%"),
                model.reason.ilike(f"%{search_query}%"),
            )
        )
    return query


@admin_bp.route("/export/transactions", methods=["GET"])
@admin_only
def export_transactions():
    """Serves a CSV of duck and/or packet transactions, filtered like the transactions page."""
    import csv
    import io

    from flask import stream_with_context
    from sqlalchemy.orm import joinedload

    ledgers = _requested_ledgers()
    filters = _requested_filters()
    with_currency = [name for name, _ in ledgers] != ["ducks"]

    def generate():
        data = io.StringIO()
        writer = csv.writer(data)

        # Header
        writer.writerow(
            ["ID", "User", "Amount", "Reason", "Timestamp"]
            + (["Currency"] if with_currency else [])
        )
        yield data.getvalue()
        data.seek(0)
        data.truncate(0)

        # Each ledger newest first, a page of rows per query (keyed on the id, which grows
        # with time), so no database cursor stays open while the response is being sent: an
        # open reader would hold up the writers, and the page lands in memory in one go.
        # joinedload fetches each user with the page, not one query per row.
        for currency, model in ledgers:
            last_id = None
            while True:
                query = model.query.options(joinedload(model.user)).order_by(model.id.desc())
                query = _filter_ledger(query, model, *filters)
                if last_id is not None:
                    query = query.filter(model.id < last_id)
                page = query.limit(CSV_EXPORT_PAGE_SIZE).all()

                for tx in page:
                    writer.writerow(
                        [
                            tx.id,
                            tx.user.username if tx.user else "System",
                            tx.amount,
                            tx.reason,
                            tx.timestamp.isoformat() if tx.timestamp else "",
                        ]
                        + ([currency] if with_currency else [])
                    )
                    yield data.getvalue()
                    data.seek(0)
                    data.truncate(0)

                if len(page) < CSV_EXPORT_PAGE_SIZE:
                    break
                last_id = page[-1].id

    label = "all" if len(ledgers) > 1 else ledgers[0][0].rstrip("s")
    response = Response(stream_with_context(generate()), mimetype="text/csv")
    response.headers.set(
        "Content-Disposition",
        "attachment",
        filename=f"{label}_transactions_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv",
    )
    return response


def _ledger_rows(currency, model, tx_type, search_query, day_bounds):
    """A SELECT of one ledger's rows as (id, user_id, amount, reason, timestamp, currency)."""
    query = select(
        model.id,
        model.user_id,
        model.amount,
        model.reason,
        model.timestamp,
        literal(currency).label("currency"),
    )
    return _filter_ledger(query, model, tx_type, search_query, day_bounds)


@admin_bp.route("/transactions", methods=["GET"])
@admin_only
@api_response
def admin_transactions():
    page = max(request.args.get("page", 1, type=int), 1)
    per_page = min(max(request.args.get("per_page", 20, type=int), 1), ADMIN_MAX_PER_PAGE)
    date_param = request.args.get("date", "", type=str)
    filters = _requested_filters()

    ledgers = _requested_ledgers()
    selects = [
        _ledger_rows(currency, model, *filters)
        for currency, model in ledgers
    ]
    rows = (selects[0] if len(selects) == 1 else union_all(*selects)).subquery()

    total = db.session.scalar(select(func.count()).select_from(rows))
    page_rows = db.session.execute(
        select(rows)
        .order_by(rows.c.timestamp.desc(), rows.c.id.desc(), rows.c.currency)
        .limit(per_page)
        .offset((page - 1) * per_page)
    ).all()

    users = {
        user.id: user
        for user in User.query.filter(User.id.in_({row.user_id for row in page_rows})).all()
    }
    transactions = []
    for row in page_rows:
        user = users.get(row.user_id)
        transactions.append(
            {
                "id": row.id,
                "user_id": row.user_id,
                "amount": row.amount,
                "reason": row.reason,
                "timestamp": to_utc_iso(row.timestamp),
                "currency": row.currency,
                "username": user.username if user else "System",
                "nickname": user.nickname if user else "",
            }
        )

    return {
        "transactions": transactions,
        "total": total,
        "page": page,
        "pages": -(-total // per_page),
        "per_page": per_page,
        "date": date_param,
    }


@admin_bp.route("/review_counts", methods=["GET"])
@admin_only
@api_response
def get_review_counts():
    from application.models.course_instance_request import CourseInstanceRequest
    from application.models.parent_message import ParentMessage
    from application.models.project import Project
    from application.models.submission import Submission
    from application.models.user_certificate import UserCertificate

    pending_users = User.query.filter_by(is_approved=False).filter(User.role != 'admin').count()
    pending_trades = DuckTradeLog.query.filter_by(status="pending").count()
    pending_projects = Project.query.filter(Project.status == "pending").count()
    pending_certificates = UserCertificate.query.filter_by(status="pending").count()
    pending_course_requests = CourseInstanceRequest.query.filter_by(
        status="pending"
    ).count()
    pending_submissions = Submission.query.filter_by(status="pending").count()
    pending_parent_messages = ParentMessage.query.filter_by(status="pending").count()

    total_incomplete = (
        pending_users
        + pending_trades
        + pending_projects
        + pending_certificates
        + pending_course_requests
        + pending_submissions
        + pending_parent_messages
    )

    return {
        "pending_users": pending_users,
        "pending_trades": pending_trades,
        "pending_projects": pending_projects,
        "pending_certificates": pending_certificates,
        "pending_course_requests": pending_course_requests,
        "pending_submissions": pending_submissions,
        "pending_parent_messages": pending_parent_messages,
        "total_incomplete": total_incomplete,
    }
