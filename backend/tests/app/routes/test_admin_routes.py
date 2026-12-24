"""
File: test_admin_routes.py
Type: py
Summary: Unit tests for admin routes Flask routes.
"""

import json
from unittest.mock import patch

import pytest
from application.extensions import db
from application.models.banned_words import BannedWords
from application.models.configuration import Configuration
from application.models.duck_trade import DuckTradeLog
from application.models.duck_transaction import DuckTransaction
from application.models.user import User
from flask import url_for
from sqlalchemy import update
from sqlalchemy.orm import Session


def login_as_admin(client, admin_user):
    """Helper to simulate an admin login via session."""
    with client.session_transaction() as sess:
        # Flask-Login requires the user ID to be a string
        sess["_user_id"] = str(admin_user.id)
        sess["_fresh"] = True

        # Custom admin_only decorator expects 'user' key.
        # We store it as-is (likely int) to ensure User.query.get() works.
        sess["user"] = admin_user.id


def test_get_users_requires_auth(client, sample_user):
    """Test that the users endpoint requires authentication."""
    client.delete_cookie("session")

    response = client.get("/api/admin/users", headers={"Accept": "application/json"})
    assert response.status_code == 401


def test_get_users_with_auth(client, sample_admin, sample_users):
    """Test that the users endpoint returns users when authenticated."""
    login_as_admin(client, sample_admin)

    response = client.get("/api/admin/users")
    assert response.status_code == 200

    data = json.loads(response.data)
    user_list = data.get("users", data)
    assert len(user_list) >= 2  # At least the sample users we created

    usernames = [user["username"] for user in user_list]
    for user in sample_users:
        assert user.username in usernames


def test_dashboard(client, sample_admin, sample_configuration):
    """Test accessing the admin dashboard."""
    login_as_admin(client, sample_admin)

    response = client.get("/api/admin/dashboard")
    assert response.status_code == 200


def test_toggle_message_sending(client, test_app, sample_configuration, sample_admin):
    """Test toggling message sending functionality."""
    login_as_admin(client, sample_admin)

    with test_app.app_context():
        initial_state = sample_configuration.message_sending_enabled

        response = client.post("/api/admin/toggle-message-sending")
        data = json.loads(response.data)

        assert response.status_code == 200
        assert data["success"] is True

        updated_config = Configuration.query.first()
        assert updated_config.message_sending_enabled != initial_state


def test_add_banned_word(client, sample_admin, test_app):
    """Test adding a banned word."""
    login_as_admin(client, sample_admin)

    with test_app.app_context():
        response = client.post(
            "/api/admin/add-banned-word",
            data={"word": "testbadword", "reason": "testing purposes"},
        )
        data = json.loads(response.data)

        assert response.status_code == 200
        assert data["success"] is True

        banned_word = BannedWords.query.filter_by(word="testbadword").first()
        assert banned_word is not None
        assert banned_word.reason == "testing purposes"

        response = client.post(
            "/api/admin/add-banned-word", data={"word": "testbadword"}
        )
        assert response.status_code == 400

        db.session.delete(banned_word)
        db.session.commit()


def test_adjust_ducks(client, sample_admin, sample_user, test_app):
    """Test adjusting a user's duck balance."""
    login_as_admin(client, sample_admin)

    with test_app.app_context():
        initial_ducks = sample_user.duck_balance

        response = client.post(
            "/api/admin/adjust_ducks",
            data={"username": sample_user.username, "amount": 50},
        )
        data = json.loads(response.data)

        assert response.status_code == 200
        assert data["success"] is True

        updated_user = db.session.get(User, sample_user.id)
        assert updated_user.duck_balance == initial_ducks + 50


def test_trade_action_approve(
    client, sample_admin, sample_user, sample_duck_trade, init_db
):
    login_as_admin(client, sample_admin)
    user_id = sample_user.id
    trade_id = sample_duck_trade.id
    sample_user.duck_balance = 100
    db.session.commit()
    cost = sample_duck_trade.digital_ducks

    response = client.post(
        "/api/admin/trade_action",
        data={"trade_id": str(trade_id), "action": "approve"},
        content_type="application/x-www-form-urlencoded",
    )

    data = json.loads(response.data)
    assert response.status_code == 200
    assert data["status"] == "success"
    assert db.session.get(DuckTradeLog, trade_id).status == "approved"
    assert db.session.get(User, user_id).duck_balance == 100 - cost
    tx = DuckTransaction.query.filter_by(user_id=user_id).one()
    assert tx.amount == -cost
    assert tx.reason.startswith("Trade Approval")


def test_trade_action_reject(
    client, sample_admin, sample_user, sample_duck_trade, init_db
):
    """Test rejecting a duck trade."""
    login_as_admin(client, sample_admin)
    user_id = sample_user.id
    trade_id = sample_duck_trade.id
    balance = sample_user.duck_balance

    response = client.post(
        "/api/admin/trade_action",
        data={"trade_id": trade_id, "action": "reject"},
    )

    data = json.loads(response.data)
    assert response.status_code == 200
    assert data["status"] == "success"
    assert db.session.get(DuckTradeLog, trade_id).status == "rejected"
    assert db.session.get(User, user_id).duck_balance == balance
    assert DuckTransaction.query.filter_by(user_id=user_id).count() == 0


def test_trade_action_double_approve_deducts_once(
    client, sample_admin, sample_user, sample_duck_trade, test_app, init_db
):
    login_as_admin(client, sample_admin)
    trade_id = sample_duck_trade.id
    user_id = sample_user.id
    sample_user.duck_balance = 100
    db.session.commit()

    first = client.post(
        "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": "approve"}
    )
    assert first.status_code == 200
    balance_after_first = db.session.get(User, user_id).duck_balance

    second = client.post(
        "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": "approve"}
    )
    assert second.status_code == 400
    assert db.session.get(User, user_id).duck_balance == balance_after_first
    assert db.session.get(DuckTradeLog, trade_id).status == "approved"


def test_trade_action_rejects_non_pending_trade(
    client, sample_admin, sample_duck_trade, init_db
):
    login_as_admin(client, sample_admin)
    trade_id = sample_duck_trade.id

    assert (
        client.post(
            "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": "reject"}
        ).status_code
        == 200
    )
    for action in ("approve", "reject"):
        resp = client.post(
            "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": action}
        )
        assert resp.status_code == 400
    assert db.session.get(DuckTradeLog, trade_id).status == "rejected"


def test_trade_action_insufficient_ducks(
    client, sample_admin, sample_user, sample_duck_trade, init_db
):
    """A trade the student can no longer afford is refused with a reason and stays pending."""
    login_as_admin(client, sample_admin)
    trade_id = sample_duck_trade.id
    user_id = sample_user.id
    sample_duck_trade.digital_ducks = 50
    sample_user.duck_balance = 10
    db.session.commit()

    response = client.post(
        "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": "approve"}
    )

    assert response.status_code == 400
    data = response.get_json()
    assert data["status"] == "error"
    assert data["message"] == "Insufficient ducks"
    assert db.session.get(User, user_id).duck_balance == 10
    assert db.session.get(DuckTradeLog, trade_id).status == "pending"

    # Still pending, so it can be approved once the balance covers it.
    sample_user.duck_balance = 60
    db.session.commit()
    response = client.post(
        "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": "approve"}
    )
    assert response.status_code == 200
    assert db.session.get(User, user_id).duck_balance == 10
    assert db.session.get(DuckTradeLog, trade_id).status == "approved"


