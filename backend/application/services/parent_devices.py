"""Ends a phone's session together with its device.

A parent's phone signs in with a device token (``routes.parent_routes``), and its session
remembers that device. Once the device is dropped or revoked, ``blocks`` turns the session
away as well. A web session remembers no device and is never touched.
"""

from application.models.parent_device import ParentDevice, hash_device_token
from flask import session

DEVICE_KEY = "parent_device"


def remember(token):
    """Ties this session to the device that holds ``token``.

    By the token's hash, not by the row's id: SQLite gives a deleted row's id out again,
    so the next device would bring a revoked session back.
    """
    session[DEVICE_KEY] = hash_device_token(token)


def blocks(user) -> bool:
    """Whether this session's device is gone.

    A device left over from an earlier sign-in is forgotten here, so that it cannot end
    the session of whoever signs in next.
    """
    token_hash = session.get(DEVICE_KEY)
    if token_hash is None:
        return False
    device = ParentDevice.query.filter_by(token_hash=token_hash).first()
    if device and user and device.parent_id == user.id:
        return False
    session.pop(DEVICE_KEY)
    return device is None
