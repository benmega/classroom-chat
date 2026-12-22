"""
File: test_challenge_routes.py
Type: py
Summary: Unit tests for challenge routes Flask routes.
"""

import html
import json
import logging
import re
from unittest.mock import patch

import pytest
from application import db
from application.config import (
    BOOKMARKLET_ORIGINS,
    DEFAULT_DEV_CORS_ORIGINS,
    DEFAULT_PROD_CORS_ORIGINS,
)
from application.models.challenge_log import ChallengeLog
from application.models.configuration import Configuration
from application.models.duck_transaction import DuckTransaction
from sqlalchemy.exc import IntegrityError, OperationalError
from tests.factories import ChallengeFactory, ConfigurationFactory, CourseFactory, CourseInstanceFactory, UserFactory


def test_submit_challenge_get(client, init_db):
    """Test GET request to challenge submission page."""
    sample_user = UserFactory()
    ConfigurationFactory()

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    response = client.get("/challenge/submit", headers={"Accept": "application/json"})
    assert response.status_code == 200
    assert b"ready" in response.data


def test_submit_challenge_no_session(client, init_db):
    """Test submitting challenge without logged in user."""
    response = client.post(
        "/challenge/submit",
        data={
            "url": "https://codecombat.com/play/level/dungeons-of-kithgard?course=123&course-instance=456"
        },
        follow_redirects=False,
    )

    assert response.status_code == 302
    assert "/login" in response.headers["Location"]

    with client.session_transaction() as sess:
        flashes = sess.get("_flashes", [])
        messages = [msg for cat, msg in flashes]
        assert any("No session user found" in m for m in messages)


def test_submit_challenge_no_url(client, init_db):
    """Test submitting challenge without URL."""
    sample_user = UserFactory()
    ConfigurationFactory()

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    response = client.post(
        "/challenge/submit",
        data={"url": ""},
        follow_redirects=True,
    )

    assert response.status_code == 400
    assert b"Challenge URL is required" in response.data


def test_submit_challenge_success(client, init_db):
    """Test successful challenge submission."""
    sample_user = UserFactory()
    ConfigurationFactory()

    course = CourseFactory(id="123")
    CourseInstanceFactory(id="456", course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        course_id=course.id,
        is_active=True
    )

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    response = client.post(
        "/challenge/submit",
        data={
            "url": "https://codecombat.com/play/level/dungeons-of-kithgard?course=123&course-instance=456",
            "helpers": "",
        },
        follow_redirects=True,
    )

    assert response.status_code == 200
    assert b"Congratulations" in response.data
    assert b"10.0 ducks" in response.data


@pytest.mark.parametrize("role", ["parent", "observer"])
def test_submit_challenge_refuses_parent_and_observer(client, init_db, role):
    user = UserFactory(role=role)
    ConfigurationFactory()
    with client.session_transaction() as sess:
        sess["user"] = user.id

    response = client.post(
        "/challenge/submit",
        json={"url": "https://codecombat.com/play/level/any-level?course=123&course-instance=456"},
    )

    assert response.status_code == 403
    assert response.get_json()["success"] is False
    assert ChallengeLog.query.count() == 0


def test_submit_challenge_failed(client, init_db):
    """Test failed challenge submission."""
    sample_user = UserFactory()
    ConfigurationFactory()

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    response = client.post(
        "/challenge/submit",
        data={"url": "https://codecombat.com/play/level/invalid-challenge?course=123&course-instance=456"},
        follow_redirects=True,
    )

    assert response.status_code == 400
    assert b"This course wasn't connected yet" in response.data


def test_submit_challenge_no_configuration(client, init_db):
    """Test submitting challenge when configuration is missing."""
    sample_user = UserFactory()
    Configuration.query.delete()
    db.session.commit()

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    response = client.post(
        "/challenge/submit",
        data={
            "url": "https://codecombat.com/play/level/test?course=123&course-instance=456"
        },
        follow_redirects=False,
    )

    assert response.status_code == 302

    with client.session_transaction() as sess:
        flashes = sess.get("_flashes", [])
        messages = [msg for cat, msg in flashes]
        assert any("Configuration missing" in m for m in messages)


def test_submit_challenge_with_helper(client, init_db):
    """Test challenge submission with helper information."""
    sample_user = UserFactory()
    ConfigurationFactory()
    UserFactory(username="friend_user")

    course = CourseFactory(id="123")
    CourseInstanceFactory(id="456", course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        course_id=course.id,
        is_active=True
    )

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    response = client.post(
        "/challenge/submit",
        data={
            "url": "https://codecombat.com/play/level/dungeons-of-kithgard?course=123&course-instance=456",
            "helpers": "friend_user",
        },
        follow_redirects=True,
    )

    assert response.status_code == 200

    log = ChallengeLog.query.filter_by(user_id=sample_user.id, challenge_slug="dungeons-of-kithgard").first()
    assert log is not None
    assert log.helper == "friend_user"


@pytest.mark.parametrize("notes", ["This challenge was really fun!", 5, ["note"], None])
def test_submit_challenge_ignores_legacy_notes_field(client, init_db, notes):
    """The endpoint has no notes parameter: a client that still sends one (of any
    type) gets the same claim as without it, and nothing is stored from it.
    """
    sample_user = UserFactory()
    ConfigurationFactory()

    course = CourseFactory(id="123")
    CourseInstanceFactory(id="456", course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        course_id=course.id,
        is_active=True
    )

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    response = client.post(
        "/challenge/submit",
        json={
            "url": "https://codecombat.com/play/level/dungeons-of-kithgard?course=123&course-instance=456",
            "notes": notes,
        },
    )

    assert response.status_code == 200
    assert response.get_json()["success"] is True

    logs = ChallengeLog.query.filter_by(
        user_id=sample_user.id, challenge_slug="dungeons-of-kithgard"
    ).all()
    assert len(logs) == 1
    assert logs[0].course_instance == "456"


def test_detect_and_handle_challenge_url_valid(init_db):
    """Test detecting and handling a valid challenge URL."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    sample_user = UserFactory()
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        course_id=course.id,
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        is_active=True
    )

    url = f"https://codecombat.com/play/level/dungeons-of-kithgard?course={course.id}&course-instance={course_instance.id}"
    result = detect_and_handle_challenge_url(url, sample_user, duck_multiplier=1)

    assert result["handled"] is True
    assert result["details"]["success"] is True
    assert "duck_reward" in result["details"]


def test_detect_and_handle_challenge_url_invalid(init_db):
    """Test detecting invalid URL."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    sample_user = UserFactory()
    url = "https://invalid-url.com/not-a-challenge"
    result = detect_and_handle_challenge_url(url, sample_user, duck_multiplier=1)

    assert result["handled"] is False
    assert result["details"] is None