def test_trade_action_approve_with_insufficient_balance_changes_nothing(
    client, sample_admin, sample_user, sample_duck_trade, init_db
):
    login_as_admin(client, sample_admin)
    user_id = sample_user.id
    trade_id = sample_duck_trade.id
    sample_user.duck_balance = 0
    db.session.commit()

    response = client.post(
        "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": "approve"}
    )

    assert response.status_code == 400
    assert response.get_json()["message"] == "Insufficient ducks"
    assert db.session.get(User, user_id).duck_balance == 0
    assert db.session.get(DuckTradeLog, trade_id).status == "pending"
    assert DuckTransaction.query.filter_by(user_id=user_id).count() == 0


def _commit_from_another_session(statement):
    """Run one UPDATE in its own session, as a concurrent request would."""
    with Session(db.engine) as other:
        other.execute(statement)
        other.commit()


def test_trade_action_approve_loses_the_race_to_a_concurrent_approval(
    client, sample_admin, sample_user, sample_duck_trade, init_db
):
    """A second admin whose page still shows the trade as pending must not
    deduct the ducks again after the first admin's approval was committed."""
    login_as_admin(client, sample_admin)
    user_id = sample_user.id
    trade_id = sample_duck_trade.id
    cost = sample_duck_trade.digital_ducks
    # This session's copy of the trade still says "pending" (not yet reloaded).
    assert db.session.get(DuckTradeLog, trade_id).status == "pending"

    _commit_from_another_session(
        update(DuckTradeLog).where(DuckTradeLog.id == trade_id).values(status="approved")
    )
    _commit_from_another_session(
        update(User).where(User.id == user_id).values(duck_balance=100 - cost)
    )

    response = client.post(
        "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": "approve"}
    )

    assert response.status_code == 400
    assert db.session.get(DuckTradeLog, trade_id).status == "approved"
    assert db.session.get(User, user_id).duck_balance == 100 - cost
    assert DuckTransaction.query.filter_by(user_id=user_id).count() == 0


def test_trade_action_approve_cannot_overdraw_a_balance_spent_in_the_meantime(
    client, sample_admin, sample_user, sample_duck_trade, init_db
):
    login_as_admin(client, sample_admin)
    user_id = sample_user.id
    trade_id = sample_duck_trade.id
    assert db.session.get(User, user_id).duck_balance == 100  # stale copy: enough

    # The student spent everything elsewhere after the page loaded.
    _commit_from_another_session(
        update(User).where(User.id == user_id).values(duck_balance=0)
    )

    response = client.post(
        "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": "approve"}
    )

    assert response.status_code == 400
    assert response.get_json()["message"] == "Insufficient ducks"
    assert db.session.get(User, user_id).duck_balance == 0
    # The failed attempt must not leave the trade claimed.
    assert db.session.get(DuckTradeLog, trade_id).status == "pending"
    assert DuckTransaction.query.filter_by(user_id=user_id).count() == 0


def test_trade_action_reject_cannot_overwrite_a_concurrent_approval(
    client, sample_admin, sample_user, sample_duck_trade, init_db
):
    login_as_admin(client, sample_admin)
    trade_id = sample_duck_trade.id
    assert db.session.get(DuckTradeLog, trade_id).status == "pending"  # stale copy

    _commit_from_another_session(
        update(DuckTradeLog).where(DuckTradeLog.id == trade_id).values(status="approved")
    )

    response = client.post(
        "/api/admin/trade_action", data={"trade_id": str(trade_id), "action": "reject"}
    )

    assert response.status_code == 400
    assert db.session.get(DuckTradeLog, trade_id).status == "approved"


def test_trade_action_rejects_unknown_trade_and_action(
    client, sample_admin, sample_duck_trade, init_db
):
    login_as_admin(client, sample_admin)

    missing = client.post(
        "/api/admin/trade_action", data={"trade_id": "99999", "action": "approve"}
    )
    assert missing.status_code == 404
    assert missing.get_json() == {"status": "error", "message": "Trade not found"}

    bad_action = client.post(
        "/api/admin/trade_action",
        data={"trade_id": str(sample_duck_trade.id), "action": "refund"},
    )
    assert bad_action.status_code == 400
    assert bad_action.get_json() == {"status": "error", "message": "Invalid action"}
    assert db.session.get(DuckTradeLog, sample_duck_trade.id).status == "pending"


def test_reset_password(client, sample_admin, sample_user, test_app, init_db):
    """Test resetting a user's password."""
    login_as_admin(client, sample_admin)

    with test_app.app_context():
        with patch.object(User, "set_password") as mock_set_password:
            response = client.post(
                "/api/admin/reset_password",
                json={"username": sample_user.username, "new_password": "newpassword"},
            )
            data = json.loads(response.data)

            assert response.status_code == 200
            assert data["success"] is True
            mock_set_password.assert_called_once_with("newpassword")

        response = client.post(
            "/api/admin/reset_password",
            json={"username": "nonexistent_user", "new_password": "newpassword"},
        )
        assert response.status_code == 404


def test_admin_transactions(client, test_app, sample_admin, sample_user):
    """Test retrieving, filtering, and searching admin transactions."""
    login_as_admin(client, sample_admin)

    with test_app.app_context():
        from application.models.duck_transaction import DuckTransaction

        # Clear existing transactions if any to start fresh
        DuckTransaction.query.delete()

        tx1 = DuckTransaction(
            user_id=sample_user.id, amount=10.0, reason="Earned daily bonus"
        )
        tx2 = DuckTransaction(
            user_id=sample_user.id, amount=-5.0, reason="Spent on emoji pack"
        )
        db.session.add_all([tx1, tx2])
        db.session.commit()

        response = client.get("/api/admin/transactions")
        assert response.status_code == 200
        data = json.loads(response.data)
        assert data["status"] == "success"
        txs = data["data"]["transactions"]
        assert len(txs) == 2

        response = client.get("/api/admin/transactions?type=earned")
        assert response.status_code == 200
        data = json.loads(response.data)
        txs = data["data"]["transactions"]
        assert len(txs) == 1
        assert all(t["amount"] > 0 for t in txs)

        response = client.get("/api/admin/transactions?type=spent")
        assert response.status_code == 200
        data = json.loads(response.data)
        txs = data["data"]["transactions"]
        assert len(txs) == 1
        assert all(t["amount"] < 0 for t in txs)

        response = client.get("/api/admin/transactions?search=emoji")
        assert response.status_code == 200
        data = json.loads(response.data)
        txs = data["data"]["transactions"]
        assert len(txs) == 1
        assert txs[0]["reason"] == "Spent on emoji pack"


def test_get_users(client, test_app, sample_users, sample_admin, init_db):
    """Test the /users route properly returns user data."""
    login_as_admin(client, sample_admin)

    with test_app.app_context():
        response = client.get(url_for("admin.get_users"))

        assert response.status_code == 200
        users_data = json.loads(response.data)
        # The route wraps the page of users in an object next to the totals
        user_list = users_data["users"]
        assert isinstance(user_list, list)
        assert len(user_list) >= len(sample_users)

        user_data = next(
            u for u in user_list if u["username"] == sample_users[0].username
        )
        assert user_data["username"] == sample_users[0].username
        assert "levels_today" in user_data


def test_update_user_username_proper_case_handling(client, test_app, sample_user, sample_admin):
    """Test that usernames are properly converted to lowercase per the User model."""
    login_as_admin(client, sample_admin)

    with test_app.app_context():
        mixed_case_username = "MixedCaseUsername"

        response = client.put(
            url_for("admin.update_user_details", user_id=sample_user.id),
            json={"username": mixed_case_username},
        )

        assert response.status_code == 200

        updated_user = db.session.get(User, sample_user.id)
        assert updated_user.username == mixed_case_username.lower()


