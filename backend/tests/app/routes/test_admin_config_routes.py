import pytest
from application.extensions import db
from application.models.banned_words import BannedWords
from application.models.configuration import Configuration


def login_as_admin(client, admin_user):
    with client.session_transaction() as sess:
        sess["_user_id"] = str(admin_user.id)
        sess["_fresh"] = True
        sess["user"] = admin_user.id


def test_admin_config_routes(client, sample_admin, init_db):
    login_as_admin(client, sample_admin)

    resp = client.post("/api/admin/toggle-message-sending")
    assert resp.status_code == 200
    assert resp.json["success"] is True

    resp = client.post("/api/admin/update_duck_multiplier", json={"multiplier": 2.5})
    assert resp.status_code == 200
    assert resp.json["success"] is True
    assert resp.json["new_multiplier"] == 2.5

    resp = client.post("/api/admin/update_duck_multiplier", json={})
    assert resp.status_code == 400

    resp = client.post(
        "/api/admin/update_duck_multiplier", json={"multiplier": "invalid"}
    )
    assert resp.status_code == 400

    resp = client.post(
        "/api/admin/add-banned-word", data={"word": "badword", "reason": "offensive"}
    )
    assert resp.status_code == 200
    assert resp.json["success"] is True

    resp = client.post("/api/admin/add-banned-word", data={"word": "badword"})
    assert resp.status_code == 400

    resp = client.post("/api/admin/add-banned-word", data={})
    assert resp.status_code == 400


def test_ai_teacher_routes_removed(test_app):
    """The AI teacher feature was removed: neither its admin toggle nor its
    chat endpoint is registered any more."""
    rules = [rule.rule for rule in test_app.url_map.iter_rules()]

    assert "/api/admin/toggle-ai" not in rules
    assert not any(rule.startswith("/ai/") for rule in rules)


@pytest.mark.parametrize(
    "value",
    [float("nan"), float("inf"), float("-inf"), -1, -0.5, 100.01, "nan", "inf", "-3"],
)
def test_update_duck_multiplier_rejects_out_of_range(
    client, sample_admin, sample_configuration, value
):
    login_as_admin(client, sample_admin)
    resp = client.post("/api/admin/update_duck_multiplier", json={"multiplier": 2.0})
    assert resp.status_code == 200

    resp = client.post("/api/admin/update_duck_multiplier", json={"multiplier": value})

    assert resp.status_code == 400
    assert resp.json["success"] is False
    # The previously stored multiplier is untouched.
    assert Configuration.query.first().duck_multiplier == 2.0


def test_update_duck_multiplier_rejects_value_too_large_for_a_float(
    client, sample_admin, sample_configuration
):
    login_as_admin(client, sample_admin)

    # float(10**400) raises OverflowError; that is a bad value (400), not a server error.
    resp = client.post(
        "/api/admin/update_duck_multiplier", json={"multiplier": 10**400}
    )

    assert resp.status_code == 400
    assert resp.json["success"] is False


@pytest.mark.parametrize("value", [0, 0.0, "0", 1, 100, 99.9])
def test_update_duck_multiplier_accepts_boundaries(
    client, sample_admin, sample_configuration, value
):
    login_as_admin(client, sample_admin)

    resp = client.post("/api/admin/update_duck_multiplier", json={"multiplier": value})

    assert resp.status_code == 200
    assert resp.json["new_multiplier"] == float(value)
    assert Configuration.query.first().duck_multiplier == float(value)


@pytest.mark.parametrize(
    ("body", "content_type"),
    [
        ("null", "application/json"),
        ("[1, 2]", "application/json"),
        ("not json at all", "application/json"),
        ("multiplier=2", "application/x-www-form-urlencoded"),
        ("", None),
    ],
)
def test_update_duck_multiplier_without_a_json_object_is_a_400(
    client, sample_admin, sample_configuration, body, content_type
):
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/admin/update_duck_multiplier", data=body, content_type=content_type
    )

    assert resp.status_code == 400
    assert resp.json == {"success": False, "error": "No multiplier provided"}
    assert Configuration.query.first().duck_multiplier == 1.0


def test_toggle_message_sending_creates_a_missing_configuration(
    client, sample_admin, init_db
):
    login_as_admin(client, sample_admin)
    Configuration.query.delete()
    db.session.commit()

    resp = client.post("/api/admin/toggle-message-sending")

    assert resp.status_code == 200
    # The created row starts enabled, so the toggle disables it.
    assert resp.json["status"] is False
    assert Configuration.query.one().message_sending_enabled is False


def test_update_duck_multiplier_creates_a_missing_configuration(
    client, sample_admin, init_db
):
    login_as_admin(client, sample_admin)
    Configuration.query.delete()
    db.session.commit()

    resp = client.post("/api/admin/update_duck_multiplier", json={"multiplier": 3})

    assert resp.status_code == 200
    assert resp.json == {"success": True, "new_multiplier": 3.0}
    config = Configuration.query.one()
    assert config.duck_multiplier == 3.0
    assert config.message_sending_enabled is True