def test_detect_and_handle_challenge_url_duplicate(init_db):
    """Test handling duplicate challenge submission."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    sample_user = UserFactory()
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        course_id=course.id,
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        is_active=True
    )

    url = f"https://codecombat.com/play/level/dungeons-of-kithgard?course={course.id}&course-instance={course_instance.id}"

    # Submit challenge first time
    result1 = detect_and_handle_challenge_url(url, sample_user, duck_multiplier=1)
    assert result1["handled"] is True
    assert result1["details"]["success"] is True

    # Try to submit same challenge again
    result2 = detect_and_handle_challenge_url(url, sample_user, duck_multiplier=1)
    assert result2["handled"] is True
    assert result2["details"]["success"] is False
    assert "already claimed" in result2["details"]["message"]


def test_detect_and_handle_challenge_url_with_multiplier(init_db):
    """Test challenge URL handling with duck multiplier."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    sample_user = UserFactory(active_track="cs")
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        course_id=course.id,
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        is_active=True
    )

    url = f"https://codecombat.com/play/level/dungeons-of-kithgard?course={course.id}&course-instance={course_instance.id}"
    result = detect_and_handle_challenge_url(url, sample_user, duck_multiplier=3)

    assert result["handled"] is True
    assert result["details"]["success"] is True
    assert result["details"]["duck_reward"] == 30


def test_detect_and_handle_challenge_url_helper_self(init_db):
    """Test that user cannot help themselves."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    sample_user = UserFactory()
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        course_id=course.id,
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        is_active=True
    )

    url = f"https://codecombat.com/play/level/dungeons-of-kithgard?course={course.id}&course-instance={course_instance.id}"
    detect_and_handle_challenge_url(
        url, sample_user, duck_multiplier=1, helper=sample_user.username
    )

    log = ChallengeLog.query.filter_by(
        user_id=sample_user.id, challenge_slug="dungeons-of-kithgard"
    ).first()

    assert log is not None
    assert log.helper == "" or log.helper is None


def test_extract_challenge_details_standard_url():
    """Test extracting details from standard challenge URL."""
    from application.routes.challenge_routes import _extract_challenge_details

    message = "https://www.ozaria.com/play/ozaria/level/1upm4l1l2b?course=5d8a57abe8919b28d5113af1&course-instance=634a512688e9fc00249dc9ba"
    result = _extract_challenge_details(message)

    assert result is not None
    assert result["domain"] == "www.ozaria.com"
    assert result["challenge_slug"] == "1upm4l1l2b"
    assert result["course_id"] == "5d8a57abe8919b28d5113af1"
    assert result["course_instance"] == "634a512688e9fc00249dc9ba"


def test_extract_challenge_details_alternative_url():
    """Test extracting details from alternative URL format."""
    from application.routes.challenge_routes import _extract_challenge_details

    message = "https://codecombat.com/s/python-basics/lessons/1/levels/123"
    result = _extract_challenge_details(message)

    assert result is not None
    assert result["domain"] == "codecombat.com"
    # The /s/<slug>/lessons/<n>/levels/<n> form carries the slug but no course parameters
    assert result["challenge_slug"] == "python-basics"
    assert result["course_id"] is None
    assert result["course_instance"] is None


def test_extract_challenge_details_no_match():
    """Test extracting details from invalid URL."""
    from application.routes.challenge_routes import _extract_challenge_details

    message = "This is not a challenge URL"
    result = _extract_challenge_details(message)

    assert result is None


def test_log_challenge_success(init_db):
    """Test successful challenge logging."""
    from application.routes.challenge_routes import _log_challenge

    sample_user = UserFactory()
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        course_id=course.id,
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        is_active=True
    )

    details = {
        "domain": "codecombat.com",
        "challenge_slug": "dungeons-of-kithgard",
        "course_id": course.id,
        "course_instance": course_instance.id,
    }

    result = _log_challenge(details, sample_user)

    assert result["success"] is True
    assert "Challenge logged successfully" in result["message"]

    log = ChallengeLog.query.filter_by(
        user_id=sample_user.id, challenge_slug="dungeons-of-kithgard"
    ).first()
    assert log is not None


def test_log_challenge_duplicate(init_db):
    """Test logging duplicate challenge."""
    from application.routes.challenge_routes import _log_challenge

    sample_user = UserFactory()
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        name="Test Challenge",
        slug="test-challenge",
        domain="codecombat.com",
        difficulty="easy",
        value=10,
        course_id=course.id,
        is_active=True,
    )

    details = {
        "domain": "codecombat.com",
        "challenge_slug": "test-challenge",
        "course_id": course.id,
        "course_instance": course_instance.id,
    }

    result1 = _log_challenge(details, sample_user)
    assert result1["success"] is True

    result2 = _log_challenge(details, sample_user)
    assert result2["success"] is False
    assert "already claimed" in result2["message"]


def test_log_challenge_with_helper(init_db):
    """Test logging challenge with helper."""
    from application.routes.challenge_routes import _log_challenge

    sample_user = UserFactory()
    UserFactory(username="helper_user")
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        name="Helper Challenge",
        slug="helper-challenge",
        domain="codecombat.com",
        difficulty="easy",
        value=10,
        course_id=course.id,
        is_active=True,
    )

    details = {
        "domain": "codecombat.com",
        "challenge_slug": "helper-challenge",
        "course_id": course.id,
        "course_instance": course_instance.id,
    }

    result = _log_challenge(details, sample_user, helper="helper_user")

    assert result["success"] is True

    log = ChallengeLog.query.filter_by(
        user_id=sample_user.id, challenge_slug="helper-challenge"
    ).first()
    assert log.helper == "helper_user"


def test_update_user_ducks_success(init_db):
    """Test updating user ducks after challenge completion."""
    from application.routes.challenge_routes import _update_user_ducks

    sample_user = UserFactory()
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        is_active=True
    )

    initial_ducks = sample_user.duck_balance
    reward = _update_user_ducks(sample_user, "dungeons-of-kithgard", duck_multiplier=1)

    assert reward == 10
    db.session.commit()
    db.session.refresh(sample_user)
    assert sample_user.duck_balance == initial_ducks + 10


def test_update_user_ducks_with_multiplier(init_db):
    """Test updating user ducks with multiplier."""
    from application.routes.challenge_routes import _update_user_ducks

    sample_user = UserFactory()
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        is_active=True
    )

    initial_ducks = sample_user.duck_balance
    reward = _update_user_ducks(sample_user, "dungeons-of-kithgard", duck_multiplier=5)

    assert reward == 50
    db.session.commit()
    db.session.refresh(sample_user)
    assert sample_user.duck_balance == initial_ducks + 50


def test_update_user_ducks_user_not_found(init_db):
    """Test updating ducks for non-existent user."""
    from application.routes.challenge_routes import _update_user_ducks

    with pytest.raises(ValueError, match="User not found"):
        _update_user_ducks(None, "dungeons-of-kithgard", duck_multiplier=1)


def test_update_user_ducks_challenge_not_found(init_db):
    """Test updating ducks for non-existent challenge."""
    from application.routes.challenge_routes import _update_user_ducks

    sample_user = UserFactory()

    with pytest.raises(ValueError, match=r"Challenge .* not found"):
        _update_user_ducks(sample_user, "nonexistent-challenge", duck_multiplier=1)


def test_update_user_ducks_case_insensitive(init_db):
    """Test that challenge lookup is case-insensitive."""
    from application.routes.challenge_routes import _update_user_ducks

    sample_user = UserFactory()
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        is_active=True
    )

    reward = _update_user_ducks(sample_user, "DUNGEONS-OF-KITHGARD", duck_multiplier=1)
    assert reward == 10


def test_url_pattern_matches_various_formats():
    """Test URL pattern regex matches various URL formats."""
    from application.routes.challenge_routes import URL_PATTERN

    test_urls = [
        "https://codecombat.com/play/level/dungeons-of-kithgard",
        "https://codecombat.com/play/level/dungeons-of-kithgard?course=intro-to-python",
        "https://codecombat.com/play/level/dungeons-of-kithgard?course=intro-to-python&course-instance=fall2024",
        "https://www.ozaria.com/play/ozaria/level/1upm4l1l2b?course=5d8a57abe8919b28d5113af1&course-instance=634a512688e9fc00249dc9ba",
        "https://codecombat.com/play/junior/level/step-change?course=65f32b6c87c07dbeb5ba1936",
    ]

    for url in test_urls:
        match = re.search(URL_PATTERN, url)
        assert match is not None, f"Failed to match URL: {url}"


def test_extract_challenge_details_domains():
    """Test extracting details from various domain URLs."""
    from application.routes.challenge_routes import _extract_challenge_details

    cc_url = "https://codecombat.com/play/level/dungeons-of-kithgard"
    cc_res = _extract_challenge_details(cc_url)
    assert cc_res["domain"] == "codecombat.com"
    assert cc_res["challenge_slug"] == "dungeons-of-kithgard"

    oz_url = "https://www.ozaria.com/play/ozaria/level/chapter-1-sky-mountain"
    oz_res = _extract_challenge_details(oz_url)
    assert oz_res["domain"] == "www.ozaria.com"
    assert oz_res["challenge_slug"] == "chapter-1-sky-mountain"

    junior_url = "https://codecombat.com/play/junior/level/step-change"
    junior_res = _extract_challenge_details(junior_url)
    assert junior_res["domain"] == "codecombat.com"
    assert junior_res["challenge_slug"] == "step-change"


@pytest.mark.parametrize(
    "host", ["codecombat.com", "www.codecombat.com", "ozaria.com", "www.ozaria.com"]
)
def test_extract_challenge_details_accepts_only_the_bookmarklet_hosts(host):
    from application.routes.challenge_routes import _extract_challenge_details

    result = _extract_challenge_details(f"https://{host}/play/level/step-change")
    assert result["domain"] == host
    assert result["challenge_slug"] == "step-change"

    shared = _extract_challenge_details(f"https://{host}/s/cs1/lessons/3/levels/4")
    assert shared["domain"] == host
    assert shared["challenge_slug"] == "cs1"


def test_extract_challenge_details_domain_is_stored_lowercase():
    from application.routes.challenge_routes import _extract_challenge_details

    result = _extract_challenge_details("https://CodeCombat.COM/play/level/step-change")

    assert result["domain"] == "codecombat.com"


@pytest.mark.parametrize(
    "url",
    [
        "https://evil.example/play/level/step-change",
        "https://codecombat.com.evil.example/play/level/step-change",
        "https://notcodecombat.com/play/level/step-change",
        "https://codecombat.com@evil.example/play/level/step-change",
        "https://staging.codecombat.com/play/level/step-change",
        "https://evil.example/s/cs1/lessons/3/levels/4",
        "http://codecombat.com/play/level/step-change",
    ],
)
def test_extract_challenge_details_rejects_other_hosts(url):
    from application.routes.challenge_routes import _extract_challenge_details

    assert _extract_challenge_details(url) is None


def test_submit_challenge_other_host_is_not_recognised(client, init_db):
    user, _, _, _, url = _seed_claim()
    _login(client, user)

    response = client.post(
        "/challenge/submit",
        json={"url": url.replace("https://codecombat.com", "https://evil.example")},
    )

    assert response.status_code == 400
    assert response.get_json()["success"] is False
    assert "does not recognize this challenge" in response.get_json()["message"]
    assert _claim_rows(user) == (0, 0)


def _popup_alert_text(body):
    """The string the popup page's alert() will show, decoded as a browser would."""
    match = re.search(r"alert\((.*)\); window\.close\(\);</script>", body)
    assert match, body
    return json.loads(match.group(1))