def test_toggle_messages_text_matches_state(client, sample_configuration, sample_admin):
    login_as_admin(client, sample_admin)
    sample_configuration.message_sending_enabled = False
    db.session.commit()

    data = json.loads(client.post("/api/admin/toggle-message-sending").data)
    assert data["status"] is True
    assert "enabled" in data["message"] and "disabled" not in data["message"]

    data = json.loads(client.post("/api/admin/toggle-message-sending").data)
    assert data["status"] is False
    assert "disabled" in data["message"]


def test_toggle_message_sending_without_config_row(client, init_db, sample_admin):
    login_as_admin(client, sample_admin)
    # A missing row counts as enabled, so the first toggle disables sending.
    data = json.loads(client.post("/api/admin/toggle-message-sending").data)
    assert data["status"] is False
    assert Configuration.query.first().message_sending_enabled is False


def test_update_duck_multiplier_rejects_student_and_anonymous(
    client, sample_configuration, sample_user
):
    response = client.post("/api/admin/update_duck_multiplier", json={"multiplier": 1000})
    assert response.status_code in (401, 403)

    with client.session_transaction() as sess:
        sess["_user_id"] = str(sample_user.id)
        sess["user"] = sample_user.id
    response = client.post("/api/admin/update_duck_multiplier", json={"multiplier": 1000})
    assert response.status_code in (401, 403)
    assert Configuration.query.first().duck_multiplier == 1


def test_update_duck_multiplier_admin_ok(client, sample_configuration, sample_admin):
    login_as_admin(client, sample_admin)
    response = client.post("/api/admin/update_duck_multiplier", json={"multiplier": 2})
    assert response.status_code == 200
    assert Configuration.query.first().duck_multiplier == 2


def test_admin_transactions_route(client, test_app, sample_user, sample_admin):
    """Test that the /transactions route works, filters correctly, and requires admin."""
    from application.models.duck_transaction import DuckTransaction

    response = client.get("/api/admin/transactions")
    assert response.status_code == 401

    login_as_admin(client, sample_admin)

    with test_app.app_context():
        tx1 = DuckTransaction(user_id=sample_user.id, amount=10.0, reason="Test Earned")
        tx2 = DuckTransaction(user_id=sample_user.id, amount=-5.0, reason="Test Spent")
        db.session.add_all([tx1, tx2])
        db.session.commit()

        resp = client.get("/api/admin/transactions")
        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert len(data["transactions"]) >= 2

        resp_earned = client.get("/api/admin/transactions?type=earned")
        assert resp_earned.status_code == 200
        data_earned = resp_earned.get_json()["data"]
        assert all(t["amount"] > 0 for t in data_earned["transactions"])

        resp_spent = client.get("/api/admin/transactions?type=spent")
        assert resp_spent.status_code == 200
        data_spent = resp_spent.get_json()["data"]
        assert all(t["amount"] < 0 for t in data_spent["transactions"])

        # Search filter
        resp_search = client.get("/api/admin/transactions?search=Earned")
        assert resp_search.status_code == 200
        data_search = resp_search.get_json()["data"]
        assert len(data_search["transactions"]) > 0
        assert any("Earned" in t["reason"] for t in data_search["transactions"])


def test_adjust_packets(client, sample_admin, sample_user, test_app):
    """Test adjusting a user's packets."""
    client.delete_cookie("session")
    resp_unauth = client.post(
        "/api/admin/adjust_packets",
        data={"username": sample_user.username, "amount": 10},
    )
    assert resp_unauth.status_code == 401

    # Login as admin
    login_as_admin(client, sample_admin)

    with test_app.app_context():
        initial_packets = sample_user.packets

        resp_positive = client.post(
            "/api/admin/adjust_packets",
            data={"username": sample_user.username, "amount": 10},
        )
        data_pos = json.loads(resp_positive.data)
        assert resp_positive.status_code == 200
        assert data_pos["success"] is True

        updated_user = db.session.get(User, sample_user.id)
        assert updated_user.packets == initial_packets + 10

        resp_negative = client.post(
            "/api/admin/adjust_packets",
            data={"username": sample_user.username, "amount": -5},
        )
        data_neg = json.loads(resp_negative.data)
        assert resp_negative.status_code == 200
        assert data_neg["success"] is True

        updated_user_neg = db.session.get(User, sample_user.id)
        assert updated_user_neg.packets == initial_packets + 5

        resp_missing = client.post("/api/admin/adjust_packets", data={"amount": 10})
        assert resp_missing.status_code == 400

        resp_missing2 = client.post(
            "/api/admin/adjust_packets", data={"username": sample_user.username}
        )
        assert resp_missing2.status_code == 400

        resp_not_found = client.post(
            "/api/admin/adjust_packets",
            data={"username": "nonexistent_user", "amount": 10},
        )
        assert resp_not_found.status_code == 404


def test_project_template_crud_admin(client, sample_admin, test_app):
    """Test CRUD operations on ProjectTemplate resource as an admin."""
    from application.models.project_template import ProjectTemplate

    client.delete_cookie("session")
    resp = client.get("/api/project-templates", headers={"Accept": "application/json"})
    assert resp.status_code == 401

    login_as_admin(client, sample_admin)

    with test_app.app_context():
        resp = client.get("/api/project-templates")
        assert resp.status_code == 200
        data = resp.get_json()
        assert "data" in data
        assert "templates" in data["data"]
        templates_map = data["data"]["templates"]
        assert len(templates_map) >= 5

        payload = {
            "name": "New Custom Test Template",
            "description": "Test description for new custom template.",
            "icon_url": "/static/images/custom_icon.png",
        }
        resp_create = client.post("/api/project-templates", json=payload)
        assert resp_create.status_code == 200
        new_template = resp_create.get_json()["data"]["template"]
        assert new_template["name"] == "New Custom Test Template"
        assert new_template["icon_url"] == "/static/images/custom_icon.png"
        new_id = new_template["id"]

        update_payload = {
            "description": "Updated custom description.",
            "icon_url": "/static/images/updated_icon.png",
        }
        resp_update = client.put(
            f"/api/project-templates/{new_id}", json=update_payload
        )
        assert resp_update.status_code == 200
        assert (
            resp_update.get_json()["data"]["template"]["description"]
            == "Updated custom description."
        )
        assert (
            resp_update.get_json()["data"]["template"]["icon_url"]
            == "/static/images/updated_icon.png"
        )

        resp_delete = client.delete(f"/api/project-templates/{new_id}")
        assert resp_delete.status_code == 200

        assert db.session.get(ProjectTemplate, new_id).is_active is False
        listed = client.get("/api/project-templates").get_json()["data"]["templates"]
        assert "New Custom Test Template" not in listed


def test_upload_template_image_admin_success(client, sample_admin, test_app):
    """Test image upload for project templates as admin."""
    from io import BytesIO

    from PIL import Image

    login_as_admin(client, sample_admin)

    img = Image.new("RGB", (10, 10), color="blue")
    img_bytes = BytesIO()
    img.save(img_bytes, format="PNG")
    img_bytes.seek(0)

    data = {"file": (BytesIO(img_bytes.getvalue()), "thumbnail.png")}
    resp = client.post(
        "/api/project-templates/upload-image",
        data=data,
        content_type="multipart/form-data",
    )
    assert resp.status_code == 200
    res_data = resp.get_json()["data"]
    assert "new_url" in res_data
    assert "filename" in res_data
    assert res_data["new_url"].startswith("/user/project_images/")


