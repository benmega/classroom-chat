from unittest.mock import MagicMock, patch

from application.utilities.db_helpers import get_canonical_course_slug, resolve_course_id, save_message_to_db
from tests.factories import UserFactory


def test_resolve_course_id_none():
    assert resolve_course_id(None) is None
    assert resolve_course_id("") == ""

def test_get_canonical_course_slug_none():
    assert get_canonical_course_slug(None) is None
    assert get_canonical_course_slug("") == ""

def test_get_canonical_course_slug_map():
    assert get_canonical_course_slug("cs1") == "cs-1"
    assert get_canonical_course_slug("unknown") == "unknown"

@patch('application.utilities.db_helpers.db.session.get')
def test_save_message_to_db_no_user(mock_get):
    mock_get.return_value = None
    result = save_message_to_db(1, "Hello")
    assert result == {"success": False, "error": "User not found"}

def test_save_message_to_db_success(app, init_db, sample_user):
    from application.extensions import db
    from application.models.message import Message

    online = UserFactory(is_online=True)

    result = save_message_to_db(
        user_id=sample_user.id,
        message="Test message",
        target_live=True,
        target_user_ids=[sample_user.id],
    )

    assert result["success"] is True
    stored = db.session.get(Message, result["message_id"])
    assert stored.content == "Test message"
    assert stored.user_id == sample_user.id
    assert stored.target_live is True
    assert {u.id for u in stored.target_users} == {sample_user.id, online.id}

@patch('application.utilities.db_helpers.db.session.get')
@patch('application.utilities.db_helpers.db.session.rollback')
def test_save_message_to_db_exception(mock_rollback, mock_get):
    mock_get.side_effect = Exception("DB error")
    result = save_message_to_db(1, "Test")
    assert result == {"success": False, "error": "Failed to save message"}
    mock_rollback.assert_called_once()


@patch('application.utilities.db_helpers.db.session.get')
@patch('application.services.moderation_service.is_appropriate', return_value=False)
def test_save_message_to_db_rejects_message_failing_moderation(mock_is_appropriate, mock_get):
    mock_get.return_value = MagicMock(role="student")

    result = save_message_to_db(1, "some banned text")

    assert result["success"] is False
    assert "isn't allowed" in result["error"]
    mock_is_appropriate.assert_called_once_with("some banned text")