@pytest.mark.parametrize(
    "name",
    [
        "A Bug's Life",
        "I'll be Back",
        'Say "hi"',
        "Back\\slash",
        "Two" + chr(10) + "lines",
        "</script><img src=x onerror=alert(1)>",
        "Tom & Jerry <3",
    ],
)
def test_submit_challenge_get_success_page_escapes_the_challenge_name(
    client, init_db, name
):
    """The bookmarklet opens this GET; the name must reach the alert and the page
    as text, whatever characters it holds."""
    user, _, _, challenge, url = _seed_claim()
    user.has_auto_claimer = True
    challenge.name = name
    db.session.commit()
    _login(client, user)

    response = client.get("/challenge/submit", query_string={"url": url})

    assert response.status_code == 200
    body = response.get_data(as_text=True)
    alert_text = _popup_alert_text(body)
    assert alert_text.startswith(f"Congratulations on completing {name}! You earned ")
    assert body.count("<script>") == 1
    assert body.count("</script>") == 1
    assert body.endswith(f"{html.escape(alert_text)}</body></html>")


def test_submit_challenge_get_success_tells_the_open_app_to_reload_the_user(client, init_db):
    user, _, _, _, url = _seed_claim()
    user.has_auto_claimer = True
    db.session.commit()
    _login(client, user)

    with patch("application.routes.challenge_routes.socketio.emit") as emit:
        response = client.get("/challenge/submit", query_string={"url": url})

    assert response.status_code == 200
    updated = [call for call in emit.call_args_list if call.args[0] == "user_updated"]
    assert len(updated) == 1
    assert updated[0].kwargs["room"] == f"user:{user.id}"
    assert updated[0].args[1]["duck_balance"] == db.session.get(type(user), user.id).duck_balance


def test_submit_challenge_get_without_auto_claimer_claims_nothing(client, init_db):
    user, _, _, _, url = _seed_claim()
    user.has_auto_claimer = False
    db.session.commit()
    _login(client, user)

    response = client.get("/challenge/submit", query_string={"url": url})

    assert response.status_code == 403
    assert "Auto Claimer perk" in _popup_alert_text(response.get_data(as_text=True))
    assert _claim_rows(user) == (0, 0)


def test_submit_challenge_get_failure_page_keeps_the_message_intact(client, init_db):
    user, _, instance, _, _ = _seed_claim()
    user.has_auto_claimer = True
    db.session.commit()
    _login(client, user)
    url = (
        "https://codecombat.com/play/level/no-such-level"
        f"?course={instance.course_id}&course-instance={instance.id}"
    )

    response = client.get("/challenge/submit", query_string={"url": url})

    assert response.status_code == 400
    body = response.get_data(as_text=True)
    assert _popup_alert_text(body) == (
        "Failed: Couldn't identify challenge 'no-such-level'. "
        "Check the link and try again."
    )
    assert "Couldn&#x27;t identify challenge &#x27;no-such-level&#x27;" in body