def test_upload_template_image_unauthorized(client, sample_user):
    """Test non-admin cannot upload template image."""
    from io import BytesIO

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    data = {"file": (BytesIO(b"fake image data"), "thumbnail.png")}
    resp = client.post(
        "/api/project-templates/upload-image",
        data=data,
        content_type="multipart/form-data",
    )
    assert resp.status_code == 403


def test_upload_template_image_invalid_file(client, sample_admin):
    """Test invalid files and missing files for template image upload."""
    from io import BytesIO

    login_as_admin(client, sample_admin)

    # Missing file
    resp_empty = client.post(
        "/api/project-templates/upload-image",
        data={},
        content_type="multipart/form-data",
    )
    assert resp_empty.status_code == 400

    # Invalid extension
    data_txt = {"file": (BytesIO(b"hello text"), "test.txt")}
    resp_txt = client.post(
        "/api/project-templates/upload-image",
        data=data_txt,
        content_type="multipart/form-data",
    )
    assert resp_txt.status_code == 400


def test_upload_template_image_is_stored_under_its_real_type(client, sample_admin, test_app, tmp_path, monkeypatch):
    """A template image goes through the same validation as every other project image."""
    from io import BytesIO

    from PIL import Image
    from tests.image_helpers import png_bytes

    monkeypatch.setitem(test_app.config, "UPLOAD_FOLDER", str(tmp_path))
    login_as_admin(client, sample_admin)

    resp = client.post(
        "/api/project-templates/upload-image",
        data={"file": (BytesIO(png_bytes(mode="RGBA")), "thumb.jpg")},
        content_type="multipart/form-data",
    )

    assert resp.status_code == 200
    res_data = resp.get_json()["data"]
    assert res_data["filename"].endswith(".png")
    assert res_data["new_url"] == f"/user/project_images/{res_data['filename']}"
    with Image.open(tmp_path / "projects" / res_data["filename"]) as stored:
        assert (stored.format, stored.mode) == ("PNG", "RGBA")


def test_template_upload_removes_abandoned_template_images(client, sample_admin, test_app, tmp_path, monkeypatch):
    """An image uploaded for a template and never saved does not stay for ever."""
    import os
    import time
    from io import BytesIO

    from application.models.project_template import ProjectTemplate
    from tests.image_helpers import png_bytes

    monkeypatch.setitem(test_app.config, "UPLOAD_FOLDER", str(tmp_path))
    login_as_admin(client, sample_admin)
    projects = tmp_path / "projects"
    projects.mkdir()
    two_days_ago = time.time() - 2 * 24 * 60 * 60

    def stored(name, old=True):
        (projects / name).write_bytes(b"x")
        if old:
            os.utime(projects / name, (two_days_ago, two_days_ago))
        return projects / name

    abandoned = stored(f"tpl-{'a' * 32}.png")
    in_use = stored(f"tpl-{'b' * 32}.png")
    fresh = stored(f"tpl-{'c' * 32}.png", old=False)
    not_a_template_upload = stored(f"{'d' * 32}.png")
    db.session.add(
        ProjectTemplate(name="Uses it", description="d", image_url=f"/user/project_images/{in_use.name}")
    )
    db.session.commit()

    resp = client.post(
        "/api/project-templates/upload-image",
        data={"file": (BytesIO(png_bytes()), "thumb.png")},
        content_type="multipart/form-data",
    )

    assert resp.status_code == 200
    assert resp.get_json()["data"]["filename"].startswith("tpl-")
    assert not abandoned.exists()
    assert in_use.exists()
    assert fresh.exists()
    assert not_a_template_upload.exists()


def test_upload_template_image_rejects_bad_content_and_oversize(client, sample_admin, test_app, tmp_path, monkeypatch):
    from io import BytesIO

    monkeypatch.setitem(test_app.config, "UPLOAD_FOLDER", str(tmp_path))
    login_as_admin(client, sample_admin)

    corrupt = client.post(
        "/api/project-templates/upload-image",
        data={"file": (BytesIO(b"not an image"), "thumb.png")},
        content_type="multipart/form-data",
    )
    assert corrupt.status_code == 400
    assert corrupt.get_json()["error"] == "Invalid or corrupt image file."

    too_large = client.post(
        "/api/project-templates/upload-image",
        data={"file": (BytesIO(b"0" * (10 * 1024 * 1024 + 10)), "thumb.png")},
        content_type="multipart/form-data",
    )
    assert too_large.status_code == 413
    assert "Maximum size is 10MB" in too_large.get_json()["error"]
    assert not (tmp_path / "projects").exists()


def test_project_review_packets(client, sample_admin, sample_user, test_app):
    """Test project review packet rewards and retraction."""
    from application.models.project import Project

    # Login as admin
    login_as_admin(client, sample_admin)

    with test_app.app_context():
        project = Project(
            name="Test Project",
            description="A test project description",
            user_id=sample_user.id,
        )
        db.session.add(project)
        db.session.commit()
        project_id = project.id

        initial_packets = sample_user.packets
        assert project.packets_awarded == 0.0

        resp_approve = client.post(
            f"/api/admin/handle-project-review/{project_id}",
            json={
                "action": "approve",
                "teacher_comment": "Excellent work!",
                "packet_reward": 0.015,
            },
        )
        assert resp_approve.status_code == 200
        data_approve = resp_approve.get_json()
        assert data_approve["status"] == "success"

        db.session.expire_all()
        updated_project = db.session.get(Project, project_id)
        updated_user = db.session.get(User, sample_user.id)
        assert updated_project.teacher_comment == "Excellent work!"
        assert updated_project.packets_awarded == 0.015
        assert updated_user.packets == initial_packets + 0.015

        resp_reapprove = client.post(
            f"/api/admin/handle-project-review/{project_id}",
            json={
                "action": "approve",
                "teacher_comment": "Updated feedback",
                "packet_reward": 0.025,
            },
        )
        assert resp_reapprove.status_code == 200

        db.session.expire_all()
        updated_project2 = db.session.get(Project, project_id)
        updated_user2 = db.session.get(User, sample_user.id)
        assert updated_project2.teacher_comment == "Updated feedback"
        assert updated_project2.packets_awarded == 0.025
        assert updated_user2.packets == initial_packets + 0.025

        resp_blank = client.post(
            f"/api/admin/handle-project-review/{project_id}",
            json={"action": "reject", "teacher_comment": "  "},
        )
        assert resp_blank.status_code == 400
        db.session.expire_all()
        assert db.session.get(Project, project_id).teacher_comment == "Updated feedback"
        assert db.session.get(Project, project_id).status == "approved"

        resp_reject = client.post(
            f"/api/admin/handle-project-review/{project_id}",
            json={"action": "reject", "teacher_comment": " Needs work "},
        )
        assert resp_reject.status_code == 200

        db.session.expire_all()
        updated_project3 = db.session.get(Project, project_id)
        updated_user3 = db.session.get(User, sample_user.id)
        assert updated_project3.teacher_comment == "Needs work"
        assert updated_project3.packets_awarded == 0.0
        assert updated_project3.status == "rejected"
        assert updated_user3.packets == initial_packets


