"""
File: cognito_routes.py
Type: py
Summary: Flask routes for AWS Cognito authentication using Boto3 (Custom UI).
"""

import base64
import hashlib
import hmac
import json
import secrets

import boto3
from application.extensions import db, limiter
from application.models.user import User
from application.services import two_factor
from application.utilities.db_helpers import is_reserved_username
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from flask import Blueprint, current_app, jsonify, request, session
from flask_limiter.util import get_remote_address

cognito_bp = Blueprint("cognito", __name__)

# Cognito errors that tell an anonymous caller whether an address has an account.
_ACCOUNT_LOOKUP_ERRORS = {"UserNotFoundException", "UserNotConfirmedException"}
_GENERIC_CODE_ERROR = "Invalid verification code"
_UNAVAILABLE = "Sign-in service unavailable, try again shortly"

# Cognito reports throttling and its own setup faults through the same exception as a
# wrong password, so only these codes are blamed on what the caller sent.
_SIGN_IN_ERRORS = {
    "NotAuthorizedException",
    "PasswordResetRequiredException",
    "UserNotConfirmedException",
    "UserNotFoundException",
}
# InvalidParameterException is the caller's (a malformed address, say) everywhere but
# sign-in, where it means the app client does not allow this flow.
_CALLER_ERRORS = _SIGN_IN_ERRORS | {
    "AliasExistsException",
    "CodeMismatchException",
    "ExpiredCodeException",
    "InvalidParameterException",
    "InvalidPasswordException",
    "PasswordHistoryPolicyViolationException",
    "UserLambdaValidationException",
    "UsernameExistsException",
}
_THROTTLE_ERRORS = {"LimitExceededException", "TooManyFailedAttemptsException", "TooManyRequestsException"}


def get_unverified_claims(token):
    """Return the claims in a JWT's payload segment without verifying its signature.

    Only for the id token that Cognito's own token endpoint returned to ``initiate_auth``
    over TLS: the login route reads the user's ``sub`` and ``email`` from it and never trusts a
    token that came from the browser. Do not use it for anything that arrives from a client.
    Raises ``ValueError`` when ``token`` is not three dot-separated segments whose payload is
    base64url-encoded JSON holding an object.
    """
    try:
        _header, payload, _signature = token.split(".")
        padded = payload + "=" * (-len(payload) % 4)
        claims = json.loads(base64.b64decode(padded, altchars=b"-_", validate=True))
    except (ValueError, TypeError, AttributeError) as e:  # bad base64 and bad JSON are both ValueErrors
        raise ValueError("Malformed JWT: cannot read the payload segment") from e
    if not isinstance(claims, dict):
        raise ValueError("Malformed JWT: the payload is not a JSON object")  # noqa: TRY004 (one error type for every malformed token)
    return claims


# A Cognito outage must fail a request in seconds, not hold the worker for the 60 s default
_BOTO_CONFIG = Config(connect_timeout=5, read_timeout=10, retries={"max_attempts": 2})


def get_boto_client():
    region = current_app.config.get("COGNITO_REGION", "us-east-1")
    return boto3.client("cognito-idp", region_name=region, config=_BOTO_CONFIG)


def _json_body():
    """The request's JSON object. Any other body is {}, which the routes answer as missing fields."""
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def _service_unavailable():
    """The answer when Cognito cannot be reached (connection failure, timeout)."""
    current_app.logger.exception("Cognito request failed")
    return jsonify({"error": _UNAVAILABLE}), 503


def _cognito_error(error, status=400, caller_errors=_CALLER_ERRORS):
    """The answer to a Cognito ``ClientError``: ``status`` with Cognito's message when the
    request was at fault, 429 when Cognito throttles, else a logged 502."""
    details = error.response["Error"]
    code = details.get("Code")
    if code in _THROTTLE_ERRORS:
        current_app.logger.warning("Cognito throttled a request: %s", code)
        return jsonify({"error": "Too many attempts, try again shortly"}), 429, {"Retry-After": "60"}
    if code not in caller_errors:
        current_app.logger.error("Cognito request failed: %s: %s", code, details.get("Message"))
        return jsonify({"error": _UNAVAILABLE}), 502
    return jsonify({"error": details.get("Message")}), status


