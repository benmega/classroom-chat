import os
import re

from application.decorators.login_required import require_login
from application.extensions import db
from application.models.store_item import PERK_FLAGS, StoreItem
from application.models.user import User
from application.models.user_item_purchase import UserItemPurchase
from flask import Blueprint, current_app, jsonify, session
from sqlalchemy import or_, update
from sqlalchemy.exc import IntegrityError

shop_bp = Blueprint("shop_routes", __name__)

_HEX_COLOR = re.compile(r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})")


@shop_bp.route("/items", methods=["GET"])
@require_login
def get_store_items():
    user_id = session.get("user")
    current_user = db.session.get(User, user_id)
    if not current_user:
        return jsonify({"message": "User not found"}), 401
    items = StoreItem.query.all()

    # Get user's purchases
    user_purchases = UserItemPurchase.query.filter_by(user_id=user_id).all()
    purchased_item_ids = [p.item_id for p in user_purchases]

    result = []
    for item in items:
        flag = PERK_FLAGS.get(item.perk_key)
        owned = (
            bool(getattr(current_user, flag))
            if flag
            else item.id in purchased_item_ids
        )
        result.append(
            {
                "id": item.id,
                "name": item.name,
                "description": item.description,
                "base_price": item.base_price,
                "is_purchased": owned,
            }
        )

    return jsonify(result)


@shop_bp.route("/purchase/<int:item_id>", methods=["POST"])
@require_login
def purchase_item(item_id):
    user_id = session.get("user")
    current_user = db.session.get(User, user_id)
    if not current_user:
        return jsonify({"message": "User not found"}), 401

    item = db.session.get(StoreItem, item_id)
    if not item:
        return jsonify({"message": "Item not found"}), 404

    # An item without a known perk would charge for nothing
    flag = PERK_FLAGS.get(item.perk_key)
    if not flag:
        return jsonify({"message": "This item cannot be bought."}), 400

    # Check if already owned
    existing_purchase = UserItemPurchase.query.filter_by(
        user_id=user_id, item_id=item.id
    ).first()
    if getattr(current_user, flag):
        return jsonify({"message": "You already own this item!"}), 400

    item_price = float(item.base_price)

    # Deduct with one conditional UPDATE so concurrent purchases cannot read
    # the same balance; it shares a transaction with the purchase row below.
    if not current_user.add_packets(
        -item_price, min_balance=0.0, reason=f"Purchased {item.name}"
    ):
        return jsonify({"message": "Not enough packets!"}), 400

    # Apply the perk immediately, claiming it so that a concurrent purchase of
    # the same item cannot charge twice.
    if not _claim_perk(user_id, flag):
        db.session.rollback()
        return jsonify({"message": "You already own this item!"}), 400

    try:
        # A row can outlive its perk (revoked before revoking removed the row).
        if not existing_purchase:
            db.session.add(
                UserItemPurchase(user_id=user_id, item_id=item.id, times_purchased=1)
            )

        db.session.commit()
    except IntegrityError:
        # A concurrent request bought the same item; the deduction rolls back too.
        db.session.rollback()
        return jsonify({"message": "You already own this item!"}), 400

    return jsonify(
        {
            "message": "Purchase successful!",
            "new_balance": current_user.packets,
            "user": current_user.to_dict_auth(),
        }
    )


def _claim_perk(user_id, flag):
    """Set a perk flag with one conditional UPDATE; False if it was already set."""
    column = getattr(User, flag)
    result = db.session.execute(
        update(User)
        .where(User.id == user_id, or_(column.is_(None), column.is_(False)))
        .values({column: True})
        .execution_options(synchronize_session=False)
    )
    return result.rowcount == 1


@shop_bp.route("/configure", methods=["PUT"])
@require_login
def configure_perk():
    from flask import request

    user_id = session.get("user")
    current_user = db.session.get(User, user_id)
    if not current_user:
        return jsonify({"message": "User not found"}), 401

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"message": "Invalid request."}), 400
    perk_name = data.get("perk_name")
    value = data.get("value")

    if perk_name == "chat_font_color":
        if not current_user.has_chat_font:
            return jsonify({"message": "You do not own this perk."}), 403

        if not isinstance(value, str) or not _HEX_COLOR.fullmatch(value):
            return jsonify({"message": "Invalid color format."}), 400

        current_user.chat_font_color = value
        db.session.commit()

        return jsonify(
            {
                "message": "Chat font color updated successfully!",
                "user": current_user.to_dict_auth(),
            }
        )

    elif perk_name == "profile_wallpaper":
        if not current_user.has_custom_wallpaper:
            return jsonify({"message": "You do not own this perk."}), 403

        # Only a file already uploaded through the wallpaper endpoint: no URLs
        upload_dir = os.path.join(current_app.config["UPLOAD_FOLDER"], "profile_wallpapers")
        if (
            not isinstance(value, str)
            or not value
            or os.path.basename(value) != value
            or not os.path.isfile(os.path.join(upload_dir, value))
        ):
            return jsonify({"message": "Invalid wallpaper."}), 400

        current_user.profile_wallpaper = value
        db.session.commit()

        return jsonify(
            {
                "message": "Profile wallpaper updated successfully!",
                "user": current_user.to_dict_auth(),
            }
        )

    elif perk_name == "animated_border_speed":
        if not current_user.has_animated_border:
            return jsonify({"message": "You do not own this perk."}), 403

        if value not in ["slow", "normal", "fast"]:
            return jsonify({"message": "Invalid speed value."}), 400

        current_user.animated_border_speed = value
        db.session.commit()

        return jsonify(
            {
                "message": "Animated border speed updated successfully!",
                "user": current_user.to_dict_auth(),
            }
        )

    elif perk_name == "animated_border_color":
        if not current_user.has_animated_border:
            return jsonify({"message": "You do not own this perk."}), 403

        if not isinstance(value, str) or not _HEX_COLOR.fullmatch(value):
            return jsonify({"message": "Invalid color format."}), 400

        current_user.animated_border_color = value
        db.session.commit()

        return jsonify(
            {
                "message": "Animated border color updated successfully!",
                "user": current_user.to_dict_auth(),
            }
        )

    return jsonify({"message": "Unknown perk."}), 400
