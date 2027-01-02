

import logging
import os
import secrets
from contextlib import suppress
from functools import partial
from typing import ClassVar

from dotenv import load_dotenv

load_dotenv()

# Browser origins allowed to call the API with credentials (CORS and Socket.IO).
# Localhost origins are defaults only outside production.
DEFAULT_DEV_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://localhost:5175",
    "http://localhost:4173",
    "http://localhost:8000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
    "http://127.0.0.1:5175",
    "http://127.0.0.1:4173",
    "http://127.0.0.1:8000",
]
DEFAULT_PROD_CORS_ORIGINS = [
    "https://blossom.benmega.com",
    "https://d2pa3ix3n5behv.cloudfront.net",
]
# Public address of the React app, used for links to its pages in emails and API
# responses (the API host serves no pages). FRONTEND_URL overrides both.
DEFAULT_DEV_FRONTEND_URL = "http://localhost:5173"
DEFAULT_PROD_FRONTEND_URL = "https://blossom.benmega.com"
# Sites the CodeCombat/Ozaria bookmarklet posts from (/challenge/submit only).
BOOKMARKLET_ORIGINS = [
    "https://codecombat.com",
    "https://www.codecombat.com",
    "https://ozaria.com",
    "https://www.ozaria.com",
]


def flask_env():
    """The environment named by FLASK_ENV: "development", "testing" or "production".

    Fails closed: only an explicit "development" or "testing" selects those, so an
    unset or misspelt FLASK_ENV is production, never the dev-login and debug setup.
    """
    value = os.getenv("FLASK_ENV", "").strip().lower()
    return value if value in ("development", "testing") else "production"


def split_csv(value):
    """Split a comma-separated string, trimming whitespace and dropping empty entries."""
    return [item.strip() for item in value.split(",") if item.strip()]


def cors_origins_from_env(default):
    """Origins from the CORS_ORIGINS env var, or a copy of ``default`` when it is unset or blank."""
    return split_csv(os.getenv("CORS_ORIGINS", "")) or list(default)


def frontend_url_from_env(default):
    """The FRONTEND_URL env var without a trailing slash, or ``default`` when it is unset or blank."""
    return os.getenv("FRONTEND_URL", "").strip().rstrip("/") or default


# Values that must never be used as a real secret in production: the .env.example
# placeholders and development defaults of earlier versions, and the usual stand-ins.
PLACEHOLDER_SECRETS = frozenset({
    "change_me", "changeme", "change-me", "admin", "password", "secret", "test", "dev",
    "placeholder", "dev-secret-key-change-me", "admin-dev-password",
})


# Shorter than this, a signing key can be guessed offline from one session cookie.
# Production only warns about it: refusing to start could fail a deploy (see create_app).
MIN_SECRET_KEY_LENGTH = 32


def reject_placeholder_secret(name, value):
    """Raise RuntimeError if ``value`` is an obvious placeholder (the value is never logged)."""
    normalized = (value or "").strip().strip("'\"").lower()
    if normalized in PLACEHOLDER_SECRETS or normalized.startswith(("change_me", "changeme", "your-", "your_")):
        raise RuntimeError(f"{name} is set to a placeholder value; set a real secret in production.")


# backend/instance: the SQLite databases and the application log (app.log) live here.
INSTANCE_DIR = os.path.abspath(
    os.path.join(os.path.dirname(os.path.dirname(__file__)), "instance")
)
# Development's signing key when SECRET_KEY is unset. Git ignores it.
DEV_SECRET_KEY_FILE = os.path.join(INSTANCE_DIR, "dev_secret_key")


def _write_once(path, text):
    """Create the file ``path`` holding ``text``, unless it exists already.

    The text is written under a temporary name, and os.link then gives the finished file
    its real one. That is atomic and never replaces a file: of two processes that do this
    at the same moment one wins, and neither can read a file that is still empty.
    """
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # Not tempfile.mkstemp: on Windows it retries for ever in a folder closed to the user
    temporary = f"{path}.{secrets.token_hex(8)}"
    try:
        # Only its owner may read the file
        with open(temporary, "x", encoding="ascii", opener=partial(os.open, mode=0o600)) as new_file:
            new_file.write(text)
        with suppress(FileExistsError):
            os.link(temporary, path)
    finally:
        with suppress(OSError):
            os.unlink(temporary)