def get_secret_hash(username):
    client_id = current_app.config.get("COGNITO_CLIENT_ID")
    client_secret = current_app.config.get("COGNITO_CLIENT_SECRET")
    if not client_secret:
        return None
    message = bytes(username + client_id, "utf-8")
    key = bytes(client_secret, "utf-8")
    return base64.b64encode(
        hmac.new(key, message, digestmod=hashlib.sha256).digest()
    ).decode()


# Roles a Cognito identity may sign in to: a mailbox owner must not be able to
# claim a student or admin row just by sharing its email address.
COGNITO_ROLES = ("parent", "observer")


def sync_cognito_user(email, cognito_sub):
    """Return the local user for a Cognito identity, creating a parent when none exists.

    Returns None when the identity matches an account that may not sign in through Cognito
    (a student or admin row, or one awaiting approval).
    """
    user = User.query.filter_by(cognito_sub=cognito_sub).first()
    if not user:
        user = User.query.filter_by(email=email).first()
        if user:
            if user.role not in COGNITO_ROLES or not user.is_approved:
                return None
            user.cognito_sub = cognito_sub
        else:
            # Usernames are stored lower-cased, so look names up that way too. Cut to fit
            # the 50-character column, counter included.
            base_username = email.split("@")[0].lower()[:40]
            username = base_username
            counter = 1
            # A reserved name is skipped like a taken one
            while is_reserved_username(username) or User.query.filter_by(username=username).first():
                username = f"{base_username}{counter}"
                counter += 1

            user = User(
                username=username,
                email=email,
                cognito_sub=cognito_sub,
                role="parent",
                is_approved=True,
            )
            # Cognito is the only way in, so the local password is random and never shown
            user.set_password(secrets.token_urlsafe(32))
            db.session.add(user)
        db.session.commit()
    if user.role not in COGNITO_ROLES or not user.is_approved:
        return None
    return user


def password_tokens(client, email, password):
    """The tokens Cognito gives for this password, or None when it asks for another step first
    (a new password, an MFA code). Raises ClientError or BotoCoreError otherwise."""
    auth_parameters = {"USERNAME": email, "PASSWORD": password}
    secret_hash = get_secret_hash(email)
    if secret_hash:
        auth_parameters["SECRET_HASH"] = secret_hash

    response = client.initiate_auth(
        ClientId=current_app.config.get("COGNITO_CLIENT_ID"),
        AuthFlow="USER_PASSWORD_AUTH",
        AuthParameters=auth_parameters,
    )
    result = response.get("AuthenticationResult")
    return result if result and "IdToken" in result else None


class CognitoUnfinished(Exception):
    """Cognito could not be asked, or would not do it."""


def _unfinished(reason):
    # An error's text may repeat what was sent, so only its code or type is logged
    current_app.logger.warning("Cognito did not finish an account deletion: %s", reason)
    return CognitoUnfinished()


def prove_identity(email, password):
    """Who ``password`` proves to be, without making or touching a local account.

    Returns ``(claims, access_token)``, or None when Cognito does not accept the sign-in.
    """
    if not current_app.config.get("COGNITO_CLIENT_ID"):
        raise _unfinished("Cognito is not configured")
    try:
        result = password_tokens(get_boto_client(), email, password)
        if not result or "AccessToken" not in result:
            return None
        claims = get_unverified_claims(result["IdToken"])
    except ClientError as e:
        code = e.response["Error"].get("Code")
        if code in _SIGN_IN_ERRORS:
            return None
        raise _unfinished(code) from None
    except (BotoCoreError, ValueError) as e:
        raise _unfinished(type(e).__name__) from None
    if not claims.get("sub"):
        raise _unfinished("an id token without a subject")
    return claims, result["AccessToken"]