def test_detect_and_handle_ozaria_domain(init_db):
    """Test full flow for an Ozaria domain challenge."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    sample_user = UserFactory()
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="chapter-1-sky-mountain",
        domain="www.ozaria.com",
        difficulty="medium",
        value=10,
        course_id=course.id,
        is_active=True,
    )

    url = f"https://www.ozaria.com/play/ozaria/level/chapter-1-sky-mountain?course={course.id}&course-instance={course_instance.id}"

    result = detect_and_handle_challenge_url(url, sample_user, duck_multiplier=1)

    assert result["handled"] is True
    assert result["details"]["success"] is True


def test_submit_challenge_switch_track(client, init_db):
    """Test challenge completion on mismatched track automatically switches track and ducks are awarded."""
    sample_user = UserFactory(active_track="ozaria")
    ConfigurationFactory()

    course = CourseFactory(name="CS1")
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id='cls1')
    ChallengeFactory(
        slug="dungeons-of-kithgard",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        course_id=course.id,
        is_active=True,
    )

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    url = f"https://codecombat.com/play/level/dungeons-of-kithgard?course={course.id}&course-instance={course_instance.id}"

    # Initial balance
    initial_ducks = sample_user.duck_balance

    response = client.post(
        "/challenge/submit",
        json={
            "url": url,
            "helpers": "",
        },
    )

    assert response.status_code == 200
    res_json = response.get_json()
    assert res_json["success"] is True
    assert res_json["reward_issued"] is True
    assert res_json["warning"] is None

    db.session.refresh(sample_user)
    assert sample_user.active_track == "cs"
    assert sample_user.duck_balance > initial_ducks


def test_submit_challenge_triggers_achievement(client, init_db):
    """Test that submitting a challenge evaluates achievements and returns new_awards."""
    from application.models.achievements import Achievement, UserAchievement

    sample_user = UserFactory()
    ConfigurationFactory()

    course = CourseFactory(name="CS1")
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id="cls1")
    ChallengeFactory(
        slug="first-steps",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        course_id=course.id,
        is_active=True,
    )

    ach = Achievement(name="Duck Lover", slug="duck-lover", type="ducks", requirement_value="5", reward=1)
    db.session.add(ach)
    db.session.commit()

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    url = f"https://codecombat.com/play/level/first-steps?course={course.id}&course-instance={course_instance.id}"
    response = client.post(
        "/challenge/submit",
        json={"url": url, "helpers": ""},
    )

    assert response.status_code == 200
    res_json = response.get_json()
    assert res_json["success"] is True
    assert "new_awards" in res_json
    assert any(a["slug"] == "duck-lover" for a in res_json["new_awards"])

    # Verify UserAchievement in DB
    ua = UserAchievement.query.filter_by(user_id=sample_user.id, achievement_id=ach.id).first()
    assert ua is not None


def test_submit_challenge_awards_despite_recent_evaluation(client, init_db):
    """A claim evaluates achievements even when the user was evaluated a minute ago."""
    from datetime import timedelta

    from application.models.achievements import Achievement
    from application.utilities.helper_functions import utcnow_naive

    sample_user = UserFactory()
    sample_user.last_achievement_evaluation = utcnow_naive() - timedelta(minutes=1)
    ConfigurationFactory()
    course = CourseFactory(name="CS1")
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id="cls1")
    ChallengeFactory(
        slug="first-steps",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        course_id=course.id,
        is_active=True,
    )
    db.session.add(
        Achievement(name="Duck Lover", slug="duck-lover", type="ducks", requirement_value="5", reward=1)
    )
    db.session.commit()

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    url = f"https://codecombat.com/play/level/first-steps?course={course.id}&course-instance={course_instance.id}"
    response = client.post("/challenge/submit", json={"url": url, "helpers": ""})

    assert response.status_code == 200
    assert any(a["slug"] == "duck-lover" for a in response.get_json()["new_awards"])


def test_claim_from_www_host_logs_canonical_domain(init_db):
    """A claim from a www host is logged under the challenge's domain, so progress counts it."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    sample_user = UserFactory()
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id="cls1")
    ChallengeFactory(
        slug="www-level",
        domain="codecombat.com",
        difficulty="medium",
        value=10,
        course_id=course.id,
        is_active=True,
    )

    url = f"https://www.codecombat.com/play/level/www-level?course={course.id}&course-instance={course_instance.id}"
    result = detect_and_handle_challenge_url(url, sample_user, duck_multiplier=1)

    assert result["details"]["success"] is True
    log = ChallengeLog.query.filter_by(user_id=sample_user.id).one()
    assert log.domain == "codecombat.com"


# ---------------------------------------------------------------------------
# Atomic claim (log + track + reward in one transaction), double submits,
# slug matching, input handling and error reporting
# ---------------------------------------------------------------------------

CLAIM_SLUG = "dungeons-of-kithgard"
REWARD_PATCH = "application.routes.challenge_routes._update_user_ducks"
CHALLENGE_LOGGER = "application.routes.challenge_routes"
GENERIC_FAILURE = "Could not log your challenge right now. Please try again."


def _db_error(statement="INSERT INTO challenge_logs", orig="disk I/O error"):
    """An OperationalError whose text must never reach the client."""
    return OperationalError(statement, {}, Exception(orig))


def _duplicate_error():
    return IntegrityError(
        "INSERT INTO challenge_logs",
        {},
        Exception("UNIQUE constraint failed: challenge_logs.user_id"),
    )


def _seed_claim(slug=CLAIM_SLUG, value=10, **user_kwargs):
    """Create a user, configuration, course, instance and one challenge."""
    user = UserFactory(**user_kwargs)
    ConfigurationFactory()
    course = CourseFactory(name="CS1")
    instance = CourseInstanceFactory(course_id=course.id, classroom_id="cls1")
    challenge = ChallengeFactory(
        slug=slug,
        domain="codecombat.com",
        value=value,
        course_id=course.id,
        is_active=True,
    )
    url = (
        f"https://codecombat.com/play/level/{slug}"
        f"?course={course.id}&course-instance={instance.id}"
    )
    return user, course, instance, challenge, url


def _login(client, user):
    with client.session_transaction() as sess:
        sess["user"] = user.id


def _claim_rows(user):
    """(challenge logs, challenge duck transactions) persisted for the user."""
    db.session.expire_all()
    logs = ChallengeLog.query.filter_by(user_id=user.id).count()
    ducks = DuckTransaction.query.filter(
        DuckTransaction.user_id == user.id,
        DuckTransaction.reason.like("Challenge:%"),
    ).count()
    return logs, ducks


def _details(course, instance, slug=CLAIM_SLUG):
    return {
        "domain": "codecombat.com",
        "challenge_slug": slug,
        "course_id": course.id,
        "course_instance": instance.id,
    }