def test_add_banned_word_strips_whitespace(client, sample_admin):
    login_as_admin(client, sample_admin)

    resp = client.post("/api/admin/add-banned-word", data={"word": "  padded 	"})

    assert resp.status_code == 200
    assert "'padded'" in resp.json["message"]
    assert [w.word for w in BannedWords.query.filter_by(word="padded")] == ["padded"]
    assert BannedWords.query.filter(BannedWords.word.like("% %")).count() == 0


def test_add_banned_word_duplicate_after_trimming_is_rejected(client, sample_admin):
    login_as_admin(client, sample_admin)
    assert client.post("/api/admin/add-banned-word", data={"word": "bad"}).status_code == 200

    resp = client.post("/api/admin/add-banned-word", data={"word": "  bad  "})

    assert resp.status_code == 400
    assert resp.json["message"] == "Word already banned"
    assert BannedWords.query.filter_by(word="bad").count() == 1


def test_add_banned_word_whitespace_only_is_empty(client, sample_admin):
    login_as_admin(client, sample_admin)

    resp = client.post("/api/admin/add-banned-word", data={"word": "   "})

    assert resp.status_code == 400
    assert resp.json["message"] == "Word cannot be empty"


@pytest.mark.parametrize(
    ("first", "second"),
    [
        ("bad", "Bad"),
        ("Bad", "bad"),
        ("bad", "BAD"),
        ("bad", "  bAd "),
        ("straße", "STRASSE"),  # lower() leaves the sharp s alone; casefold() does not
    ],
)
def test_add_banned_word_duplicate_ignoring_case_is_rejected(client, sample_admin, first, second):
    login_as_admin(client, sample_admin)
    assert client.post("/api/admin/add-banned-word", data={"word": first}).status_code == 200

    resp = client.post("/api/admin/add-banned-word", data={"word": second})

    assert resp.status_code == 400
    assert resp.json["message"] == "Word already banned"
    # The first spelling is kept as entered and no second row appears
    assert [w.word for w in BannedWords.query.all()] == [first]


def test_add_banned_word_accepts_a_different_word_with_the_same_letters_inside(client, sample_admin):
    login_as_admin(client, sample_admin)
    assert client.post("/api/admin/add-banned-word", data={"word": "bad"}).status_code == 200

    resp = client.post("/api/admin/add-banned-word", data={"word": "Badger"})

    assert resp.status_code == 200
    assert sorted(w.word for w in BannedWords.query.all()) == ["Badger", "bad"]


def test_comment_prompt_edit_is_used_and_default_is_not_stored(
    client, sample_admin, sample_user, init_db
):
    from application.models.project import Project
    from application.services.comment_generator import (
        DEFAULT_INSTRUCTIONS,
        build_prompt,
    )

    login_as_admin(client, sample_admin)
    project = Project(name="Snake", user_id=sample_user.id, code_snippet="x = {1}")
    db.session.add(project)
    db.session.commit()

    data = client.get("/api/admin/comment-prompt").json["data"]
    assert data["prompt"] == data["default_prompt"] == DEFAULT_INSTRUCTIONS

    # Braces are plain text, not placeholders
    resp = client.put(
        "/api/admin/comment-prompt", json={"prompt": " Be {brief}.\r\nThanks {0} "}
    )
    assert resp.status_code == 200
    assert resp.json["data"]["prompt"] == "Be {brief}.\nThanks {0}"
    prompt = build_prompt(project)
    assert "x = {1}" in prompt
    assert prompt.endswith("\n\nBe {brief}.\nThanks {0}")

    resp = client.put("/api/admin/comment-prompt", json={"prompt": DEFAULT_INSTRUCTIONS})
    assert resp.status_code == 200
    assert Configuration.get_current().comment_prompt is None
    assert build_prompt(project).endswith(DEFAULT_INSTRUCTIONS.replace("{subject}", "they"))


def test_comment_prompt_edit_keeps_the_pronouns(client, sample_admin, sample_user, init_db):
    from application.models.project import Project
    from application.models.user import User
    from application.services.comment_generator import build_prompt

    login_as_admin(client, sample_admin)
    db.session.get(User, sample_user.id).pronouns = "he/him"
    project = Project(name="Snake", user_id=sample_user.id, code_snippet="'{subject}'")
    db.session.add(project)
    db.session.commit()

    text = "Say {subject} showed {object} {possessive} game. Be {brief}."
    assert client.put("/api/admin/comment-prompt", json={"prompt": text}).status_code == 200

    prompt = build_prompt(project)
    assert "Student Pronouns: he/him/his" in prompt
    assert 'use only "he", "him" and "his"' in prompt
    assert "'{subject}'" in prompt  # the student's code is left alone
    assert prompt.endswith("Say he showed him his game. Be {brief}.")


@pytest.mark.parametrize("body", [None, [], {}, {"prompt": " "}, {"prompt": 5}, {"prompt": "x" * 8001}])
def test_comment_prompt_rejects_bad_input(client, sample_admin, init_db, body):
    login_as_admin(client, sample_admin)
    resp = client.put("/api/admin/comment-prompt", json=body)
    assert resp.status_code == 400
    assert resp.json["error"]