def dev_secret_key(path=DEV_SECRET_KEY_FILE):
    """The key development signs sessions with when SECRET_KEY is unset.

    It is random, made once per checkout and kept in ``path``, so sessions survive a restart
    and every process of the checkout uses the same key. If the file cannot be used, the key
    is a random one that is gone when the process ends, and a warning says why. The key
    itself is never logged.
    """
    problem = "it holds no usable key, delete it to get a new one"
    try:
        if not os.path.exists(path):
            _write_once(path, secrets.token_hex(32))
        with open(path, encoding="ascii", errors="replace") as key_file:
            key = key_file.read().strip()
        # A damaged file can be empty, cut short or full of zero bytes
        if len(key) >= MIN_SECRET_KEY_LENGTH and key.isascii() and key.isprintable():
            return key
    except OSError as exc:
        problem = exc.strerror
    logging.getLogger(__name__).warning(
        "Cannot use the development key file %s: %s. Until that is fixed, or SECRET_KEY is set in "
        "backend/.env, each process signs sessions with a random key of its own, so they end "
        "when it stops.",
        path,
        problem,
    )
    return secrets.token_hex(32)


class Config:
    # BASE_DIR is classroom-chat/
    BASE_DIR = os.path.abspath(
        os.path.join(os.path.dirname(os.path.dirname(__file__)), "..")
    )

    INSTANCE_FOLDER = INSTANCE_DIR
    STATIC_FOLDER = os.path.join(BASE_DIR, "frontend", "static")
    TEMPLATE_FOLDER = os.path.join(BASE_DIR, "frontend", "dist")

    SQLALCHEMY_DATABASE_URI = (
        f"sqlite:///{os.path.join(INSTANCE_FOLDER, 'dev_users.db')}"
    )
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    SQLALCHEMY_ECHO = False

    SECRET_KEY = os.getenv("SECRET_KEY")
    if not SECRET_KEY:
        if flask_env() == "production":
            raise RuntimeError(
                "SECRET_KEY must be set in production environment! "
                "(FLASK_ENV=development selects the local development setup.)"
            )
        # Nothing the tests sign outlives them, so they leave the key file alone
        SECRET_KEY = dev_secret_key() if flask_env() == "development" else secrets.token_hex(32)
    elif flask_env() == "production":
        reject_placeholder_secret("SECRET_KEY", SECRET_KEY)

    UPLOAD_FOLDER = os.path.join(BASE_DIR, "userData")
    # Global request body cap, just above SUBMISSION_MAX_BYTES. Video uploads
    # (project videos and video submissions) need far more, so the endpoints in
    # LARGE_UPLOAD_ENDPOINTS get LARGE_UPLOAD_MAX_CONTENT_LENGTH instead (see create_app).
    MAX_CONTENT_LENGTH = 25 * 1024 * 1024
    LARGE_UPLOAD_MAX_CONTENT_LENGTH = 2 * 1024 * 1024 * 1024  # 2GB
    LARGE_UPLOAD_ENDPOINTS: ClassVar[set[str]] = {
        "user.new_project",
        "user.edit_project",
        "submission.submit_work",
    }
    ALLOWED_EXTENSIONS: ClassVar[set[str]] = {"png", "jpg", "jpeg", "gif", "webp"}
    ALLOWED_VIDEO_EXTENSIONS: ClassVar[set[str]] = {"mp4", "mov", "avi", "wmv", "mkv", "webm"}
    # What each video extension is stored and served as; the client's own Content-Type is ignored
    VIDEO_CONTENT_TYPES: ClassVar[dict[str, str]] = {
        "mp4": "video/mp4",
        "mov": "video/quicktime",
        "avi": "video/x-msvideo",
        "wmv": "video/x-ms-wmv",
        "mkv": "video/x-matroska",
        "webm": "video/webm",
    }
    SUBMISSION_BLOCKED_EXTENSIONS: ClassVar[set[str]] = {
        "exe", "bat", "cmd", "com", "scr", "pif", "msi", "msp", "dll", "cpl",
        "hta", "lnk", "url", "inf", "reg", "jar", "sh",
        "js", "jse", "vbs", "vbe", "wsf", "wsh", "wsc",
        "ps1", "psm1", "ps1xml", "msc", "scf", "gadget", "appx", "msix",
    }
    SUBMISSION_MAX_BYTES = 20 * 1024 * 1024  # 20MB for ordinary files
    SUBMISSION_VIDEO_MAX_BYTES = 2 * 1024 * 1024 * 1024  # 2GB for video submissions

    # Image uploads (application/utilities/image_upload.py). Each cap sits under
    # MAX_CONTENT_LENGTH, which is enforced on the request body before a route runs.
    IMAGE_MAX_BYTES_AVATAR = 5 * 1024 * 1024
    IMAGE_MAX_BYTES_WALLPAPER = 10 * 1024 * 1024
    IMAGE_MAX_BYTES_PROJECT = 10 * 1024 * 1024
    IMAGE_MAX_BYTES_NOTE = 10 * 1024 * 1024
    IMAGE_MAX_BYTES_BADGE = 2 * 1024 * 1024
    MAX_IMAGE_PIXELS = 25_000_000  # width * height
    IMAGE_MAX_FRAMES = 100  # animated GIF / WebP / APNG

    # Project files (application/utilities/project_files.py): a project's 3D models,
    # source files and assets. They come with the project form, whose endpoints are in
    # LARGE_UPLOAD_ENDPOINTS, so a project's whole set fits in one request. The
    # frontend mirrors these lists and caps (frontend/src/utils/projectFiles.js).
    PROJECT_MODEL_EXTENSIONS: ClassVar[frozenset[str]] = frozenset(
        {"stl", "obj", "glb", "gltf", "3mf", "ply"}
    )
    # Shown as text and always served as text/plain, so script and page types are
    # safe here; binaries (exe, msi, dll, ...) are never accepted.
    PROJECT_SOURCE_EXTENSIONS: ClassVar[frozenset[str]] = frozenset({
        "py", "js", "jsx", "ts", "tsx", "mjs", "cjs", "html", "htm", "css", "scss",
        "json", "md", "txt", "java", "c", "h", "cpp", "hpp", "cs", "go", "rs", "rb",
        "php", "lua", "sql", "xml", "yml", "yaml", "toml", "ini", "csv", "gd", "kt",
        "swift", "sh", "bat", "ps1", "r", "m",
    })
    PROJECT_ASSET_EXTENSIONS: ClassVar[frozenset[str]] = frozenset(
        {"png", "jpg", "jpeg", "gif", "webp", "mp3", "wav", "ogg", "m4a", "pdf"}
    )
    PROJECT_MODEL_MAX_BYTES = 50 * 1024 * 1024
    PROJECT_SOURCE_MAX_BYTES = 1024 * 1024
    PROJECT_ASSET_MAX_BYTES = 10 * 1024 * 1024
    PROJECT_FILES_MAX_COUNT = 40  # per project
    PROJECT_FILES_MAX_TOTAL_BYTES = 150 * 1024 * 1024  # per project


    # Read per request by routes/api_webhooks.py; only checked here when it is set.
    if flask_env() == "production" and os.getenv("WEBHOOK_SECRET"):
        reject_placeholder_secret("WEBHOOK_SECRET", os.getenv("WEBHOOK_SECRET"))

    # Cognito OAuth configuration
    COGNITO_USER_POOL_ID = os.getenv("COGNITO_USER_POOL_ID")
    COGNITO_CLIENT_ID = os.getenv("COGNITO_CLIENT_ID")
    COGNITO_CLIENT_SECRET = os.getenv("COGNITO_CLIENT_SECRET")
    COGNITO_DOMAIN = os.getenv("COGNITO_DOMAIN")
    COGNITO_REDIRECT_URI = os.getenv("COGNITO_REDIRECT_URI")
    COGNITO_REGION = os.getenv("COGNITO_REGION", "us-east-1")

    # SES Email configuration
    SES_REGION = os.getenv("AWS_SES_REGION", "ap-southeast-1")
    SES_SENDER_EMAIL = os.getenv("SES_SENDER_EMAIL", "noreply@benmega.com")
    ADMIN_EMAIL_ADDRESS = os.getenv("ADMIN_EMAIL_ADDRESS")

    # Push messages to parents' phones (services/push.py): the Firebase service
    # account key, its JSON base64 encoded. Nothing is sent without it.
    FIREBASE_SERVICE_ACCOUNT_B64 = os.getenv("FIREBASE_SERVICE_ACCOUNT_B64")

    # S3 storage (notes images and project videos). The defaults are the production values.
    AWS_REGION = os.getenv("AWS_REGION", "ap-southeast-1")
    S3_NOTES_BUCKET = os.getenv("S3_NOTES_BUCKET", "classroom-chat-student-notes")
    S3_UPLOAD_BUCKET = os.getenv(
        "S3_UPLOAD_BUCKET", "youtube-upload-source-classroom-chat"
    )

    # SocketIO configuration. main.py reads the same variable to decide whether
    # to gevent-monkey-patch, so the two always agree.
    SOCKETIO_ASYNC_MODE = os.getenv("SOCKETIO_ASYNC_MODE") or "gevent"

    FRONTEND_URL = frontend_url_from_env(DEFAULT_DEV_FRONTEND_URL)

    # Rate limiter storage. The in-memory default is per process, which is only
    # correct while a single worker serves the app (see docs/infrastructure_and_devops.md).
    RATELIMIT_STORAGE_URI = os.getenv("RATELIMIT_STORAGE_URI", "memory://")

    # Background jobs (application/tasks.py). The scheduler must run in
    # exactly one process: set SCHEDULER_ENABLED=0 on every worker but one.
    SCHEDULER_ENABLED = os.getenv("SCHEDULER_ENABLED", "1").strip().lower() not in (
        "0",
        "false",
        "no",
    )
    SESSION_STALE_TIMEOUT_MINUTES = int(os.getenv("SESSION_STALE_TIMEOUT_MINUTES", 10))

    # CloudWatch activity metric (routes/session_routes.py). The instance id and
    # region are what the app reports when the instance metadata service does not
    # answer; at most one metric datapoint is published per process per interval.
    EC2_INSTANCE_ID = os.getenv("EC2_INSTANCE_ID", "i-03afac811de461a56")
    AWS_REGION_FALLBACK = os.getenv("AWS_REGION_FALLBACK", "ap-southeast-1")
    CLOUDWATCH_PUBLISH_INTERVAL_SECONDS = int(
        os.getenv("CLOUDWATCH_PUBLISH_INTERVAL_SECONDS", 60)
    )

    # Admins sign in with a password and a code from an authenticator app
    # (services/two_factor.py). Off only under test, where most tests sign in by
    # writing the session; tests/app/test_two_factor.py turns it back on.
    ADMIN_TWO_FACTOR_REQUIRED = True

    # Number of reverse proxies in front of the app whose X-Forwarded-* headers
    # are trusted (werkzeug ProxyFix). 0 ignores them.
    TRUSTED_PROXY_COUNT = int(os.getenv("TRUSTED_PROXY_COUNT", 0))