@pytest.mark.parametrize(
    "error",
    [
        RuntimeError("Error updating user ducks: (sqlite3.OperationalError) secret"),
        ValueError("Challenge not found"),
    ],
)
def test_submit_challenge_duck_failure_persists_nothing_and_retry_succeeds(
    client, init_db, error
):
    """A failed reward leaves no log/ducks/track change, and a retry then works."""
    user, _, _, _, url = _seed_claim(active_track="ozaria")
    _login(client, user)
    initial_ducks = user.duck_balance

    with patch(REWARD_PATCH, side_effect=error):
        response = client.post("/challenge/submit", json={"url": url})

    assert response.status_code == 400
    body = response.get_json()
    assert body["success"] is False
    assert "already claimed" not in body["message"]
    assert "secret" not in body["message"]
    assert _claim_rows(user) == (0, 0)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks
    assert user.active_track == "ozaria"

    # Retry with the failure gone: a real claim, not "already claimed"
    response = client.post("/challenge/submit", json={"url": url})

    assert response.status_code == 200
    assert response.get_json()["success"] is True
    assert _claim_rows(user) == (1, 1)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks + 10
    assert user.active_track == "cs"


def test_submit_challenge_double_submit_awards_once(client, init_db):
    """Submitting the same claim twice only pays out the first time."""
    user, _, _, _, url = _seed_claim()
    _login(client, user)
    initial_ducks = user.duck_balance

    first = client.post("/challenge/submit", json={"url": url})
    second = client.post("/challenge/submit", json={"url": url})

    assert first.status_code == 200
    assert second.status_code == 400
    assert "already claimed" in second.get_json()["message"]
    assert _claim_rows(user) == (1, 1)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks + 10


def test_submit_challenge_lost_race_is_told_already_claimed(client, init_db):
    """The loser of a double-submit race (IntegrityError on commit) gets no ducks."""
    user, _, _, _, url = _seed_claim(active_track="ozaria")
    _login(client, user)
    initial_ducks = user.duck_balance

    with patch.object(db.session, "commit", side_effect=_duplicate_error()):
        response = client.post("/challenge/submit", json={"url": url})

    assert response.status_code == 400
    body = response.get_json()
    assert body["success"] is False
    assert "already claimed" in body["message"]
    assert "UNIQUE" not in body["message"]
    assert _claim_rows(user) == (0, 0)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks
    assert user.active_track == "ozaria"


def test_detect_and_handle_commits_once(init_db):
    """The log, track/activity fields and ducks share a single commit."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    user, _, _, _, url = _seed_claim()

    with patch.object(db.session, "commit", wraps=db.session.commit) as commit_spy:
        result = detect_and_handle_challenge_url(url, user, duck_multiplier=1)

    assert result["details"]["success"] is True
    assert commit_spy.call_count == 1
    # The ORM object used internally is not leaked to callers
    assert "challenge" not in result["details"]
    # Everything is really committed: a rollback now must not undo it
    db.session.rollback()
    assert _claim_rows(user) == (1, 1)


def test_log_challenge_stages_without_committing(init_db):
    """_log_challenge leaves the commit to its caller."""
    from application.routes.challenge_routes import _log_challenge

    user, course, instance, challenge, _ = _seed_claim()

    result = _log_challenge(_details(course, instance), user)

    assert result["success"] is True
    assert result["challenge"].id == challenge.id
    db.session.rollback()
    assert _claim_rows(user) == (0, 0)


@pytest.mark.parametrize(
    "error",
    [
        RuntimeError("boom"),
        ValueError("boom"),
        _db_error("UPDATE users SET duck_balance=?", "database is locked"),
    ],
)
def test_detect_and_handle_reward_failure_rolls_back_everything(init_db, error, caplog):
    """A failing duck update rolls back the log row and the track change too."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    user, _, _, _, url = _seed_claim(active_track="ozaria")
    initial_ducks = user.duck_balance

    with caplog.at_level(logging.ERROR, logger=CHALLENGE_LOGGER):
        with patch(REWARD_PATCH, side_effect=error):
            result = detect_and_handle_challenge_url(url, user, duck_multiplier=1)

    assert result["handled"] is True
    details = result["details"]
    assert details["success"] is False
    assert details["message"] == GENERIC_FAILURE
    assert any(
        r.name == CHALLENGE_LOGGER and r.exc_info and CLAIM_SLUG in r.getMessage()
        for r in caplog.records
    )
    assert _claim_rows(user) == (0, 0)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks
    assert user.active_track == "ozaria"

    # A retry is a normal first claim
    retry = detect_and_handle_challenge_url(url, user, duck_multiplier=1)
    assert retry["details"]["success"] is True
    assert retry["details"]["duck_reward"] == 10
    assert _claim_rows(user) == (1, 1)


def test_detect_and_handle_commit_failure_is_generic_and_rolled_back(init_db):
    """A database error at commit time is not echoed and leaves nothing behind."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    user, _, _, _, url = _seed_claim(active_track="ozaria")
    initial_ducks = user.duck_balance

    with patch.object(db.session, "commit", side_effect=_db_error()):
        result = detect_and_handle_challenge_url(url, user, duck_multiplier=1)

    details = result["details"]
    assert details["success"] is False
    assert details["message"] == GENERIC_FAILURE
    assert _claim_rows(user) == (0, 0)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks
    assert user.active_track == "ozaria"


def test_detect_and_handle_integrity_error_reports_already_claimed(init_db):
    """IntegrityError at commit means someone else claimed it first: no ducks."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    user, _, _, _, url = _seed_claim()
    initial_ducks = user.duck_balance

    with patch.object(db.session, "commit", side_effect=_duplicate_error()):
        result = detect_and_handle_challenge_url(url, user, duck_multiplier=1)

    assert result["handled"] is True
    assert result["details"]["success"] is False
    assert "already claimed" in result["details"]["message"]
    assert _claim_rows(user) == (0, 0)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks


def test_log_challenge_integrity_error_on_insert_reports_already_claimed(init_db):
    """A duplicate rejected by the database at insert time is 'already claimed'."""
    from application.routes.challenge_routes import _log_challenge

    user, course, instance, _, _ = _seed_claim()

    with patch.object(db.session, "flush", side_effect=_duplicate_error()):
        result = _log_challenge(_details(course, instance), user)

    assert result["success"] is False
    assert "already claimed" in result["message"]
    assert "UNIQUE" not in result["message"]
    assert _claim_rows(user) == (0, 0)


def test_log_challenge_database_error_is_logged_not_returned(init_db, caplog):
    """DB error text is logged server-side and never returned to the client."""
    from application.routes.challenge_routes import _log_challenge

    user, course, instance, _, _ = _seed_claim()
    user_id = user.id

    with caplog.at_level(logging.ERROR, logger=CHALLENGE_LOGGER):
        with patch.object(db.session, "flush", side_effect=_db_error()):
            result = _log_challenge(_details(course, instance), user)

    assert result["success"] is False
    assert result["message"] == GENERIC_FAILURE
    records = [r for r in caplog.records if r.name == CHALLENGE_LOGGER]
    assert records
    assert records[0].exc_info is not None
    assert str(user_id) in records[0].getMessage()
    assert CLAIM_SLUG in records[0].getMessage()
    assert _claim_rows(user) == (0, 0)


