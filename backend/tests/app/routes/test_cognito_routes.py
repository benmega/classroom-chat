import base64
import json
from unittest.mock import MagicMock, patch

import pytest
from application.extensions import db
from application.models.session_log import SessionLog
from application.models.user import User
from application.utilities.db_helpers import RESERVED_USERNAMES, is_reserved_username
from botocore.exceptions import ClientError
from tests.factories import UserFactory


@pytest.fixture
def mock_boto_client():
    with patch("application.routes.cognito_routes.boto3.client") as mock_client:
        client_instance = MagicMock()
        mock_client.return_value = client_instance
        yield client_instance


def test_register_missing_fields(client):
    resp = client.post("/api/auth/cognito/register", json={})
    assert resp.status_code == 400
    assert "Missing email or password" in resp.json["error"]


def test_register_success(client, mock_boto_client):
    mock_boto_client.sign_up.return_value = {}
    resp = client.post(
        "/api/auth/cognito/register",
        json={"email": "parent@example.com", "password": "Password123!"},
    )
    assert resp.status_code == 200
    assert resp.json["success"] is True


def test_register_client_error(client, mock_boto_client):
    error_response = {
        "Error": {"Code": "UsernameExistsException", "Message": "User already exists"}
    }
    mock_boto_client.sign_up.side_effect = ClientError(error_response, "sign_up")
    resp = client.post(
        "/api/auth/cognito/register",
        json={"email": "parent@example.com", "password": "Password123!"},
    )
    assert resp.status_code == 400
    assert "User already exists" in resp.json["error"]


def test_verify_missing_fields(client):
    resp = client.post("/api/auth/cognito/verify", json={})
    assert resp.status_code == 400


def test_verify_success(client, mock_boto_client):
    mock_boto_client.confirm_sign_up.return_value = {}
    resp = client.post(
        "/api/auth/cognito/verify",
        json={"email": "parent@example.com", "code": "123456"},
    )
    assert resp.status_code == 200
    assert resp.json["success"] is True


def test_verify_failure(client, mock_boto_client):
    error_response = {
        "Error": {"Code": "ExpiredCodeException", "Message": "Code expired"}
    }
    mock_boto_client.confirm_sign_up.side_effect = ClientError(
        error_response, "confirm_sign_up"
    )
    resp = client.post(
        "/api/auth/cognito/verify",
        json={"email": "parent@example.com", "code": "123456"},
    )
    assert resp.status_code == 400
    assert "Code expired" in resp.json["error"]


@patch("application.routes.cognito_routes.get_unverified_claims")
def test_login_success(mock_get_claims, client, mock_boto_client, init_db):
    mock_boto_client.initiate_auth.return_value = {
        "AuthenticationResult": {"IdToken": "dummy_token"}
    }
    mock_get_claims.return_value = {
        "sub": "test-sub-123",
        "email": "parent@example.com",
    }

    # We should have no user initially
    assert User.query.filter_by(email="parent@example.com").first() is None

    resp = client.post(
        "/api/auth/cognito/login",
        json={"email": "parent@example.com", "password": "Password123!"},
    )
    assert resp.status_code == 200
    assert resp.json["success"] is True
    assert resp.json["role"] == "parent"

    user = User.query.filter_by(email="parent@example.com").first()
    assert user is not None
    assert user.cognito_sub == "test-sub-123"


def test_login_reads_the_sub_and_email_from_the_real_id_token(client, mock_boto_client, init_db):
    # No patch on the claims reader: a JWT-shaped id token goes through the real decoder.
    def segment(data):
        return base64.urlsafe_b64encode(json.dumps(data).encode()).rstrip(b"=").decode()

    id_token = ".".join([segment({"alg": "RS256"}), segment({"sub": "real-sub-1", "email": "real@example.com"}), "sig"])
    mock_boto_client.initiate_auth.return_value = {"AuthenticationResult": {"IdToken": id_token}}

    resp = client.post(
        "/api/auth/cognito/login",
        json={"email": "typed@example.com", "password": "Password123!"},
    )

    assert resp.status_code == 200
    user = User.query.filter_by(email="real@example.com").one()
    assert user.cognito_sub == "real-sub-1"
    assert User.query.filter_by(email="typed@example.com").first() is None


def test_resend_missing_email(client):
    resp = client.post("/api/auth/cognito/resend", json={})
    assert resp.status_code == 400


