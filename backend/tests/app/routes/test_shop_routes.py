import os

import pytest
from application.extensions import db
from application.models.store_item import StoreItem
from application.models.user import User
from application.models.user_item_purchase import UserItemPurchase


def test_shop_routes_unauthenticated(client):
    resp = client.get("/api/shop/items")
    assert resp.status_code == 302 or resp.status_code == 401 or resp.status_code == 403


def test_shop_flow_success(client, init_db):
    items = StoreItem.query.all()
    assert len(items) > 0

    test_user = User(username="shopper_1", packets=100.0, is_approved=True)
    test_user.set_password("pass123")
    db.session.add(test_user)
    db.session.commit()

    with client.session_transaction() as sess:
        sess["user"] = test_user.id
        sess["_user_id"] = str(test_user.id)

    resp = client.get("/api/shop/items")
    assert resp.status_code == 200
    items_data = resp.json
    assert len(items_data) > 0

    font_item = None
    for it in items_data:
        if it["name"] == "Chat Font Color":
            font_item = it
            break
    assert font_item is not None
    assert font_item["is_purchased"] is False

    resp = client.post("/api/shop/purchase/999")
    assert resp.status_code == 404

    resp = client.post(f"/api/shop/purchase/{font_item['id']}")
    assert resp.status_code == 200
    assert resp.json["message"] == "Purchase successful!"
    assert resp.json["new_balance"] < 100.0

    db.session.refresh(test_user)
    assert test_user.has_chat_font is True

    resp = client.post(f"/api/shop/purchase/{font_item['id']}")
    assert resp.status_code == 400

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "chat_font_color", "value": "#ff0000"}
    )
    assert resp.status_code == 200
    db.session.refresh(test_user)
    assert test_user.chat_font_color == "#ff0000"

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "chat_font_color", "value": "red"}
    )
    assert resp.status_code == 400

    resp = client.put(
        "/api/shop/configure",
        json={"perk_name": "profile_wallpaper", "value": "bg.jpg"},
    )
    assert resp.status_code == 403

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "unknown", "value": "value"}
    )
    assert resp.status_code == 400


def test_purchase_not_enough_packets(client, init_db):
    test_user = User(username="poor_shopper", packets=0.0, is_approved=True)
    test_user.set_password("pass123")
    db.session.add(test_user)
    db.session.commit()

    with client.session_transaction() as sess:
        sess["user"] = test_user.id
        sess["_user_id"] = str(test_user.id)

    item = StoreItem.query.first()
    assert item is not None

    resp = client.post(f"/api/shop/purchase/{item.id}")
    assert resp.status_code == 400
    assert "Not enough packets" in resp.json["message"]


def test_purchase_all_store_items(client, init_db):
    user = User(username="rich_shopper", packets=10000.0, is_approved=True)
    user.set_password("pass123")
    db.session.add(user)

    items_to_create = [
        ("Animated Profile Border", 10.0),
        ("Auto Bitshift", 10.0),
        ("Custom Profile Wallpaper", 10.0),
        ("Auto Challenge Claimer", 10.0),
        ("Permanent Double Duck", 10.0),
    ]
    for name, price in items_to_create:
        if not StoreItem.query.filter_by(name=name).first():
            db.session.add(StoreItem(name=name, description="Test item", base_price=price))
    db.session.commit()

    with client.session_transaction() as sess:
        sess["user"] = user.id
        sess["_user_id"] = str(user.id)

    item_flag_map = {
        "Animated Profile Border": "has_animated_border",
        "Auto Bitshift": "has_auto_bitshift",
        "Custom Profile Wallpaper": "has_custom_wallpaper",
        "Auto Challenge Claimer": "has_auto_claimer",
        "Permanent Double Duck": "has_double_duck",
    }

    for item_name, attr in item_flag_map.items():
        item = StoreItem.query.filter_by(name=item_name).first()
        assert item is not None
        resp = client.post(f"/api/shop/purchase/{item.id}")
        assert resp.status_code == 200
        db.session.refresh(user)
        assert getattr(user, attr) is True