def test_submit_challenge_unknown_slug_is_rejected(client, init_db):
    """A real course instance but no matching Challenge is refused."""
    user = UserFactory()
    ConfigurationFactory()
    course = CourseFactory()
    instance = CourseInstanceFactory(course_id=course.id, classroom_id="cls1")
    _login(client, user)
    initial_ducks = user.duck_balance

    url = (
        "https://codecombat.com/play/level/does-not-exist"
        f"?course={course.id}&course-instance={instance.id}"
    )
    response = client.post("/challenge/submit", json={"url": url})

    assert response.status_code == 400
    body = response.get_json()
    assert body["success"] is False
    assert "Couldn't identify challenge" in body["message"]
    assert not body["course_instance_not_found"]
    assert _claim_rows(user) == (0, 0)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks


@pytest.mark.parametrize("other_slug", ["a-b", "axb"])
def test_underscore_in_slug_is_not_a_wildcard(init_db, other_slug):
    """'_' in a URL slug must not match other characters (LIKE wildcard)."""
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    user, _, _, _, url = _seed_claim(slug=other_slug)
    url = url.replace(f"/level/{other_slug}?", "/level/a_b?")

    result = detect_and_handle_challenge_url(url, user, duck_multiplier=1)

    assert result["handled"] is True
    assert result["details"]["success"] is False
    assert "Couldn't identify challenge 'a_b'" in result["details"]["message"]
    assert _claim_rows(user) == (0, 0)


def test_resolve_challenge_matching_rules(init_db):
    """Exact, case-insensitive and dash/space tolerant, never a LIKE match."""
    from application.routes.challenge_routes import _resolve_challenge

    spaced = ChallengeFactory(slug="lava lake", name="Lava Lake")
    plain = ChallengeFactory(slug="plain-slug", name="Plain")
    upper = ChallengeFactory(slug="Mixed-Case", name="Mixed Upper")
    lower = ChallengeFactory(slug="mixed-case", name="Mixed Lower")

    assert _resolve_challenge("lava-lake").id == spaced.id
    assert _resolve_challenge("LAVA-LAKE").id == spaced.id
    assert _resolve_challenge("PLAIN-slug").id == plain.id
    # An exact-case match wins when rows differ only by case
    assert _resolve_challenge("mixed-case").id == lower.id
    assert _resolve_challenge("Mixed-Case").id == upper.id
    # Otherwise the lowest id wins, so the choice is deterministic
    assert _resolve_challenge("MIXED-CASE").id == min(upper.id, lower.id)
    # No LIKE semantics
    assert _resolve_challenge("plain_slug") is None
    assert _resolve_challenge("%") is None
    assert _resolve_challenge("pl_in-slug") is None
    assert _resolve_challenge("") is None
    assert _resolve_challenge(None) is None


def test_claim_resolves_the_challenge_only_once(init_db):
    """The validated row is the one used for the track and the reward."""
    from application.routes import challenge_routes
    from application.routes.challenge_routes import detect_and_handle_challenge_url

    user, _, _, _, url = _seed_claim(active_track="ozaria")

    with patch.object(
        challenge_routes,
        "_resolve_challenge",
        wraps=challenge_routes._resolve_challenge,
    ) as resolve_spy:
        result = detect_and_handle_challenge_url(url, user, duck_multiplier=2)

    assert result["details"]["success"] is True
    assert result["details"]["duck_reward"] == 20
    assert resolve_spy.call_count == 1
    db.session.refresh(user)
    assert user.active_track == "cs"


def test_update_user_ducks_accepts_resolved_challenge(init_db):
    """_update_user_ducks can take the Challenge object itself."""
    from application.routes.challenge_routes import _update_user_ducks

    user = UserFactory()
    challenge = ChallengeFactory(slug=CLAIM_SLUG, value=7)

    assert _update_user_ducks(user, challenge, duck_multiplier=2) == 14
    db.session.commit()
    db.session.refresh(user)
    assert user.duck_balance == 14


@pytest.mark.parametrize("helpers", [5, ["friend"], {"name": "friend"}, True])
def test_submit_challenge_json_non_string_helpers_is_400(client, init_db, helpers):
    user, _, _, _, url = _seed_claim()
    _login(client, user)

    response = client.post("/challenge/submit", json={"url": url, "helpers": helpers})

    assert response.status_code == 400
    assert response.get_json()["success"] is False
    assert _claim_rows(user) == (0, 0)


@pytest.mark.parametrize("helpers", [None, 0, [], ""])
def test_submit_challenge_json_empty_helpers_still_works(client, init_db, helpers):
    """null/empty helpers keep meaning 'no helper'."""
    user, _, _, _, url = _seed_claim()
    _login(client, user)

    response = client.post(
        "/challenge/submit", json={"url": url, "helpers": helpers}
    )

    assert response.status_code == 200
    assert response.get_json()["success"] is True


@pytest.mark.parametrize(
    "url", [123, ["https://codecombat.com/play/level/x"], {"a": 1}, True]
)
def test_submit_challenge_json_non_string_url_is_400(client, init_db, url):
    user, _, _, _, _ = _seed_claim()
    _login(client, user)

    response = client.post("/challenge/submit", json={"url": url})

    assert response.status_code == 400
    assert response.get_json() == {
        "success": False,
        "message": "Challenge URL is required",
    }


@pytest.mark.parametrize(
    "body", ["[1, 2]", '"just a string"', "42", "null", "{not json", ""]
)
def test_submit_challenge_invalid_json_body_is_json_400(client, init_db, body):
    user, _, _, _, _ = _seed_claim()
    _login(client, user)

    response = client.post(
        "/challenge/submit", data=body, content_type="application/json"
    )

    assert response.status_code == 400
    assert response.is_json
    assert response.get_json() == {"success": False, "message": "Invalid JSON body"}


def test_submit_challenge_unknown_user_json_returns_401(client, init_db):
    ConfigurationFactory()
    with client.session_transaction() as sess:
        sess["user"] = 987654  # stale session: no such user

    response = client.post(
        "/challenge/submit",
        json={"url": "https://codecombat.com/play/level/x?course=1"},
    )

    assert response.status_code == 401
    assert response.get_json() == {"success": False, "message": "Unknown user"}


def test_submit_challenge_unknown_user_form_still_redirects(client, init_db):
    ConfigurationFactory()
    with client.session_transaction() as sess:
        sess["user"] = 987654

    response = client.post(
        "/challenge/submit",
        data={"url": "https://codecombat.com/play/level/x?course=1"},
        follow_redirects=False,
    )

    assert response.status_code == 302
    assert "/login" in response.headers["Location"]
    with client.session_transaction() as sess:
        assert any("Unknown user" in m for _, m in sess.get("_flashes", []))


def test_submit_challenge_no_configuration_json_returns_503(client, init_db):
    user = UserFactory()
    Configuration.query.delete()
    db.session.commit()
    _login(client, user)

    response = client.post(
        "/challenge/submit",
        json={"url": "https://codecombat.com/play/level/test?course=1"},
    )

    assert response.status_code == 503
    assert response.get_json() == {
        "success": False,
        "message": "Configuration missing",
    }