class DevelopmentConfig(Config):
    DEBUG = True
    SQLALCHEMY_DATABASE_URI = os.getenv(
        "DEV_DATABASE_URI",
        f"sqlite:///{os.path.join(Config.INSTANCE_FOLDER, 'dev_users.db')}",
    )
    WTF_CSRF_ENABLED = False
    RATELIMIT_STORAGE_URI = "memory://"


class TestingConfig(Config):
    TESTING = True
    SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    SQLALCHEMY_ECHO = False
    SERVER_NAME = "localhost:8000"
    WTF_CSRF_ENABLED = False
    RATELIMIT_ENABLED = False
    ADMIN_TWO_FACTOR_REQUIRED = False
    FIREBASE_SERVICE_ACCOUNT_B64 = None


class ProductionConfig(Config):
    DEBUG = False
    SQLALCHEMY_DATABASE_URI = os.getenv(
        "DATABASE_URL",
        f"sqlite:///{os.path.join(Config.INSTANCE_FOLDER, 'prod_users.db')}",
    )
    # nginx is the one proxy in front of gunicorn.
    TRUSTED_PROXY_COUNT = int(os.getenv("TRUSTED_PROXY_COUNT", 1))
    FRONTEND_URL = frontend_url_from_env(DEFAULT_PROD_FRONTEND_URL)

    SESSION_COOKIE_DOMAIN = ".benmega.com"
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = True
    SESSION_COOKIE_HTTPONLY = True
    WTF_CSRF_DOMAIN = ".benmega.com"
    WTF_CSRF_ENABLED = True
    WTF_CSRF_TIME_LIMIT = None  # Sessions are short, don't expire tokens separately
    WTF_CSRF_SSL_STRICT = (
        False  # Disable strict referer checking for cross-subdomain requests
    )

    # Build folders for Vite
    TEMPLATE_FOLDER = os.path.join(Config.BASE_DIR, "frontend", "dist")
    STATIC_FOLDER = os.path.join(Config.BASE_DIR, "frontend", "dist")

    CORS_ORIGINS = cors_origins_from_env(DEFAULT_PROD_CORS_ORIGINS)