def delete_identity(access_token):
    """Removes the identity an access token belongs to, with its owner's own rights."""
    try:
        get_boto_client().delete_user(AccessToken=access_token)
    except ClientError as e:
        code = e.response["Error"].get("Code")
        # Gone already: boto3 asks again by itself when an answer gets lost
        if code != "UserNotFoundException":
            raise _unfinished(code) from None
    except BotoCoreError as e:
        raise _unfinished(type(e).__name__) from None


def _drop_devices_of(email):
    """Signs the devices of the accounts with this address out.

    A Cognito password reset changes no local row, so no model event sees it.
    Addresses are compared without case: it may be typed differently here.
    """
    for user in User.query.filter(db.func.lower(User.email) == str(email).lower()):
        user.parent_devices.clear()
    db.session.commit()


@cognito_bp.route("/register", methods=["POST"])
@limiter.limit("10 per minute", key_func=get_remote_address)
def register():
    data = _json_body()
    email = data.get("email")
    password = data.get("password")

    if not email or not password:
        return jsonify({"error": "Missing email or password"}), 400

    client_id = current_app.config.get("COGNITO_CLIENT_ID")
    if not client_id:
        current_app.logger.error("COGNITO_CLIENT_ID is not configured")
        return jsonify({"error": "Cognito is not configured on this server"}), 503

    client = get_boto_client()
    kwargs = {
        "ClientId": client_id,
        "Username": email,
        "Password": password,
        "UserAttributes": [{"Name": "email", "Value": email}],
    }

    secret_hash = get_secret_hash(email)
    if secret_hash:
        kwargs["SecretHash"] = secret_hash

    try:
        client.sign_up(**kwargs)
        return jsonify({"success": True, "message": "Verification code sent to email"})
    except ClientError as e:
        return _cognito_error(e)
    except BotoCoreError:
        return _service_unavailable()


@cognito_bp.route("/verify", methods=["POST"])
@limiter.limit("10 per minute", key_func=get_remote_address)
def verify():
    data = _json_body()
    email = data.get("email")
    code = data.get("code")

    if not email or not code:
        return jsonify({"error": "Missing email or code"}), 400

    client_id = current_app.config.get("COGNITO_CLIENT_ID")
    if not client_id:
        current_app.logger.error("COGNITO_CLIENT_ID is not configured")
        return jsonify({"error": "Cognito is not configured on this server"}), 503

    client = get_boto_client()
    kwargs = {"ClientId": client_id, "Username": email, "ConfirmationCode": code}

    secret_hash = get_secret_hash(email)
    if secret_hash:
        kwargs["SecretHash"] = secret_hash

    try:
        client.confirm_sign_up(**kwargs)
        return jsonify(
            {
                "success": True,
                "message": "Email verified successfully. You can now log in.",
            }
        )
    except ClientError as e:
        if e.response["Error"]["Code"] in _ACCOUNT_LOOKUP_ERRORS:
            return jsonify({"error": _GENERIC_CODE_ERROR}), 400
        return _cognito_error(e)
    except BotoCoreError:
        return _service_unavailable()


@cognito_bp.route("/resend", methods=["POST"])
@limiter.limit("5 per minute", key_func=get_remote_address)
def resend():
    data = _json_body()
    email = data.get("email")

    if not email:
        return jsonify({"error": "Missing email"}), 400

    client_id = current_app.config.get("COGNITO_CLIENT_ID")
    if not client_id:
        current_app.logger.error("COGNITO_CLIENT_ID is not configured")
        return jsonify({"error": "Cognito is not configured on this server"}), 503

    client = get_boto_client()
    kwargs = {"ClientId": client_id, "Username": email}

    secret_hash = get_secret_hash(email)
    if secret_hash:
        kwargs["SecretHash"] = secret_hash

    try:
        client.resend_confirmation_code(**kwargs)
        return jsonify({"success": True, "message": "Verification code sent to email"})
    except ClientError as e:
        return _cognito_error(e)