def test_resend_success(client, mock_boto_client):
    mock_boto_client.resend_confirmation_code.return_value = {}
    resp = client.post("/api/auth/cognito/resend", json={"email": "parent@example.com"})
    assert resp.status_code == 200
    assert resp.json["success"] is True
    kwargs = mock_boto_client.resend_confirmation_code.call_args.kwargs
    assert kwargs["Username"] == "parent@example.com"


def test_resend_client_error(client, mock_boto_client):
    error_response = {"Error": {"Code": "LimitExceededException", "Message": "Too many requests"}}
    mock_boto_client.resend_confirmation_code.side_effect = ClientError(
        error_response, "resend_confirmation_code"
    )
    resp = client.post("/api/auth/cognito/resend", json={"email": "parent@example.com"})
    assert resp.status_code == 429
    assert resp.headers["Retry-After"] == "60"


def test_login_flags_an_unconfirmed_account(client, mock_boto_client):
    error_response = {"Error": {"Code": "UserNotConfirmedException", "Message": "User is not confirmed."}}
    mock_boto_client.initiate_auth.side_effect = ClientError(error_response, "initiate_auth")
    resp = client.post(
        "/api/auth/cognito/login",
        json={"email": "parent@example.com", "password": "Password123!"},
    )
    assert resp.status_code == 401
    assert resp.json["code"] == "UserNotConfirmed"


def test_login_failure(client, mock_boto_client):
    error_response = {
        "Error": {
            "Code": "NotAuthorizedException",
            "Message": "Incorrect username or password",
        }
    }
    mock_boto_client.initiate_auth.side_effect = ClientError(
        error_response, "initiate_auth"
    )
    resp = client.post(
        "/api/auth/cognito/login",
        json={"email": "parent@example.com", "password": "WrongPassword"},
    )
    assert resp.status_code == 401
    assert "Incorrect username or password" in resp.json["error"]
    assert "code" not in resp.json


def test_forgot_password_success(client, mock_boto_client):
    mock_boto_client.forgot_password.return_value = {}
    resp = client.post(
        "/api/auth/cognito/forgot-password", json={"email": "parent@example.com"}
    )
    assert resp.status_code == 200
    assert resp.json["success"] is True


def test_confirm_forgot_password_success(client, mock_boto_client):
    mock_boto_client.confirm_forgot_password.return_value = {}
    resp = client.post(
        "/api/auth/cognito/confirm-forgot-password",
        json={
            "email": "parent@example.com",
            "code": "123456",
            "new_password": "NewPassword123!",
        },
    )
    assert resp.status_code == 200
    assert resp.json["success"] is True


@patch("application.routes.cognito_routes.get_unverified_claims")
def test_repeat_login_does_not_open_a_second_session(
    mock_get_claims, client, mock_boto_client, init_db
):
    mock_boto_client.initiate_auth.return_value = {
        "AuthenticationResult": {"IdToken": "dummy_token"}
    }
    mock_get_claims.return_value = {
        "sub": "test-sub-123",
        "email": "parent@example.com",
    }

    for _ in range(2):
        resp = client.post(
            "/api/auth/cognito/login",
            json={"email": "parent@example.com", "password": "Password123!"},
        )
        assert resp.status_code == 200

    user = User.query.filter_by(email="parent@example.com").first()
    logs = SessionLog.query.filter_by(user_id=user.id).all()
    assert len(logs) == 1
    assert logs[0].end_time is None


@pytest.mark.parametrize(
    "local_part",
    [
        variant
        for name in sorted(RESERVED_USERNAMES)
        for variant in (name, name.upper(), name.title())
    ],
)
@patch("application.routes.cognito_routes.get_unverified_claims")
def test_login_never_names_a_new_parent_after_a_reserved_username(
    mock_get_claims, local_part, client, mock_boto_client, init_db
):
    email = f"{local_part}@example.com"
    mock_boto_client.initiate_auth.return_value = {
        "AuthenticationResult": {"IdToken": "dummy_token"}
    }
    mock_get_claims.return_value = {"sub": "test-sub-reserved", "email": email}

    resp = client.post(
        "/api/auth/cognito/login", json={"email": email, "password": "Password123!"}
    )

    assert resp.status_code == 200
    user = User.query.filter_by(email=email).one()
    assert not is_reserved_username(user.username)
    assert user.username == f"{local_part.lower()}1"
    assert user.role == "parent"
    assert resp.json["username"] == user.username