def test_configure_perk_wallpaper_and_animated_border(client, init_db, app):
    user = User(username="perk_configurator", packets=100.0, is_approved=True)
    user.set_password("pass1234")
    db.session.add(user)
    db.session.commit()

    with client.session_transaction() as sess:
        sess["user"] = user.id
        sess["_user_id"] = str(user.id)

    resp_font = client.put(
        "/api/shop/configure", json={"perk_name": "chat_font_color", "value": "#ff0000"}
    )
    assert resp_font.status_code == 403

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "profile_wallpaper", "value": "my_bg.jpg"}
    )
    assert resp.status_code == 403

    user.has_custom_wallpaper = True
    db.session.commit()

    for bad in ("https://attacker.example/pixel.png", "../secret.jpg", "missing.jpg", 5, None, ""):
        resp = client.put(
            "/api/shop/configure", json={"perk_name": "profile_wallpaper", "value": bad}
        )
        assert resp.status_code == 400
    db.session.refresh(user)
    assert user.profile_wallpaper != "https://attacker.example/pixel.png"

    wallpapers = os.path.join(app.config["UPLOAD_FOLDER"], "profile_wallpapers")
    os.makedirs(wallpapers, exist_ok=True)
    with open(os.path.join(wallpapers, "my_bg.jpg"), "wb") as f:
        f.write(b"x")

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "profile_wallpaper", "value": "my_bg.jpg"}
    )
    assert resp.status_code == 200
    db.session.refresh(user)
    assert user.profile_wallpaper == "my_bg.jpg"

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "animated_border_speed", "value": "fast"}
    )
    assert resp.status_code == 403

    user.has_animated_border = True
    db.session.commit()

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "animated_border_speed", "value": "hyper"}
    )
    assert resp.status_code == 400

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "animated_border_speed", "value": "fast"}
    )
    assert resp.status_code == 200
    db.session.refresh(user)
    assert user.animated_border_speed == "fast"

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "animated_border_color", "value": "red"}
    )
    assert resp.status_code == 400

    resp = client.put(
        "/api/shop/configure", json={"perk_name": "animated_border_color", "value": "#fac815"}
    )
    assert resp.status_code == 200
    db.session.refresh(user)
    assert user.animated_border_color == "#fac815"



def _shopper(client, username, packets):
    user = User(username=username, packets=packets, is_approved=True)
    user.set_password("pass123")
    db.session.add(user)
    db.session.commit()
    with client.session_transaction() as sess:
        sess["user"] = user.id
        sess["_user_id"] = str(user.id)
    return user


def _items(*names_prices):
    out = []
    for name, price in names_prices:
        item = StoreItem.query.filter_by(name=name).first()
        if item is None:
            item = StoreItem(name=name, description="t", base_price=price)
            db.session.add(item)
        else:
            item.base_price = price
        out.append(item)
    db.session.commit()
    return out


def test_purchase_deducts_from_the_database_balance_not_a_stale_orm_view(client, init_db):
    from sqlalchemy import text

    user = _shopper(client, "stale_shopper", 100.0)
    (item,) = _items(("Auto Bitshift", 10.0))
    uid = user.id

    # Another request spent 50 packets; this session's loaded user still says 100.
    db.session.execute(text("UPDATE users SET packets = 50 WHERE id = :i"), {"i": uid})
    assert user.packets == 100.0

    resp = client.post(f"/api/shop/purchase/{item.id}")

    assert resp.status_code == 200
    assert resp.json["new_balance"] == 40.0
    db.session.expire_all()
    assert db.session.get(User, uid).packets == 40.0


def test_two_purchases_of_different_items_deduct_both(client, init_db):
    user = _shopper(client, "double_buyer", 100.0)
    first, second = _items(("Auto Bitshift", 30.0), ("Auto Challenge Claimer", 25.0))
    uid = user.id

    assert client.post(f"/api/shop/purchase/{first.id}").status_code == 200
    assert client.post(f"/api/shop/purchase/{second.id}").status_code == 200

    db.session.expire_all()
    assert db.session.get(User, uid).packets == 45.0