@cognito_bp.route("/login", methods=["POST"])
@limiter.limit("20 per minute", key_func=get_remote_address)
def login():
    data = _json_body()
    email = data.get("email")
    password = data.get("password")

    if not email or not password:
        return jsonify({"error": "Missing email or password"}), 400

    client_id = current_app.config.get("COGNITO_CLIENT_ID")
    if not client_id:
        current_app.logger.error("COGNITO_CLIENT_ID is not configured")
        return jsonify({"error": "Cognito is not configured on this server"}), 503

    client = get_boto_client()

    try:
        result = password_tokens(client, email, password)
        if not result:
            # A challenge (new password, MFA code) is not a finished sign-in
            return jsonify({"error": "This account needs another sign-in step that is not supported here."}), 401
        try:
            claims = get_unverified_claims(result["IdToken"])
        except ValueError:
            current_app.logger.exception("Cognito returned an unreadable id token")
            return jsonify({"error": "Sign-in failed."}), 502
        cognito_sub = claims.get("sub")
        email_claim = claims.get("email", email)

        user = sync_cognito_user(email_claim, cognito_sub)
        if user is None:
            return jsonify({"error": "This account cannot sign in here."}), 403

        session["user"] = user.id
        session.permanent = True
        two_factor.forget()
        User.set_online(user.id, online=True)

        from application.services.achievement_engine import evaluate_user
        evaluate_user(user)

        return jsonify({"success": True, "role": user.role, "username": user.username})

    except ClientError as e:
        code = e.response["Error"].get("Code")
        if code == "UserNotConfirmedException":
            # The page offers the confirmation step
            return jsonify({"error": e.response["Error"]["Message"], "code": "UserNotConfirmed"}), 401
        if code == "UserNotFoundException":
            return jsonify({"error": "Incorrect username or password."}), 401
        return _cognito_error(e, status=401, caller_errors=_SIGN_IN_ERRORS)
    except BotoCoreError:
        return _service_unavailable()


@cognito_bp.route("/forgot-password", methods=["POST"])
@limiter.limit("5 per minute", key_func=get_remote_address)
def forgot_password():
    data = _json_body()
    email = data.get("email")
    if not email:
        return jsonify({"error": "Missing email"}), 400

    client_id = current_app.config.get("COGNITO_CLIENT_ID")
    if not client_id:
        current_app.logger.error("COGNITO_CLIENT_ID is not configured")
        return jsonify({"error": "Cognito is not configured on this server"}), 503

    client = get_boto_client()

    kwargs = {"ClientId": client_id, "Username": email}

    secret_hash = get_secret_hash(email)
    if secret_hash:
        kwargs["SecretHash"] = secret_hash

    try:
        client.forgot_password(**kwargs)
        return jsonify({"success": True, "message": "Verification code sent to email"})
    except ClientError as e:
        if e.response["Error"]["Code"] in _ACCOUNT_LOOKUP_ERRORS:
            return jsonify({"success": True, "message": "Verification code sent to email"})
        return _cognito_error(e)
    except BotoCoreError:
        return _service_unavailable()


@cognito_bp.route("/confirm-forgot-password", methods=["POST"])
@limiter.limit("10 per minute", key_func=get_remote_address)
def confirm_forgot_password():
    data = _json_body()
    email = data.get("email")
    code = data.get("code")
    new_password = data.get("new_password")

    if not email or not code or not new_password:
        return jsonify({"error": "Missing email, code, or new password"}), 400

    client_id = current_app.config.get("COGNITO_CLIENT_ID")
    if not client_id:
        current_app.logger.error("COGNITO_CLIENT_ID is not configured")
        return jsonify({"error": "Cognito is not configured on this server"}), 503

    client = get_boto_client()

    kwargs = {
        "ClientId": client_id,
        "Username": email,
        "ConfirmationCode": code,
        "Password": new_password,
    }

    secret_hash = get_secret_hash(email)
    if secret_hash:
        kwargs["SecretHash"] = secret_hash

    try:
        client.confirm_forgot_password(**kwargs)
        _drop_devices_of(email)
        return jsonify({"success": True, "message": "Password reset successfully"})
    except ClientError as e:
        if e.response["Error"]["Code"] in _ACCOUNT_LOOKUP_ERRORS:
            return jsonify({"error": _GENERIC_CODE_ERROR}), 400
        return _cognito_error(e)
    except BotoCoreError:
        return _service_unavailable()