@patch("application.routes.cognito_routes.get_unverified_claims")
def test_login_keeps_counting_past_taken_names_for_a_reserved_local_part(
    mock_get_claims, client, mock_boto_client, init_db
):
    name = sorted(RESERVED_USERNAMES)[0]
    UserFactory(username=f"{name}1")
    email = f"{name.upper()}@example.com"
    mock_boto_client.initiate_auth.return_value = {
        "AuthenticationResult": {"IdToken": "dummy_token"}
    }
    mock_get_claims.return_value = {"sub": "test-sub-reserved-2", "email": email}

    resp = client.post(
        "/api/auth/cognito/login", json={"email": email, "password": "Password123!"}
    )

    assert resp.status_code == 200
    assert User.query.filter_by(email=email).one().username == f"{name}2"


def _cognito_login(client, mock_boto_client, mock_get_claims, email, sub):
    mock_boto_client.initiate_auth.return_value = {
        "AuthenticationResult": {"IdToken": "dummy_token"}
    }
    mock_get_claims.return_value = {"sub": sub, "email": email}
    return client.post(
        "/api/auth/cognito/login", json={"email": email, "password": "Password123!"}
    )


@patch("application.routes.cognito_routes.get_unverified_claims")
def test_login_cuts_a_long_email_name_to_fit_the_username_column(
    mock_get_claims, client, mock_boto_client, init_db
):
    name = "a" * 64
    limit = User.__table__.c.username.type.length

    # The second one is counted past the first, which has the same first letters
    for domain in ("one.example", "two.example"):
        email = f"{name}@{domain}"
        resp = _cognito_login(client, mock_boto_client, mock_get_claims, email, f"sub-{domain}")
        assert resp.status_code == 200
        assert len(User.query.filter_by(email=email).one().username) <= limit


@pytest.mark.parametrize("role", ["admin", "student"])
@patch("application.routes.cognito_routes.get_unverified_claims")
def test_login_never_links_a_same_email_admin_or_student(
    mock_get_claims, role, client, mock_boto_client, init_db
):
    user = UserFactory(role=role, email="same@example.com")

    resp = _cognito_login(client, mock_boto_client, mock_get_claims, "same@example.com", "sub-x")

    assert resp.status_code == 403
    assert db.session.get(User, user.id).cognito_sub is None
    with client.session_transaction() as sess:
        assert "user" not in sess


@patch("application.routes.cognito_routes.get_unverified_claims")
def test_login_refuses_an_unapproved_same_email_parent(
    mock_get_claims, client, mock_boto_client, init_db
):
    UserFactory(role="parent", email="pending@example.com", is_approved=False)

    resp = _cognito_login(client, mock_boto_client, mock_get_claims, "pending@example.com", "sub-p")

    assert resp.status_code == 403


@patch("application.routes.cognito_routes.get_unverified_claims")
def test_login_links_a_same_email_parent_and_keeps_the_session(
    mock_get_claims, client, mock_boto_client, init_db
):
    parent = UserFactory(role="parent", email="mum@example.com")

    resp = _cognito_login(client, mock_boto_client, mock_get_claims, "mum@example.com", "sub-m")

    assert resp.status_code == 200
    assert db.session.get(User, parent.id).cognito_sub == "sub-m"
    with client.session_transaction() as sess:
        assert sess["user"] == parent.id
        assert sess.permanent is True


@patch("application.routes.cognito_routes.get_unverified_claims")
def test_a_new_cognito_parent_has_no_guessable_local_password(
    mock_get_claims, client, mock_boto_client, init_db
):
    _cognito_login(client, mock_boto_client, mock_get_claims, "new@example.com", "sub-new")

    user = User.query.filter_by(email="new@example.com").one()
    assert not user.check_password("cognito_sub-new")


def test_login_with_a_challenge_is_a_401_not_a_500(client, mock_boto_client, init_db):
    mock_boto_client.initiate_auth.return_value = {
        "ChallengeName": "NEW_PASSWORD_REQUIRED",
        "Session": "s",
    }

    resp = client.post(
        "/api/auth/cognito/login", json={"email": "p@example.com", "password": "Password123!"}
    )

    assert resp.status_code == 401
    assert "error" in resp.json


@patch("application.routes.cognito_routes.get_unverified_claims", side_effect=ValueError("bad"))
def test_login_with_an_unreadable_token_is_a_502(_claims, client, mock_boto_client, init_db):
    mock_boto_client.initiate_auth.return_value = {"AuthenticationResult": {"IdToken": "x"}}

    resp = client.post(
        "/api/auth/cognito/login", json={"email": "p@example.com", "password": "Password123!"}
    )

    assert resp.status_code == 502


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("/api/auth/cognito/forgot-password", {"email": "p@example.com"}),
        (
            "/api/auth/cognito/confirm-forgot-password",
            {"email": "p@example.com", "code": "1", "new_password": "Password123!"},
        ),
    ],
)
def test_password_reset_routes_answer_503_when_cognito_is_not_configured(
    path, body, client, mock_boto_client, app
):
    app.config["COGNITO_CLIENT_ID"] = None

    resp = client.post(path, json=body)

    assert resp.status_code == 503
    mock_boto_client.forgot_password.assert_not_called()
    mock_boto_client.confirm_forgot_password.assert_not_called()