def test_project_approval_email_links_the_profile_on_the_frontend(
    client, sample_admin, sample_user, test_app, monkeypatch
):
    from application.models.project import Project

    monkeypatch.setitem(test_app.config, "FRONTEND_URL", "https://spa.example.test/")
    project = Project(name="Email Project", description="desc", user_id=sample_user.id)
    db.session.add(project)
    db.session.commit()
    login_as_admin(client, sample_admin)

    with patch("application.routes.admin.project_routes.send_admin_email") as send_admin_email:
        response = client.post(
            f"/api/admin/handle-project-review/{project.id}", json={"action": "approve"}
        )

    assert response.status_code == 200
    send_admin_email.assert_called_once()
    subject, body = send_admin_email.call_args.args
    assert subject == "Project Approved: Email Project"
    # The profile is a React page, so the link comes from FRONTEND_URL
    assert f"https://spa.example.test/profile/{sample_user.slug}" in body
    assert "blossom.benmega.com" not in body


def test_project_approval_survives_failing_side_effects(client, sample_admin, sample_user):
    from application.models.project import Project

    project = Project(name="Side Effects", description="desc", user_id=sample_user.id)
    db.session.add(project)
    db.session.commit()
    project_id = project.id
    login_as_admin(client, sample_admin)

    with patch("application.services.achievement_engine.evaluate_user", side_effect=RuntimeError("locked")), \
         patch("application.routes.admin.project_routes.send_admin_email", side_effect=RuntimeError("smtp")):
        response = client.post(f"/api/admin/handle-project-review/{project_id}", json={"action": "approve"})

    assert response.status_code == 200
    db.session.expire_all()
    assert db.session.get(Project, project_id).status == "approved"


def test_project_reapproval_evaluates_achievements_again(client, sample_admin, sample_user):
    from application.models.project import Project

    project = Project(name="Again", description="desc", user_id=sample_user.id, status="approved")
    db.session.add(project)
    db.session.commit()
    login_as_admin(client, sample_admin)

    with patch("application.services.achievement_engine.evaluate_user", return_value=[]) as evaluate:
        client.post(f"/api/admin/handle-project-review/{project.id}", json={"action": "approve"})

    evaluate.assert_called_once()


def test_project_approve_twice_sends_one_email(client, sample_admin, sample_user):
    from application.models.project import Project

    project = Project(name="Twice Project", description="desc", user_id=sample_user.id)
    db.session.add(project)
    db.session.commit()
    login_as_admin(client, sample_admin)

    with patch("application.routes.admin.project_routes.send_admin_email") as send_admin_email:
        first = client.post(
            f"/api/admin/handle-project-review/{project.id}", json={"action": "approve"}
        )
        second = client.post(
            f"/api/admin/handle-project-review/{project.id}", json={"action": "approve"}
        )

    assert first.status_code == 200 and second.status_code == 200
    send_admin_email.assert_called_once()


def test_project_rejection_sends_no_email(client, sample_admin, sample_user, test_app):
    from application.models.project import Project

    project = Project(name="Rejected Project", description="desc", user_id=sample_user.id)
    db.session.add(project)
    db.session.commit()
    login_as_admin(client, sample_admin)

    with patch("application.routes.admin.project_routes.send_admin_email") as send_admin_email:
        response = client.post(
            f"/api/admin/handle-project-review/{project.id}",
            json={"action": "reject", "teacher_comment": "Try again"},
        )

    assert response.status_code == 200
    send_admin_email.assert_not_called()


def test_project_rejection_and_resubmission_lifecycle(client, sample_admin, sample_user, test_app):
    """Test that rejecting a project removes it from the pending queue until the student resubmits."""
    from application.models.project import Project
    from application.models.user import User

    # 1. Student creates project
    with test_app.app_context():
        project = Project(
            name="Lifecycle Project",
            description="Initial submission",
            user_id=sample_user.id,
        )
        db.session.add(project)
        db.session.commit()
        project_id = project.id
        initial_packets = sample_user.packets

    # 2. Admin verifies project is in pending queue
    login_as_admin(client, sample_admin)
    resp = client.get("/api/admin/manage-projects?filter=pending")
    assert resp.status_code == 200
    pending_ids = [p["id"] for p in resp.get_json()["data"]["projects"]]
    assert project_id in pending_ids

    # 3. Admin rejects project with revision note
    resp_reject = client.post(
        f"/api/admin/handle-project-review/{project_id}",
        json={"action": "reject", "teacher_comment": "Please add more details."},
    )
    assert resp_reject.status_code == 200

    db.session.expire_all()
    with test_app.app_context():
        p_rejected = db.session.get(Project, project_id)
        assert p_rejected.status == "rejected"
        assert p_rejected.teacher_comment == "Please add more details."

    # 4. Project must NOT appear in pending review queue
    resp_pending_after_reject = client.get("/api/admin/manage-projects?filter=pending")
    pending_ids_after = [p["id"] for p in resp_pending_after_reject.get_json()["data"]["projects"]]
    assert project_id not in pending_ids_after

    # 5. Project appears in rejected filter
    resp_rejected_filter = client.get("/api/admin/manage-projects?filter=rejected")
    rejected_ids = [p["id"] for p in resp_rejected_filter.get_json()["data"]["projects"]]
    assert project_id in rejected_ids

    # 6. Student edits project (resubmission)
    with client.session_transaction() as sess:
        sess["user"] = sample_user.id

    resp_edit = client.post(
        f"/user/project/edit/{project_id}",
        data={
            "name": "Lifecycle Project (Updated)",
            "description": "Added more details as requested.",
        },
    )
    assert resp_edit.status_code == 200

    db.session.expire_all()
    with test_app.app_context():
        p_resubmitted = db.session.get(Project, project_id)
        assert p_resubmitted.status == "pending"
        assert p_resubmitted.name == "Lifecycle Project (Updated)"

    # 7. Admin sees project back in pending queue
    login_as_admin(client, sample_admin)
    resp_pending_after_resubmit = client.get("/api/admin/manage-projects?filter=pending")
    pending_ids_resubmitted = [p["id"] for p in resp_pending_after_resubmit.get_json()["data"]["projects"]]
    assert project_id in pending_ids_resubmitted

    # 8. Admin approves project
    resp_approve = client.post(
        f"/api/admin/handle-project-review/{project_id}",
        json={
            "action": "approve",
            "teacher_comment": "Excellent improvements!",
            "packet_reward": 0.006,
        },
    )
    assert resp_approve.status_code == 200

    db.session.expire_all()
    with test_app.app_context():
        p_approved = db.session.get(Project, project_id)
        u_updated = db.session.get(User, sample_user.id)
        assert p_approved.status == "approved"
        assert p_approved.packets_awarded == 0.006
        assert u_updated.packets == initial_packets + 0.006

    # 9. No longer in pending queue
    resp_final = client.get("/api/admin/manage-projects?filter=pending")
    final_pending_ids = [p["id"] for p in resp_final.get_json()["data"]["projects"]]
    assert project_id not in final_pending_ids


def test_a_resubmitted_project_is_queued_by_when_it_came_back(client, sample_admin, sample_user):
    from datetime import datetime

    from application.models.project import Project

    long_ago = datetime(2025, 3, 1)
    waiting = Project(name="Waiting", user_id=sample_user.id, created_at=datetime(2025, 6, 1))
    sent_back = Project(
        name="Sent back",
        user_id=sample_user.id,
        status="rejected",
        created_at=long_ago,
        submitted_at=long_ago,
    )
    db.session.add_all([sent_back, waiting])
    db.session.commit()
    assert waiting.submitted_at is not None  # stamped at creation
    waiting.submitted_at = None  # a row from before the column
    db.session.commit()

    with client.session_transaction() as sess:
        sess["user"] = sample_user.id
    resp = client.post(f"/user/project/edit/{sent_back.id}", data={"name": "Sent back"})
    assert resp.status_code == 200

    login_as_admin(client, sample_admin)
    queue = client.get("/api/admin/manage-projects?filter=pending").get_json()["data"]["projects"]

    assert [p["name"] for p in queue] == ["Sent back", "Waiting"]
    assert queue[0]["submitted_at"] > queue[0]["created_at"]
    # A project from before the column has no time of submission to report
    assert queue[1]["submitted_at"] is None