def test_purchase_refused_when_the_atomic_check_fails_even_if_orm_view_is_stale(client, init_db):
    from sqlalchemy import text

    user = _shopper(client, "stale_poor", 100.0)
    (item,) = _items(("Auto Bitshift", 10.0))
    uid = user.id

    db.session.execute(text("UPDATE users SET packets = 5 WHERE id = :i"), {"i": uid})
    assert user.packets == 100.0

    resp = client.post(f"/api/shop/purchase/{item.id}")

    assert resp.status_code == 400
    assert "Not enough packets" in resp.json["message"]
    db.session.expire_all()
    refreshed = db.session.get(User, uid)
    assert refreshed.packets == 5.0
    assert refreshed.has_auto_bitshift is False


def test_same_item_race_returns_already_own_and_refunds(client, init_db):
    from unittest.mock import MagicMock, patch

    user = _shopper(client, "racer", 100.0)
    (item,) = _items(("Auto Bitshift", 10.0))
    uid = user.id
    db.session.add(UserItemPurchase(user_id=uid, item_id=item.id, times_purchased=1))
    db.session.commit()

    # The ownership pre-check sees nothing, as if a rival request committed after it.
    fake = MagicMock(side_effect=UserItemPurchase)
    fake.query.filter_by.return_value.first.return_value = None
    with patch("application.routes.shop_routes.UserItemPurchase", fake):
        resp = client.post(f"/api/shop/purchase/{item.id}")

    assert resp.status_code == 400
    assert resp.json["message"] == "You already own this item!"
    db.session.expire_all()
    assert db.session.get(User, uid).packets == 100.0


def _admin_put(client, admin, user_id, payload):
    with client.session_transaction() as sess:
        sess["user"] = admin.id
        sess["_user_id"] = str(admin.id)
    resp = client.put(f"/api/admin/user/{user_id}", json=payload)
    assert resp.status_code == 200
    return resp.json["data"]["user"]


def _owned(client, user_id, item_id):
    with client.session_transaction() as sess:
        sess["user"] = user_id
        sess["_user_id"] = str(user_id)
    items = client.get("/api/shop/items").json
    return next(i["is_purchased"] for i in items if i["id"] == item_id)


@pytest.mark.parametrize("refund, balance", [(False, 90.0), (True, 100.0)])
def test_revoked_perk_returns_to_the_shop(
    client, init_db, sample_admin, refund, balance
):
    user = _shopper(client, "revoked_buyer", 100.0)
    (item,) = _items(("Auto Challenge Claimer", 10.0))
    uid = user.id
    assert client.post(f"/api/shop/purchase/{item.id}").status_code == 200

    revoke = {"has_auto_claimer": False, "refund_packets": refund}
    data = _admin_put(client, sample_admin, uid, revoke)

    assert data["has_auto_claimer"] is False
    assert data["packets"] == balance
    assert data["perk_refunds"] == {}

    # Asking again has nothing left to refund
    assert _admin_put(client, sample_admin, uid, revoke)["packets"] == balance

    assert _owned(client, uid, item.id) is False
    assert client.post(f"/api/shop/purchase/{item.id}").status_code == 200
    assert _owned(client, uid, item.id) is True


def test_admin_granted_perk_is_owned_and_not_refundable(client, init_db, sample_admin):
    user = _shopper(client, "gifted", 100.0)
    (item,) = _items(("Auto Challenge Claimer", 10.0))
    uid = user.id

    data = _admin_put(client, sample_admin, uid, {"has_auto_claimer": True})
    assert data["perk_refunds"] == {}

    assert _owned(client, uid, item.id) is True
    assert client.post(f"/api/shop/purchase/{item.id}").status_code == 400

    data = _admin_put(
        client, sample_admin, uid, {"has_auto_claimer": False, "refund_packets": True}
    )
    assert data["packets"] == 100.0