@pytest.mark.parametrize(
    "transform",
    [
        str.upper,
        str.title,
        lambda name: f"  {name}  ",
        lambda name: f"\t{name.upper()}\n",
    ],
)
def test_log_challenge_helper_self_check_ignores_case_and_whitespace(
    init_db, transform
):
    from application.routes.challenge_routes import _log_challenge

    user, course, instance, _, _ = _seed_claim()

    result = _log_challenge(
        _details(course, instance), user, helper=transform(user.username)
    )

    assert result["success"] is True
    log = ChallengeLog.query.filter_by(user_id=user.id).one()
    assert log.helper == ""


@pytest.mark.parametrize(
    ("helper", "expected"),
    [
        ("  friend_user \t", "friend_user"),
        ("  FRIEND_User ", "friend_user"),
        ("no_such_user", ""),
        ("x" * 150, ""),
        (12345, ""),
        (None, ""),
    ],
)
def test_log_challenge_helper_is_normalised(init_db, helper, expected):
    """Direct callers get the same stripping, bounding and type safety."""
    from application.routes.challenge_routes import _log_challenge

    user, course, instance, _, _ = _seed_claim()
    UserFactory(username="friend_user")

    result = _log_challenge(_details(course, instance), user, helper=helper)

    assert result["success"] is True
    log = ChallengeLog.query.filter_by(user_id=user.id).one()
    assert log.helper == expected


def test_real_unique_index_duplicate_is_already_claimed_and_session_recovers(
    client, init_db
):
    """A genuine IntegrityError (not a mocked one) means 'already claimed'.

    The duplicate check sees every row the schema's own unique index would refuse,
    so a stricter index (on the lowered slug) is created here on the throw-away
    test database only. The rival row differs by case, so the duplicate check
    misses it but the index rejects the claim's own insert, like the loser of a
    double-submit race.
    """
    from sqlalchemy import text

    user, course, instance, challenge, url = _seed_claim(active_track="ozaria")
    db.session.execute(
        text(
            "CREATE UNIQUE INDEX uq_test_claim ON challenge_logs "
            "(user_id, lower(challenge_slug), course_instance)"
        )
    )
    db.session.add(
        ChallengeLog(
            user_id=user.id,
            domain="codecombat.com",
            challenge_slug=challenge.slug.upper(),
            course_id=course.id,
            course_instance=instance.id,
        )
    )
    db.session.commit()
    _login(client, user)
    initial_ducks = user.duck_balance

    response = client.post("/challenge/submit", json={"url": url})

    assert response.status_code == 400
    body = response.get_json()
    assert body["success"] is False
    assert "already claimed" in body["message"]
    assert "UNIQUE" not in body["message"]
    # Only the rival's row exists; the loser got no ducks and no track change
    assert _claim_rows(user) == (1, 0)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks
    assert user.active_track == "ozaria"

    # The session recovered: a different level can still be claimed
    other = ChallengeFactory(
        slug="other-level",
        domain="codecombat.com",
        value=3,
        course_id=course.id,
        is_active=True,
    )
    other_url = url.replace(f"/level/{challenge.slug}?", f"/level/{other.slug}?")
    response = client.post("/challenge/submit", json={"url": other_url})

    assert response.status_code == 200
    assert response.get_json()["success"] is True
    assert _claim_rows(user) == (2, 1)


def test_schema_refuses_the_log_of_a_claim_that_lost_the_race(client, init_db):
    """The unique index of the schema itself stops a second log of one claim.

    The rival's row is written after the claim's duplicate check and before its
    own insert, on the same connection, so the rollback removes both rows.
    """
    from sqlalchemy import event, insert

    user, course, instance, challenge, url = _seed_claim(active_track="ozaria")
    _login(client, user)
    initial_ducks = user.duck_balance
    rival = {
        "user_id": user.id,
        "domain": "codecombat.com",
        "challenge_slug": challenge.slug,
        "course_id": course.id,
        "course_instance": instance.id,
    }

    def rival_logs_first(mapper, connection, target):
        connection.execute(insert(ChallengeLog.__table__).values(**rival))

    event.listen(ChallengeLog, "before_insert", rival_logs_first)
    try:
        response = client.post("/challenge/submit", json={"url": url})
    finally:
        event.remove(ChallengeLog, "before_insert", rival_logs_first)

    assert response.status_code == 400
    body = response.get_json()
    assert body["success"] is False
    assert "already claimed" in body["message"]
    assert "UNIQUE" not in body["message"]
    assert _claim_rows(user) == (0, 0)
    db.session.refresh(user)
    assert user.duck_balance == initial_ducks
    assert user.active_track == "ozaria"


def _helper_scenario():
    """Create a valid course/challenge/instance and return the challenge details."""
    course = CourseFactory()
    course_instance = CourseInstanceFactory(course_id=course.id, classroom_id="cls1")
    ChallengeFactory(
        slug="case-challenge",
        course_id=course.id,
        domain="codecombat.com",
        difficulty="easy",
        value=10,
        is_active=True,
    )
    return {
        "domain": "codecombat.com",
        "challenge_slug": "case-challenge",
        "course_id": course.id,
        "course_instance": course_instance.id,
    }


@pytest.mark.parametrize("typed", ["BEN", "Ben", "  ben  "])
def test_log_challenge_self_helper_is_blanked_case_insensitively(init_db, typed):
    """Typing your own username in any case/spacing must not store a helper."""
    from application.routes.challenge_routes import _log_challenge
    from application.services.achievement_engine import compute_user_stats

    ben = UserFactory(_username="ben")
    details = _helper_scenario()

    result = _log_challenge(details, ben, helper=typed)

    assert result["success"] is True
    log = ChallengeLog.query.filter_by(user_id=ben.id).one()
    assert log.helper == ""
    # ...so it does not count toward his own "community" achievement
    assert compute_user_stats(ben)["community_count"] == 0


def test_log_challenge_other_users_helper_credits_the_helper(init_db):
    """'Ben' typed on someone else's log counts for user 'ben'."""
    from application.routes.challenge_routes import _log_challenge
    from application.services.achievement_engine import compute_user_stats

    ben = UserFactory(_username="ben")
    friend = UserFactory()
    details = _helper_scenario()

    result = _log_challenge(details, friend, helper="Ben")

    assert result["success"] is True
    log = ChallengeLog.query.filter_by(user_id=friend.id).one()
    assert log.helper == "ben"
    assert compute_user_stats(ben)["community_count"] == 1


def test_log_challenge_helper_that_is_no_user_is_dropped(init_db):
    from application.routes.challenge_routes import _log_challenge

    friend = UserFactory()
    details = _helper_scenario()

    result = _log_challenge(details, friend, helper="nobody_here")

    assert result["success"] is True
    assert ChallengeLog.query.filter_by(user_id=friend.id).one().helper == ""


# ---------------------------------------------------------------------------
# CORS: bookmarklet origins and the allow-list shared with the app-wide config
# ---------------------------------------------------------------------------


def _preflight(client, origin):
    return client.options(
        "/challenge/submit",
        headers={"Origin": origin, "Access-Control-Request-Method": "POST"},
    )