def test_parent_child_endpoints(client, test_app, sample_admin):
    """Test the admin parent-student connection retrieval and listing endpoints."""
    from application.models.user import User

    login_as_admin(client, sample_admin)

    with client.application.app_context():
        parent = User(username="testparent", role="parent", password_hash="test")
        student = User(username="teststudent", role="student", password_hash="test")
        db.session.add(parent)
        db.session.add(student)
        db.session.commit()
        parent_id = parent.id
        student_id = student.id

    link_resp = client.post(f"/api/admin/parents/{parent_id}/link/{student_id}")
    assert link_resp.status_code == 200
    assert link_resp.get_json()["success"] is True

    parents_resp = client.get(f"/api/admin/students/{student_id}/parents")
    assert parents_resp.status_code == 200
    p_data = parents_resp.get_json()
    assert p_data["success"] is True
    assert len(p_data["parents"]) == 1
    assert p_data["parents"][0]["username"] == "testparent"

    conn_resp = client.get("/api/admin/parents/connections")
    assert conn_resp.status_code == 200
    c_data = conn_resp.get_json()
    assert c_data["success"] is True
    found = False
    for conn in c_data["connections"]:
        if conn["parent"]["id"] == parent_id and conn["student"]["id"] == student_id:
            found = True
            break
    assert found is True

    unlink_resp = client.post(f"/api/admin/parents/{parent_id}/unlink/{student_id}")
    assert unlink_resp.status_code == 200
    assert unlink_resp.get_json()["success"] is True

    parents_resp2 = client.get(f"/api/admin/students/{student_id}/parents")
    assert parents_resp2.status_code == 200
    assert len(parents_resp2.get_json()["parents"]) == 0


def test_reject_user(client, test_app, sample_admin):
    """Test that rejecting/deleting a user cascades and deletes all related transactions, messages, and connection attempts."""
    from application.models.connection_attempt import ConnectionAttempt
    from application.models.duck_transaction import DuckTransaction
    from application.models.message import Message
    from application.models.user import User

    login_as_admin(client, sample_admin)

    with client.application.app_context():
        user = User(username="rejectme", password_hash="testpass")
        db.session.add(user)
        db.session.commit()
        user_id = user.id

        tx = DuckTransaction(user_id=user_id, amount=10.0, reason="Test Reject Cascade")
        db.session.add(tx)

        msg = Message(user_id=user_id, content="Test message by rejected user")
        db.session.add(msg)

        attempt = ConnectionAttempt(
            parent_id=user_id, code_attempted="XYZ123", success=False
        )
        db.session.add(attempt)

        db.session.commit()

    response = client.post(f"/api/admin/reject_user/{user_id}")
    assert response.status_code == 200
    assert response.get_json()["status"] == "success"

    with client.application.app_context():
        assert db.session.get(User, user_id) is None
        assert DuckTransaction.query.filter_by(user_id=user_id).first() is None
        assert Message.query.filter_by(user_id=user_id).first() is None
        assert ConnectionAttempt.query.filter_by(parent_id=user_id).first() is None


def test_dashboard_extended(client, sample_admin, test_app, sample_user):
    """Test dashboard with various parameters for coverage."""
    from application.models.duck_transaction import DuckTransaction

    login_as_admin(client, sample_admin)

    with test_app.app_context():
        tx = DuckTransaction(
            user_id=sample_user.id, amount=15.0, reason="Test Earned Dashboard"
        )
        db.session.add(tx)

        # Spent transaction
        tx2 = DuckTransaction(
            user_id=sample_user.id, amount=-5.0, reason="Test Spent Dashboard"
        )
        db.session.add(tx2)
        db.session.commit()

        resp = client.get("/api/admin/dashboard?days=all&tz_offset=120")
        assert resp.status_code == 200

        resp2 = client.get("/api/admin/dashboard?days=invalid")
        assert resp2.status_code == 200


def test_dashboard_weekly_ducks_use_a_naive_utc_window(
    client, sample_admin, sample_user
):
    """The 7-day window is built from naive UTC, matching the naive DB timestamps."""
    from datetime import timedelta

    from application.models.duck_transaction import DuckTransaction
    from application.utilities.helper_functions import utcnow_naive

    login_as_admin(client, sample_admin)
    now = utcnow_naive()
    db.session.add_all(
        [
            DuckTransaction(
                user_id=sample_user.id,
                amount=7.0,
                reason="Recent earned",
                timestamp=now - timedelta(days=1),
            ),
            DuckTransaction(
                user_id=sample_user.id,
                amount=100.0,
                reason="Too old",
                timestamp=now - timedelta(days=8),
            ),
            DuckTransaction(
                user_id=sample_user.id,
                amount=-3.0,
                reason="Recent spent",
                timestamp=now - timedelta(days=1),
            ),
        ]
    )
    db.session.commit()

    resp = client.get("/api/admin/dashboard")

    assert resp.status_code == 200
    assert resp.get_json()["data"]["ducks_earned_this_week"] == 7


def test_admin_logs(client, sample_admin, test_app, tmp_path, monkeypatch):
    """Test the /logs route."""
    login_as_admin(client, sample_admin)

    monkeypatch.setitem(test_app.config, "INSTANCE_FOLDER", str(tmp_path))
    (tmp_path / "app.log").write_text("Line 1\nLine 2\n")

    resp = client.get("/api/admin/logs")
    assert resp.status_code == 200
    assert "Line 1" in resp.get_json()["data"]["logs"]

    monkeypatch.setitem(test_app.config, "INSTANCE_FOLDER", str(tmp_path / "missing"))
    resp2 = client.get("/api/admin/logs")
    assert resp2.status_code == 200
    assert "Log file not found." in resp2.get_json()["data"]["logs"]


def test_export_transactions(client, sample_admin, test_app, sample_user):
    """Test exporting transactions to CSV."""
    from application.models.duck_transaction import DuckTransaction

    login_as_admin(client, sample_admin)

    with test_app.app_context():
        tx = DuckTransaction(user_id=sample_user.id, amount=20.0, reason="Export Test")
        db.session.add(tx)
        db.session.commit()

    resp = client.get("/api/admin/export/transactions")
    assert resp.status_code == 200
    assert resp.headers["Content-Type"].startswith("text/csv")

    data = resp.data.decode("utf-8")
    assert "ID,User,Amount,Reason,Timestamp" in data
    assert "Export Test" in data


def test_export_transactions_pages_through_every_row_newest_first(
    client, sample_admin, test_app, sample_user, monkeypatch, count_queries
):
    """The export loads a page of rows per query, not one cursor held open across the response."""
    import csv
    import io

    from application.models.duck_transaction import DuckTransaction

    login_as_admin(client, sample_admin)
    monkeypatch.setattr("application.routes.admin.dashboard_routes.CSV_EXPORT_PAGE_SIZE", 2)
    with test_app.app_context():
        db.session.add_all(
            DuckTransaction(user_id=sample_user.id, amount=float(n), reason=f"Row {n}") for n in range(1, 6)
        )
        db.session.commit()

    with count_queries() as statements:
        resp = client.get("/api/admin/export/transactions")
        body = resp.data.decode("utf-8")

    rows = list(csv.reader(io.StringIO(body)))
    assert rows[0] == ["ID", "User", "Amount", "Reason", "Timestamp"]
    reasons = [row[3] for row in rows[1:]]
    assert reasons == ["Row 5", "Row 4", "Row 3", "Row 2", "Row 1"]
    assert {row[1] for row in rows[1:]} == {sample_user.username}
    # Marked as UTC, as on the transactions page, or a spreadsheet reads it as local time
    assert all(row[4].endswith("Z") for row in rows[1:])
    ids = [int(row[0]) for row in rows[1:]]
    assert ids == sorted(ids, reverse=True)
    # Pages of 2, 2 and 1 rows: the users come with each page (joinedload), none one by one
    exports = [sql for sql in statements if "duck_transactions" in sql]
    assert len(exports) == 3
    assert all("JOIN users" in sql for sql in exports)