def test_purchase_left_behind_by_an_old_revoke_does_not_block_the_shop(
    client, init_db, sample_admin
):
    user = _shopper(client, "stuck_buyer", 100.0)
    (item,) = _items(("Auto Challenge Claimer", 10.0))
    uid = user.id
    db.session.add(UserItemPurchase(user_id=uid, item_id=item.id, times_purchased=1))
    db.session.commit()

    data = _admin_put(client, sample_admin, uid, {"nickname": "Stuck"})
    assert data["perk_refunds"] == {"has_auto_claimer": 10.0}

    assert _owned(client, uid, item.id) is False
    assert client.post(f"/api/shop/purchase/{item.id}").status_code == 200
    db.session.expire_all()
    assert db.session.get(User, uid).has_auto_claimer is True
    assert db.session.get(User, uid).packets == 90.0


def test_renamed_perk_item_still_applies_its_perk(client, init_db):
    user = _shopper(client, "rename_buyer", 100.0)
    item = StoreItem.query.filter_by(perk_key="chat_font").one()
    item.name = "Chat Font"
    db.session.commit()

    resp = client.post(f"/api/shop/purchase/{item.id}")

    assert resp.status_code == 200
    db.session.refresh(user)
    assert user.has_chat_font is True

    resp = client.post(f"/api/shop/purchase/{item.id}")
    assert resp.status_code == 400


def test_item_without_a_perk_key_is_not_sold(client, init_db):
    user = _shopper(client, "keyless_buyer", 100.0)
    item = StoreItem(name="Keyless", description="t", base_price=1.0)
    db.session.add(item)
    db.session.commit()
    uid = user.id

    resp = client.post(f"/api/shop/purchase/{item.id}")

    assert resp.status_code == 400
    assert UserItemPurchase.query.filter_by(user_id=uid).count() == 0
    db.session.expire_all()
    assert db.session.get(User, uid).packets == 100.0


def test_seed_keys_a_renamed_item_without_duplicating_it(init_db):
    from application import seed_global_data

    item = StoreItem.query.filter_by(perk_key="auto_bitshift").one()
    item.name = "Auto Bit Shift"
    db.session.commit()

    seed_global_data()

    assert StoreItem.query.filter_by(perk_key="auto_bitshift").count() == 1
    assert StoreItem.query.filter_by(name="Auto Bitshift").count() == 0


def test_seed_gives_a_perk_key_to_an_item_without_one(init_db):
    from application import seed_global_data

    item = StoreItem.query.filter_by(name="Auto Bitshift").one()
    item.perk_key = None
    db.session.commit()

    seed_global_data()

    assert db.session.get(StoreItem, item.id).perk_key == "auto_bitshift"


@pytest.mark.parametrize(
    "method, path, body",
    [
        ("get", "/api/shop/items", None),
        ("post", "/api/shop/purchase/1", None),
        ("put", "/api/shop/configure", {"perk_name": "chat_font_color", "value": "#fff"}),
    ],
)
def test_a_session_of_a_removed_user_is_a_401(client, init_db, method, path, body):
    with client.session_transaction() as sess:
        sess["user"] = 987654

    resp = client.open(path, method=method, json=body)

    assert resp.status_code == 401
    assert resp.get_json() == {"message": "User not found"}


@pytest.mark.parametrize("body", [[1], "text", 5, None])
def test_configure_perk_rejects_a_body_that_is_not_an_object(client, init_db, body):
    user = User(username="odd_body", packets=1.0, is_approved=True)
    user.set_password("pass1234")
    db.session.add(user)
    db.session.commit()
    with client.session_transaction() as sess:
        sess["user"] = user.id

    assert client.put("/api/shop/configure", json=body).status_code == 400


@pytest.mark.parametrize("value", [5, ["#fff"], {"a": 1}, "#zzzzzz", "#12", "#12345678", "#fffffff"])
@pytest.mark.parametrize("perk", ["chat_font_color", "animated_border_color"])
def test_configure_perk_colour_must_be_a_hex_string(client, init_db, perk, value):
    user = User(username="colour_checker", packets=1.0, is_approved=True, has_chat_font=True, has_animated_border=True)
    user.set_password("pass1234")
    db.session.add(user)
    db.session.commit()
    with client.session_transaction() as sess:
        sess["user"] = user.id

    resp = client.put("/api/shop/configure", json={"perk_name": perk, "value": value})

    assert resp.status_code == 400
