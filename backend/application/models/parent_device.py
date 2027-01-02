import hashlib
import secrets
from datetime import timedelta

from sqlalchemy import delete, event, inspect, update

from ..extensions import db
from ..utilities.helper_functions import utcnow_naive
from .user import User

# A device that has not signed in for this long is forgotten
DEVICE_LIFETIME = timedelta(days=90)
MAX_DEVICES_PER_PARENT = 10

# A change to any of these signs every device of the account out
_REVOKING_ATTRIBUTES = ("password_hash", "role", "is_approved")


def hash_device_token(token):
    """What is kept of a device token: the token itself is only on the device."""
    # surrogatepass: JSON can carry a lone surrogate, which plain UTF-8 refuses
    return hashlib.sha256(token.encode("utf-8", "surrogatepass")).hexdigest()


class ParentDevice(db.Model):
    """A device that can start its parent's session without the password."""

    __tablename__ = "parent_devices"

    id = db.Column(db.Integer, primary_key=True)
    parent_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = db.Column(db.String(64), unique=True, nullable=False)
    created_at = db.Column(db.DateTime, default=utcnow_naive, nullable=False)
    last_used_at = db.Column(db.DateTime, nullable=False)
    expires_at = db.Column(db.DateTime, nullable=False)
    push_address = db.Column(db.String(255), nullable=True)  # its Firebase installation ID

    # The ORM deletes the devices with the parent: SQLite does not enforce ON DELETE here
    parent = db.relationship(
        "User", backref=db.backref("parent_devices", lazy="select", cascade="all, delete-orphan")
    )

    @classmethod
    def register(cls, parent):
        """Adds a device to ``parent`` and returns its token, which cannot be read back.

        Expired devices go first, then the least recently used, so a parent never holds
        more than MAX_DEVICES_PER_PARENT. The caller commits.
        """
        now = utcnow_naive()
        current = sorted(
            (device for device in parent.parent_devices if device.expires_at > now),
            key=lambda device: (device.last_used_at, device.id),
            reverse=True,
        )
        token = secrets.token_urlsafe(32)
        device = cls(token_hash=hash_device_token(token))
        device.mark_used()
        parent.parent_devices = [*current[: MAX_DEVICES_PER_PARENT - 1], device]
        return token

    @classmethod
    def with_token(cls, token):
        """The query for the device that holds ``token``: one row or none."""
        return cls.query.filter_by(token_hash=hash_device_token(token))

    def mark_used(self):
        self.last_used_at = utcnow_naive()
        self.expires_at = self.last_used_at + DEVICE_LIFETIME

    def set_push_address(self, address):
        """Stores or, with None, clears where this device is pushed to. The caller commits."""
        if address is not None:
            # One phone, one address: a reinstalled app may keep it while its old row lives on
            db.session.execute(
                update(ParentDevice)
                .where(ParentDevice.push_address == address, ParentDevice.id != self.id)
                .values(push_address=None)
            )
        self.push_address = address


@event.listens_for(User, "before_update")
def revoke_devices_on_account_change(mapper, connection, target):
    """A password, role or approval change signs the account's devices out."""
    attributes = inspect(target).attrs
    if any(attributes[name].history.has_changes() for name in _REVOKING_ATTRIBUTES):
        connection.execute(delete(ParentDevice).where(ParentDevice.parent_id == target.id))