def test_export_transactions_with_a_row_count_that_fills_the_last_page(
    client, sample_admin, test_app, sample_user, monkeypatch
):
    from application.models.duck_transaction import DuckTransaction

    login_as_admin(client, sample_admin)
    monkeypatch.setattr("application.routes.admin.dashboard_routes.CSV_EXPORT_PAGE_SIZE", 2)
    with test_app.app_context():
        db.session.add_all(
            DuckTransaction(user_id=sample_user.id, amount=1.0, reason=f"Row {n}") for n in range(1, 5)
        )
        db.session.commit()

    lines = client.get("/api/admin/export/transactions").data.decode("utf-8").splitlines()

    assert [line.split(",")[3] for line in lines[1:]] == ["Row 4", "Row 3", "Row 2", "Row 1"]


def test_export_transactions_of_an_empty_table_is_only_the_header(client, sample_admin, test_app):
    from application.models.duck_transaction import DuckTransaction

    login_as_admin(client, sample_admin)
    with test_app.app_context():
        DuckTransaction.query.delete()
        db.session.commit()

    resp = client.get("/api/admin/export/transactions")

    assert resp.data.decode("utf-8").strip() == "ID,User,Amount,Reason,Timestamp"


def test_manage_projects(client, sample_admin, sample_user, test_app):
    """Test the /manage-projects endpoint."""
    from application.models.project import Project

    login_as_admin(client, sample_admin)

    with test_app.app_context():
        # Pending project
        p1 = Project(name="Pending P", user_id=sample_user.id)
        # Approved project
        p2 = Project(name="Approved P", user_id=sample_user.id, teacher_comment="Good")
        db.session.add_all([p1, p2])
        db.session.commit()

    resp = client.get("/api/admin/manage-projects?filter=pending")
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["pending_count"] >= 1
    assert data["total_count"] >= 2
    assert any(p["name"] == "Pending P" for p in data["projects"])
    assert all(not p.get("teacher_comment") for p in data["projects"])

    resp2 = client.get("/api/admin/manage-projects?filter=all")
    assert resp2.status_code == 200
    assert len(resp2.get_json()["data"]["projects"]) >= 2


def test_handle_project_review_errors(client, sample_admin, sample_user, test_app):
    """Test error handling in handle-project-review."""
    from application.models.project import Project

    login_as_admin(client, sample_admin)

    with test_app.app_context():
        project = Project(name="Test Error P", user_id=sample_user.id)
        db.session.add(project)
        db.session.commit()
        p_id = project.id

    resp = client.post(
        f"/api/admin/handle-project-review/{p_id}", json={"action": "unknown"}
    )
    assert resp.status_code == 400

    url = f"/api/admin/handle-project-review/{p_id}"
    for fields in (
        {"action": "approve", "packet_reward": "invalid_number"},
        {"action": "approve", "packet_reward": -0.5},
        {"action": "approve", "packet_reward": "nan"},
        {"action": "approve", "packet_reward": "inf"},
        {"action": "approve", "packet_reward": None},
        {"action": "approve", "packet_reward": True},
        {"action": "approve", "teacher_comment": {"a": 1}},
        {"action": "reject", "teacher_comment": 42},
    ):
        resp = client.post(url, json=fields)
        assert resp.status_code == 400, fields
    with test_app.app_context():
        project = db.session.get(Project, p_id)
        assert (project.status, project.packets_awarded) == ("pending", 0.0)

    # No reward named: the default
    assert client.post(url, json={"action": "approve", "teacher_comment": " Good "}).status_code == 200
    with test_app.app_context():
        project = db.session.get(Project, p_id)
        assert (project.packets_awarded, project.teacher_comment) == (0.006, "Good")


def test_handle_project_review_rejects_a_body_that_is_not_a_json_object(
    client, sample_admin, sample_user, test_app
):
    from application.models.project import Project

    login_as_admin(client, sample_admin)

    with test_app.app_context():
        project = Project(name="Odd Body P", user_id=sample_user.id)
        db.session.add(project)
        db.session.commit()
        p_id = project.id

    url = f"/api/admin/handle-project-review/{p_id}"
    for body in ("null", "[]", '["approve"]', '"approve"', "42", "{not json"):
        resp = client.post(url, data=body, content_type="application/json")
        assert resp.status_code == 400, body
        assert resp.get_json()["status"] == "error"
    # A post that is not JSON at all gets the same answer.
    assert client.post(url, data="action=approve").status_code == 400

    with test_app.app_context():
        assert db.session.get(Project, p_id).status == "pending"


def test_assign_project_rejects_a_body_that_is_not_a_json_object(
    client, sample_admin, test_app
):
    from application.models.project import Project

    login_as_admin(client, sample_admin)

    with test_app.app_context():
        before = Project.query.count()

    for body in ("null", "[]", '[{"name": "x"}]', '"x"', "42", "{not json"):
        resp = client.post(
            "/api/admin/assign-project", data=body, content_type="application/json"
        )
        assert resp.status_code == 400, body
        assert resp.get_json()["status"] == "error"
    assert client.post("/api/admin/assign-project", data="name=x").status_code == 400

    with test_app.app_context():
        assert Project.query.count() == before


@pytest.mark.parametrize("user_id", [999999, "abc", 1.5, True, 10**30])
def test_assign_project_needs_an_existing_student(client, sample_admin, user_id):
    from application.models.project import Project

    login_as_admin(client, sample_admin)
    before = Project.query.count()

    for target in (user_id, sample_admin.id):
        resp = client.post("/api/admin/assign-project", json={"user_id": target, "name": "Orphan"})
        assert resp.status_code == 400
        assert resp.get_json()["message"] == "Choose an existing student."
    assert Project.query.count() == before


def test_assign_project(client, sample_admin, sample_user, test_app):
    """Test assigning a project."""
    from application.models.project import Project

    login_as_admin(client, sample_admin)

    resp = client.post("/api/admin/assign-project", json={})
    assert resp.status_code == 400

    # Valid payload
    resp2 = client.post(
        "/api/admin/assign-project",
        json={
            "user_id": sample_user.id,
            "name": "Assigned Project",
            "description": "Desc",
        },
    )
    assert resp2.status_code == 200

    with test_app.app_context():
        p = Project.query.filter_by(name="Assigned Project").first()
        assert p is not None
        assert p.description == "Desc"



def test_review_counts_route(client, sample_admin):
    """Test retrieving review counts as admin."""
    login_as_admin(client, sample_admin)

    resp = client.get("/api/admin/review_counts")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["status"] == "success"
    assert "pending_users" in data["data"]
    assert "pending_trades" in data["data"]
    assert "pending_projects" in data["data"]
    assert "pending_certificates" in data["data"]
    assert "pending_course_requests" in data["data"]
    assert "total_incomplete" in data["data"]


