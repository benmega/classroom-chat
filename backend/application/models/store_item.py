from ..extensions import db

# Store items that unlock a perk, and the User flag each one sets. The flag, not
# the purchase row, says whether a user has the perk: admins grant and revoke it.
PERK_FLAGS = {
    "Chat Font Color": "has_chat_font",
    "Animated Profile Border": "has_animated_border",
    "Auto Bitshift": "has_auto_bitshift",
    "Custom Profile Wallpaper": "has_custom_wallpaper",
    "Auto Challenge Claimer": "has_auto_claimer",
    "Permanent Double Duck": "has_double_duck",
}


class StoreItem(db.Model):
    __tablename__ = "store_items"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(128), unique=True, nullable=False)
    description = db.Column(db.Text, nullable=False)
    base_price = db.Column(db.Double, nullable=False)  # In Packets

    def __repr__(self):
        return f"<StoreItem {self.name}>"