@pytest.mark.parametrize(
    ("path", "method", "body"),
    [
        ("register", "sign_up", {"email": "a@example.com", "password": "Password123!"}),
        ("verify", "confirm_sign_up", {"email": "a@example.com", "code": "123456"}),
        ("login", "initiate_auth", {"email": "a@example.com", "password": "Password123!"}),
        ("forgot-password", "forgot_password", {"email": "a@example.com"}),
        (
            "confirm-forgot-password",
            "confirm_forgot_password",
            {"email": "a@example.com", "code": "123456", "new_password": "Password123!"},
        ),
    ],
)
def test_cognito_unreachable_is_a_503(client, mock_boto_client, path, method, body):
    from botocore.exceptions import EndpointConnectionError

    getattr(mock_boto_client, method).side_effect = EndpointConnectionError(
        endpoint_url="https://cognito-idp.example.invalid"
    )

    resp = client.post(f"/api/auth/cognito/{path}", json=body)

    assert resp.status_code == 503
    assert resp.json["error"]


def test_cognito_client_has_short_timeouts(client):
    from application.routes.cognito_routes import get_boto_client

    with client.application.app_context(), patch(
        "application.routes.cognito_routes.boto3.client"
    ) as make:
        get_boto_client()

    config = make.call_args.kwargs["config"]
    assert config.connect_timeout == 5
    assert config.read_timeout == 10


def _client_error(code, operation):
    return ClientError({"Error": {"Code": code, "Message": f"{code} detail"}}, operation)


@pytest.mark.parametrize(
    ("code", "status"),
    [
        ("NotAuthorizedException", 401),
        ("UserNotFoundException", 401),
        ("TooManyRequestsException", 429),
        ("InternalErrorException", 502),
        ("InvalidParameterException", 502),
        ("ResourceNotFoundException", 502),
    ],
)
def test_login_answers_by_the_kind_of_cognito_error(client, mock_boto_client, code, status):
    mock_boto_client.initiate_auth.side_effect = _client_error(code, "initiate_auth")

    resp = client.post(
        "/api/auth/cognito/login",
        json={"email": "parent@example.com", "password": "Password123!"},
    )

    assert resp.status_code == status
    if status != 401 or code == "UserNotFoundException":
        assert code not in resp.json["error"]


@pytest.mark.parametrize(
    ("code", "status"),
    [("InvalidParameterException", 400), ("TooManyRequestsException", 429), ("InternalErrorException", 502)],
)
def test_register_answers_by_the_kind_of_cognito_error(client, mock_boto_client, code, status):
    mock_boto_client.sign_up.side_effect = _client_error(code, "sign_up")

    resp = client.post(
        "/api/auth/cognito/register",
        json={"email": "parent@example.com", "password": "Password123!"},
    )

    assert resp.status_code == status


def test_forgot_password_does_not_reveal_a_missing_account(client, mock_boto_client):
    mock_boto_client.forgot_password.side_effect = _client_error(
        "UserNotFoundException", "forgot_password"
    )
    resp = client.post(
        "/api/auth/cognito/forgot-password", json={"email": "nobody@example.com"}
    )
    assert resp.status_code == 200
    assert resp.json["success"] is True


def test_verify_does_not_reveal_a_missing_account(client, mock_boto_client):
    mock_boto_client.confirm_sign_up.side_effect = _client_error(
        "UserNotFoundException", "confirm_sign_up"
    )
    resp = client.post(
        "/api/auth/cognito/verify",
        json={"email": "nobody@example.com", "code": "123456"},
    )
    assert resp.status_code == 400
    assert resp.json["error"] == "Invalid verification code"


def test_confirm_forgot_password_does_not_reveal_a_missing_account(
    client, mock_boto_client
):
    mock_boto_client.confirm_forgot_password.side_effect = _client_error(
        "UserNotFoundException", "confirm_forgot_password"
    )
    resp = client.post(
        "/api/auth/cognito/confirm-forgot-password",
        json={
            "email": "nobody@example.com",
            "code": "123456",
            "new_password": "NewPassword123!",
        },
    )
    assert resp.status_code == 400
    assert resp.json["error"] == "Invalid verification code"