@pytest.mark.parametrize("origin", BOOKMARKLET_ORIGINS)
def test_challenge_submit_preflight_allows_bookmarklet_origins(client, origin):
    """The CodeCombat/Ozaria bookmarklet posts credentialed requests from these sites."""
    response = _preflight(client, origin)

    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == origin
    assert response.headers["Access-Control-Allow-Credentials"] == "true"


def test_bookmarklet_origins_are_the_codecombat_and_ozaria_sites():
    assert BOOKMARKLET_ORIGINS == [
        "https://codecombat.com",
        "https://www.codecombat.com",
        "https://ozaria.com",
        "https://www.ozaria.com",
    ]


def test_challenge_submit_preflight_allows_app_origins(client):
    from application.routes.challenge_routes import FRONTEND_ORIGINS

    for origin in FRONTEND_ORIGINS:
        response = _preflight(client, origin)
        assert response.headers["Access-Control-Allow-Origin"] == origin
        assert response.headers["Access-Control-Allow-Credentials"] == "true"


def test_challenge_submit_preflight_rejects_unknown_origin(client):
    response = _preflight(client, "https://evil.example.com")

    assert "Access-Control-Allow-Origin" not in response.headers


def test_challenge_origins_are_app_plus_bookmarklet_origins():
    from application.routes.challenge_routes import CHALLENGE_ORIGINS, FRONTEND_ORIGINS

    assert [*FRONTEND_ORIGINS, *BOOKMARKLET_ORIGINS] == CHALLENGE_ORIGINS


def test_frontend_origins_follow_environment(monkeypatch):
    """Localhost origins are defaults only outside production; CORS_ORIGINS overrides both."""
    from application.routes.challenge_routes import _frontend_origins

    monkeypatch.delenv("CORS_ORIGINS", raising=False)

    monkeypatch.setenv("FLASK_ENV", "production")
    assert _frontend_origins() == DEFAULT_PROD_CORS_ORIGINS
    assert not any("localhost" in o or "127.0.0.1" in o for o in _frontend_origins())

    monkeypatch.setenv("FLASK_ENV", "development")
    assert _frontend_origins() == DEFAULT_DEV_CORS_ORIGINS

    monkeypatch.setenv("FLASK_ENV", "production")
    monkeypatch.setenv("CORS_ORIGINS", " https://a.example , https://b.example ,")
    assert _frontend_origins() == ["https://a.example", "https://b.example"]


# ---------------------------------------------------------------------------
# Enrollment logging: lines go through the module logger (not the root logger),
# so they survive the root logger no longer being forced to INFO.
# ---------------------------------------------------------------------------


def _enrollment_records(caplog):
    return [r for r in caplog.records if "[Enrollment]" in r.getMessage()]


def test_enrollment_logs_through_the_module_logger(init_db, caplog):
    from application.routes.challenge_routes import _enroll_user_in_classroom
    from tests.factories import ClassroomFactory

    user = UserFactory()
    classroom = ClassroomFactory()

    with caplog.at_level(logging.INFO, logger=CHALLENGE_LOGGER):
        with patch("application.socket_events.emit_classroom_enrolled"):
            _enroll_user_in_classroom(user, classroom.id)

    records = _enrollment_records(caplog)
    assert [(r.name, r.levelno) for r in records] == [(CHALLENGE_LOGGER, logging.INFO)]
    assert f"User {user.id} enrolled in classroom '{classroom.id}'" in records[0].getMessage()


def test_enrollment_warns_through_the_module_logger_for_an_unknown_classroom(init_db, caplog):
    from application.routes.challenge_routes import _enroll_user_in_classroom

    user = UserFactory()

    with caplog.at_level(logging.INFO, logger=CHALLENGE_LOGGER):
        _enroll_user_in_classroom(user, "no-such-classroom")

    records = _enrollment_records(caplog)
    assert [(r.name, r.levelno) for r in records] == [(CHALLENGE_LOGGER, logging.WARNING)]


def test_enrollment_failure_is_logged_through_the_module_logger(init_db, caplog):
    from application.routes.challenge_routes import _enroll_user_in_classroom
    from tests.factories import ClassroomFactory

    user = UserFactory()
    classroom = ClassroomFactory()

    with caplog.at_level(logging.INFO, logger=CHALLENGE_LOGGER):
        with patch(
            "application.socket_events.emit_classroom_enrolled",
            side_effect=RuntimeError("socket down"),
        ):
            _enroll_user_in_classroom(user, classroom.id)

    failures = [r for r in _enrollment_records(caplog) if r.levelno == logging.ERROR]
    assert [r.name for r in failures] == [CHALLENGE_LOGGER]
    assert failures[0].exc_info


def test_submit_challenge_claim_survives_a_failing_achievement_check(client, init_db):
    user, _, _, _, url = _seed_claim()
    _login(client, user)

    with patch(
        "application.services.achievement_engine.evaluate_user",
        side_effect=OperationalError("x", {}, Exception("database is locked")),
    ):
        response = client.post("/challenge/submit", json={"url": url})

    assert response.status_code == 200
    body = response.get_json()
    assert body["success"] is True
    assert body["new_awards"] == []
    assert _claim_rows(user)[0] == 1


def _unknown_instance_url(instance_id):
    return f"https://codecombat.com/play/level/{CLAIM_SLUG}?course-instance={instance_id}"


def test_unknown_course_instance_requests_are_capped_per_student(client, init_db):
    from application.models.course_instance_request import CourseInstanceRequest
    from application.routes.challenge_routes import _MAX_PENDING_COURSE_REQUESTS

    user = UserFactory()
    ConfigurationFactory()
    _login(client, user)

    for i in range(_MAX_PENDING_COURSE_REQUESTS + 3):
        response = client.post("/challenge/submit", json={"url": _unknown_instance_url(f"missing{i}")})
        assert response.status_code == 400

    assert CourseInstanceRequest.query.filter_by(student_id=user.id).count() == _MAX_PENDING_COURSE_REQUESTS


def test_submit_challenge_unknown_instance_requests_again_after_rejection(client, init_db):
    from application.models.course_instance_request import CourseInstanceRequest

    user = UserFactory()
    ConfigurationFactory()
    course = CourseFactory()
    db.session.add(
        CourseInstanceRequest(
            student_id=user.id,
            course_instance_id="missing-instance",
            url="https://codecombat.com/old",
            status="rejected",
        )
    )
    db.session.commit()
    _login(client, user)

    url = (
        "https://codecombat.com/play/level/does-not-exist"
        f"?course={course.id}&course-instance=missing-instance"
    )
    response = client.post("/challenge/submit", json={"url": url})

    assert response.status_code == 400
    assert "automatically requested" in response.get_json()["message"]
    statuses = [
        r.status
        for r in CourseInstanceRequest.query.filter_by(course_instance_id="missing-instance")
    ]
    assert sorted(statuses) == ["pending", "rejected"]


def test_unknown_course_instance_with_a_long_id_creates_no_request(client, init_db):
    from application.models.course_instance_request import CourseInstanceRequest

    user = UserFactory()
    ConfigurationFactory()
    _login(client, user)

    response = client.post("/challenge/submit", json={"url": _unknown_instance_url("x" * 200)})

    assert response.status_code == 400
    assert CourseInstanceRequest.query.count() == 0
