from ..extensions import db

# The User flag each perk sets, by StoreItem.perk_key. The flag, not the purchase
# row, says whether a user has the perk: admins grant and revoke it.
PERK_FLAGS = {
    "chat_font": "has_chat_font",
    "animated_border": "has_animated_border",
    "auto_bitshift": "has_auto_bitshift",
    "custom_wallpaper": "has_custom_wallpaper",
    "auto_claimer": "has_auto_claimer",
    "double_duck": "has_double_duck",
}

# The perk key of each seeded item, by its original name. Names can be edited;
# keys cannot.
DEFAULT_PERK_KEYS = {
    "Chat Font Color": "chat_font",
    "Animated Profile Border": "animated_border",
    "Auto Bitshift": "auto_bitshift",
    "Custom Profile Wallpaper": "custom_wallpaper",
    "Auto Challenge Claimer": "auto_claimer",
    "Permanent Double Duck": "double_duck",
}


class StoreItem(db.Model):
    __tablename__ = "store_items"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(128), unique=True, nullable=False)
    perk_key = db.Column(db.String(32), unique=True, index=True, nullable=True)
    description = db.Column(db.Text, nullable=False)
    base_price = db.Column(db.Double, nullable=False)  # In Packets

    def __repr__(self):
        return f"<StoreItem {self.name}>"