class _FakeOpenAIResponse:
    def __init__(self, status_code=200, payload=None):
        self.status_code = status_code
        self._payload = payload
        self.text = ""

    def json(self):
        return self._payload


def _make_project_for_comment(sample_user, **fields):
    from application.models.project import Project

    project = Project(name="Snake Game", user_id=sample_user.id, **fields)
    db.session.add(project)
    db.session.commit()
    return project.id


def test_generate_project_comment_sends_prompt_and_returns_comment(
    client, sample_admin, sample_user, test_app, monkeypatch
):
    login_as_admin(client, sample_admin)
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    with test_app.app_context():
        project_id = _make_project_for_comment(
            sample_user,
            code_snippet="def move_snake(): pass",
            video_transcript="I made a snake game",
        )
        nickname = sample_user.nickname or sample_user.username

    fake = _FakeOpenAIResponse(
        payload={"choices": [{"message": {"content": "  Nice work.  "}}]}
    )
    with patch(
        "application.services.comment_generator.requests.post", return_value=fake
    ) as post:
        resp = client.post(f"/api/admin/generate-project-comment/{project_id}")

    assert resp.status_code == 200
    assert resp.get_json()["data"]["comment"] == "Nice work."
    assert post.call_args.kwargs["headers"]["Authorization"] == "Bearer test-key"
    prompt = post.call_args.kwargs["json"]["messages"][0]["content"]
    assert f"Student Name: {nickname}" in prompt
    assert "def move_snake(): pass" in prompt
    assert "I made a snake game" in prompt

    with test_app.app_context():
        from application.models.project import Project

        assert db.session.get(Project, project_id).teacher_comment is None


@pytest.mark.parametrize(
    "pronouns, forms, usage",
    [
        ("she/her", "she/her/her", "how she used"),
        ("he/him", "he/him/his", "how he used"),
        ("they/them", "they/them/their", "how they used"),
        (None, "they/them/their", "how they used"),
        ("not a known value", "they/them/their", "how they used"),
    ],
)
def test_comment_prompt_uses_the_students_pronouns(
    sample_user, test_app, pronouns, forms, usage
):
    from application.models.project import Project
    from application.services.comment_generator import build_prompt

    with test_app.app_context():
        user = db.session.get(User, sample_user.id)
        user.pronouns = pronouns
        project_id = _make_project_for_comment(user)
        prompt = build_prompt(db.session.get(Project, project_id))

    assert f"Student Pronouns: {forms}" in prompt
    assert usage in prompt


def test_admin_sets_and_clears_student_pronouns(client, sample_admin, sample_user):
    login_as_admin(client, sample_admin)
    url = f"/api/admin/user/{sample_user.id}"

    assert client.put(url, json={"pronouns": "she/her"}).status_code == 200
    assert client.get(url).get_json()["user"]["pronouns"] == "she/her"

    # An edit that does not mention them keeps them
    client.put(url, json={"bio": "Hi"})
    assert client.get(url).get_json()["user"]["pronouns"] == "she/her"

    for bad in ("she", ["she/her"], {"a": 1}):
        assert client.put(url, json={"pronouns": bad}).status_code == 400
    assert client.get(url).get_json()["user"]["pronouns"] == "she/her"

    assert client.put(url, json={"pronouns": ""}).status_code == 200
    assert client.get(url).get_json()["user"]["pronouns"] is None


def test_pronouns_stay_out_of_what_other_users_are_sent(sample_user, test_app):
    from application.models.project import Project

    with test_app.app_context():
        user = db.session.get(User, sample_user.id)
        user.pronouns = "he/him"
        project = db.session.get(Project, _make_project_for_comment(user))
        assert "he/him" not in str([user.to_dict(), user.to_dict_auth(), project.to_dict()])


def test_admin_save_keeps_the_email_and_the_latest_challenge(client, sample_admin, sample_user):
    """The dashboard sends its whole form back and replaces its user with the answer."""
    from tests.factories import ChallengeLogFactory

    login_as_admin(client, sample_admin)
    url = f"/api/admin/user/{sample_user.id}"
    sample_user.email = "someone@example.com"
    ChallengeLogFactory(user_id=sample_user.id, challenge_slug="no-such-challenge")
    db.session.commit()

    loaded = client.get(url).get_json()["user"]
    assert loaded["email"] == "someone@example.com"

    saved = client.put(url, json={"email": loaded["email"], "bio": "Hi"}).get_json()
    saved = saved["data"]["user"]
    for field in (
        "email",
        "most_recently_completed_challenge_course",
        "most_recently_completed_challenge_name",
    ):
        assert saved[field] == loaded[field]
    assert saved["most_recently_completed_challenge_name"] == "no-such-challenge"

    # Emptying the field is still how an admin removes an address
    assert client.put(url, json={"email": ""}).get_json()["data"]["user"]["email"] is None

    # Nobody else is sent it
    user = db.session.get(User, sample_user.id)
    assert "email" not in user.to_dict()


def test_generate_project_comment_without_api_key(
    client, sample_admin, sample_user, test_app, monkeypatch
):
    login_as_admin(client, sample_admin)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with test_app.app_context():
        project_id = _make_project_for_comment(sample_user)

    with patch("application.services.comment_generator.requests.post") as post:
        resp = client.post(f"/api/admin/generate-project-comment/{project_id}")

    assert resp.status_code == 503
    assert "OPENAI_API_KEY" in resp.get_json()["message"]
    post.assert_not_called()


def test_generate_project_comment_openai_failure(
    client, sample_admin, sample_user, test_app, monkeypatch
):
    login_as_admin(client, sample_admin)
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    with test_app.app_context():
        project_id = _make_project_for_comment(sample_user)

    with patch(
        "application.services.comment_generator.requests.post",
        return_value=_FakeOpenAIResponse(status_code=429),
    ):
        resp = client.post(f"/api/admin/generate-project-comment/{project_id}")

    assert resp.status_code == 502
    assert resp.get_json()["status"] == "error"


def test_generate_project_comment_unknown_project_and_non_admin(
    client, sample_admin, sample_user
):
    login_as_admin(client, sample_admin)
    assert client.post("/api/admin/generate-project-comment/999999").status_code == 404

    with client.session_transaction() as sess:
        sess.clear()
    assert client.post("/api/admin/generate-project-comment/1").status_code in (401, 403)


@pytest.mark.parametrize(
    ("bits", "bytes_", "amount", "reason"),
    [
        ([0, 1, 1, 0, 0, 0, 0, 0], [0] * 8, 6, "Trade Approval: 6 ducks (bits 00000110)"),
        (
            [1, 0, 0, 0, 0, 0, 0, 0],
            [1, 0, 0, 0, 0, 0, 0, 0],
            129,
            "Trade Approval: 129 ducks (bits 00000001, bytes 00000001)",
        ),
    ],
)
def test_trade_approval_logs_a_readable_reason(
    client, sample_admin, sample_user, init_db, bits, bytes_, amount, reason
):
    login_as_admin(client, sample_admin)
    sample_user.duck_balance = 200
    trade = DuckTradeLog(
        user_id=sample_user.id,
        digital_ducks=amount,
        bit_ducks=bits,
        byte_ducks=bytes_,
        status="pending",
    )
    db.session.add(trade)
    db.session.commit()
    user_id = sample_user.id

    response = client.post("/api/admin/trade_action", data={"trade_id": trade.id, "action": "approve"})

    assert response.status_code == 200
    assert DuckTransaction.query.filter_by(user_id=user_id).one().reason == reason
