import logging
import os
import re
import sys
import time
from datetime import timedelta
from logging.handlers import RotatingFileHandler

from application.config import (
    DEFAULT_DEV_CORS_ORIGINS,
    INSTANCE_DIR,
    MIN_SECRET_KEY_LENGTH,
    DevelopmentConfig,
    ProductionConfig,
    TestingConfig,
    flask_env,
)
from application.extensions import csrf, db, limiter, migrate, scheduler, socketio
from application.models import setup_models
from application.models.configuration import Configuration
from application.models.user import User
from application.routes import register_blueprints
from application.services import parent_devices, push, two_factor
from application.utilities.helper_functions import format_number
from application.utilities.schema_check import (
    check_for_schema_drift,
    log_schema_drift_summary,
)
from application.utilities.upload_request import SubmissionTooLarge, UploadRequest
from application.utilities.url_converters import IdConverter
from flask import Flask, g, jsonify, request, session
from flask_cors import CORS
from flask_limiter import RateLimitExceeded
from flask_talisman import Talisman
from flask_wtf.csrf import generate_csrf
from sqlalchemy import inspect
from sqlalchemy.exc import OperationalError
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge
from werkzeug.middleware.proxy_fix import ProxyFix

_CONSOLE_HANDLER_NAME = "app_console"
_FILE_HANDLER_NAME = "app_file"


def _configure_logging():
    """
    Attach the console and rotating-file handlers to the root logger, once per
    process: create_app() runs again for every test and reload, and must not
    stack up duplicate handlers (repeated lines, leaked file handles).
    """
    root_logger = logging.getLogger()
    attached = {handler.get_name() for handler in root_logger.handlers}
    log_formatter = logging.Formatter(
        "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
    )

    if _CONSOLE_HANDLER_NAME not in attached:
        console_handler = logging.StreamHandler()
        console_handler.set_name(_CONSOLE_HANDLER_NAME)
        console_handler.setFormatter(log_formatter)
        root_logger.addHandler(console_handler)

    if _FILE_HANDLER_NAME not in attached:
        os.makedirs(INSTANCE_DIR, exist_ok=True)
        # delay=True: the file is opened on the first write, not on creation.
        file_handler = RotatingFileHandler(
            os.path.join(INSTANCE_DIR, "app.log"),
            maxBytes=10 * 1024 * 1024,
            backupCount=5,
            delay=True,
        )
        file_handler.set_name(_FILE_HANDLER_NAME)
        file_handler.setFormatter(log_formatter)
        root_logger.addHandler(file_handler)

    # Only the app's own loggers ("application", which is also Flask's
    # app.logger, and its children) log at INFO; the root logger keeps its
    # default level so third-party libraries are not forced to INFO.
    logging.getLogger("application").setLevel(logging.INFO)
    for noisy in ("werkzeug", "sqlalchemy.engine", "engineio", "socketio"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


def _init_extension(app, name, init_app):
    """
    Run ``init_app()`` for the extension ``name``.

    A failure is logged with its traceback and, outside the tests, stops the start-up:
    an app that came up without websockets or without its scheduler would pass the
    health check and run half broken. The test apps are built many times over, so
    there (``TESTING``) the failure is logged and the app starts without the extension.
    """
    try:
        init_app()
    except Exception:
        logging.getLogger(__name__).exception("Could not initialise %s", name)
        if not app.config.get("TESTING"):
            raise


def create_app(config_class=None):
    _configure_logging()
    logger = logging.getLogger(__name__)

    # Dynamically select config if not explicitly passed
    if config_class is None:
        env = flask_env()
        logger.info(f"Configuring app for environment: {env}")
        if env == "production":
            config_class = ProductionConfig
        elif env == "testing":
            config_class = TestingConfig
        else:
            config_class = DevelopmentConfig

    template_folder = getattr(config_class, "TEMPLATE_FOLDER", "templates")
    static_folder = getattr(config_class, "STATIC_FOLDER", "static")
    app = Flask(__name__, template_folder=template_folder, static_folder=static_folder)
    app.request_class = UploadRequest
    # Before any blueprint is registered: a rule keeps the converter it was made with
    app.url_map.converters["int"] = IdConverter
    app.config.from_object(config_class)

    # Support internal backend templates (e.g. dev_login.html) alongside built dist templates
    from jinja2 import ChoiceLoader, FileSystemLoader

    backend_templates = os.path.join(os.path.dirname(__file__), "templates")
    loaders = [app.jinja_loader] if app.jinja_loader else []
    if os.path.isdir(backend_templates):
        loaders.append(FileSystemLoader(backend_templates))
    if len(loaders) > 1:
        app.jinja_loader = ChoiceLoader(loaders)

    cors_origins = getattr(config_class, "CORS_ORIGINS", DEFAULT_DEV_CORS_ORIGINS)
    CORS(
        app,
        origins=cors_origins,
        supports_credentials=True,
    )

    is_prod = flask_env() == "production"
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    if is_prod:
        app.config["SESSION_COOKIE_SECURE"] = True
        if not os.getenv("WEBHOOK_SECRET"):
            logger.warning(
                "WEBHOOK_SECRET is not set: the transcript and YouTube callbacks "
                "will be refused with 401."
            )
        if len(app.config.get("SECRET_KEY") or "") < MIN_SECRET_KEY_LENGTH:
            logger.warning(
                f"SECRET_KEY is shorter than {MIN_SECRET_KEY_LENGTH} characters: "
                "set a longer random one (openssl rand -hex 32)."
            )

    csp = {
        'default-src': [
            '\'self\'',
            '\'unsafe-inline\'',
            '\'unsafe-eval\'',
            'data:',
            'blob:',
            'http:',
            'https:',
            'ws:',
            'wss:'
        ]
    }
    Talisman(app, force_https=is_prod, content_security_policy=csp, session_cookie_secure=is_prod, session_cookie_http_only=True)

    # Trust the X-Forwarded-* headers set by the reverse proxies in front of the app.
    # TRUSTED_PROXY_COUNT is 1 in production (nginx) and 0 elsewhere: trusting the
    # headers in development would let anyone on the network spoof
    # X-Forwarded-For: 127.0.0.1 and pass dev-login's localhost-only guard.
    proxy_count = app.config.get("TRUSTED_PROXY_COUNT", 0)
    if proxy_count > 0:
        app.wsgi_app = ProxyFix(
            app.wsgi_app,
            x_for=proxy_count,
            x_proto=proxy_count,
            x_host=proxy_count,
            x_port=proxy_count,
        )

    app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(hours=10)
    # Where Alembic alone owns the schema (production), /server/health fails a database
    # that has no alembic_version table; elsewhere create_all builds the tables without one.
    app.config.setdefault(
        "HEALTH_REQUIRES_MIGRATION_STAMP", issubclass(config_class, ProductionConfig)
    )

    db.init_app(app)
    migrate.init_app(app, db)
    # cors_allowed_origins must match cors_origins exactly — using "*" alongside
    # withCredentials:true on the client causes browsers to block the handshake.
    limiter.init_app(app)
    _init_extension(
        app,
        "Socket.IO",
        lambda: socketio.init_app(
            app,
            cors_allowed_origins=cors_origins,
            async_mode=app.config.get("SOCKETIO_ASYNC_MODE"),
        ),
    )
    _init_extension(app, "the scheduler", lambda: scheduler.init_app(app))

    from . import socket_events as socket_events

    # Requests are capped by MAX_CONTENT_LENGTH, except the video-upload
    # endpoints, which get the larger limit. This hook must be registered
    # before csrf.init_app: Flask-WTF's CSRF check reads request.form for
    # multipart POSTs, which parses the body under whatever limit is in force,
    # so setting the limit inside the view would be too late. Only a logged-in
    # caller gets the larger limit: an anonymous one is refused at the global limit
    # before any of the body is read.
    @app.before_request
    def allow_large_uploads():
        if request.endpoint in app.config["LARGE_UPLOAD_ENDPOINTS"] and session.get("user"):
            request.max_content_length = app.config["LARGE_UPLOAD_MAX_CONTENT_LENGTH"]

    csrf.init_app(app)
    register_blueprints(app)

    from application.routes.sandbox_routes import sandbox_bp

    app.register_blueprint(sandbox_bp, url_prefix="/api")

    from . import tasks

    tasks.set_app_instance(app)

    with app.app_context():
        setup_models()

        # Who owns the schema follows from the config class (Flask 3 has no "ENV"
        # config key). In production it is Alembic alone: deploy.sh bootstraps a new
        # database and runs 'flask db upgrade', and create_all here would add tables
        # behind the migrations' back. Everywhere else the tables are built from the
        # models. A 'flask db' command builds nothing, so it sees the database as it is.
        running_flask_db = "db" in sys.argv
        if not issubclass(config_class, ProductionConfig) and not running_flask_db:
            db.create_all()
            if issubclass(config_class, DevelopmentConfig):
                check_for_schema_drift(app)
        if not running_flask_db:
            if inspect(db.engine).has_table(Configuration.__tablename__):
                # Ensure the default configuration exists, including on a fresh DB
                try:
                    ensure_default_configuration()
                except OperationalError as exc:
                    # The tables exist but the schema is behind the models (deploy.sh loads
                    # the app before 'flask db upgrade' has added a new column)
                    db.session.rollback()
                    logger.warning(
                        "The database schema is behind the models: skipping the default "
                        f"configuration until the migrations have run ({exc.orig})."
                    )
            else:
                # Production before deploy.sh has created the schema
                logger.warning(
                    "The database has no schema yet: skipping the default configuration."
                )
            if issubclass(config_class, ProductionConfig):
                # Development gets the full report above. Production only says whether
                # the migrations left the database matching the models (read-only).
                log_schema_drift_summary(app)

        if _should_start_scheduler(app):
            if not getattr(scheduler, "running", False):
                _init_extension(app, "the session cleanup scheduler", scheduler.start)
        else:
            logger.info("Session cleanup scheduler not started in this process")

        # Ensure the reserved classrooms, store items and project templates exist.
        seed_global_data()

    from application.services import account_mark

    app.after_request(account_mark.write)

    @app.before_request
    def load_user():
        user_id = session.get("user")
        # A primary-key lookup: the row lands in the identity map, so the routes' own
        # db.session.get(User, ...) calls in the same request cost no further query
        user = db.session.get(User, user_id) if user_id else None
        # Both forget what they find stale, so both run whatever the other says
        account_gone = account_mark.blocks(user)
        device_gone = parent_devices.blocks(user)
        if account_gone or device_gone or (user is not None and two_factor.blocks(user)):
            # An admin session that never passed the code step is signed out, and so are
            # the session of a parent's phone that was dropped or revoked and the session
            # of a deleted account
            session.pop("user", None)
            user = None
        g.user = user

    @app.context_processor
    def inject_user():
        return {"user": getattr(g, "user", None)}

    @app.errorhandler(RequestEntityTooLarge)
    def handle_large_request(error):
        if isinstance(error, SubmissionTooLarge):
            return jsonify({"error": error.description}), 413
        return jsonify({"error": "Request body too large"}), 413

    @app.errorhandler(RateLimitExceeded)
    def ratelimit_handler(e):
        retry_after = _retry_after_seconds(e)
        response = jsonify(
            {
                "error": "Rate limit exceeded",
                "message": "Too many requests. Please wait a bit and try again.",
                "retry_after": retry_after,
            }
        )
        response.status_code = 429
        response.headers["Retry-After"] = str(retry_after)
        return response

    @app.errorhandler(HTTPException)
    def handle_http_error(e):
        if not _is_api_request():
            return e
        return jsonify({"error": e.description or e.name}), e.code

    @app.errorhandler(Exception)
    def handle_unexpected_error(e):
        if not _is_api_request():
            raise e
        logger.exception(f"Unhandled exception on {request.method} {request.path}")
        return jsonify({"error": "Internal server error"}), 500

    @app.template_filter("format_number")
    def format_number_filter(value, precision=0):
        return format_number(value, precision)

    @app.after_request
    def set_csrf_cookie(response):
        # We set the CSRF cookie so the frontend (Axios) can read it and send it back in headers.
        # This is safe because it's only accessible to our own frontend via SameSite=Lax/Strict.
        response.set_cookie(
            "csrf_token_v2",
            generate_csrf(),
            domain=app.config.get("WTF_CSRF_DOMAIN")
            or app.config.get("SESSION_COOKIE_DOMAIN"),
            samesite=app.config.get("SESSION_COOKIE_SAMESITE", "Lax"),
            secure=app.config.get("SESSION_COOKIE_SECURE", False),
            httponly=False,
        )
        return response

    from application.commands.seed import seed_command

    app.cli.add_command(seed_command)
    app.cli.add_command(two_factor.two_factor_reset_command)
    app.cli.add_command(push.push_flush_command)

    return app


def _is_api_request():
    """Whether the request is for a JSON route, which the SPA parses as JSON."""
    return "/api/" in request.path


def _retry_after_seconds(error):
    """Seconds until the breached rate limit allows another request."""
    current = limiter.current_limit
    try:
        if current is not None:
            return max(1, int(current.reset_at - time.time()))
    except Exception:  # the storage may not report a window
        pass
    return int(error.limit.limit.get_expiry())


def reloader_enabled():
    """Whether main() runs the dev server under the Werkzeug reloader."""
    return (
        flask_env() != "production"
        and os.getenv("FLASK_USE_RELOADER", "True").lower() in ("true", "1", "t")
        and not getattr(sys, "frozen", False)
    )


def _should_start_scheduler(app):
    """Whether this process should run the scheduler.

    The jobs must run in exactly one process: the one serving the app, since only
    it knows who is connected. It is skipped under test, for every 'flask'
    command but 'run' (and for 'flask db' however it is started), in the scripts
    under backend/scripts, tools and reports, when SCHEDULER_ENABLED is off (set
    it to 0 on every worker but one if gunicorn ever runs more than one) and in
    the Werkzeug reloader's parent process, whose child imports the app again and
    starts its own scheduler. Production (gunicorn, one worker) starts it by
    default.
    """
    if app.config.get("TESTING") or "db" in sys.argv:
        return False
    if not app.config.get("SCHEDULER_ENABLED", True):
        return False
    if _is_one_off_command():
        return False
    is_reloader_parent = (
        reloader_enabled() and os.environ.get("WERKZEUG_RUN_MAIN") != "true"
    )
    return not is_reloader_parent


def _is_one_off_command():
    """Whether this process is a CLI command or a maintenance script, not a server."""
    # The flask CLI sets this before it loads the app
    if os.environ.get("FLASK_RUN_FROM_CLI") == "true":
        return "run" not in sys.argv[1:]
    backend = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    script = os.path.normcase(os.path.abspath(sys.argv[0]))
    return script.startswith(
        tuple(
            os.path.normcase(os.path.join(backend, folder, ""))
            for folder in ("scripts", "tools", "reports")
        )
    )


def ensure_default_configuration():
    Configuration.get_or_create()
    db.session.commit()


# Standard project images that were PNGs of 6 MB or more and are now WebP (issue #112). Existing
# database rows may still hold the old URLs; seed_global_data() rewrites them.
CONVERTED_STANDARD_PROJECT_IMAGES = {
    f"/images/standard_projects/proj_{n}.png": f"/images/standard_projects/proj_{n}.webp"
    for n in range(16, 24)
}


# What the database says while the migrations have not run yet (deploy.sh loads the
# app before 'flask db upgrade'): a missing table or column, on SQLite, PostgreSQL, MySQL.
_SCHEMA_NOT_READY = re.compile(
    r"no such table|no such column|has no column|"
    r"relation .* does not exist|column .* does not exist|"
    r"table .* doesn't exist|unknown column"
)


def seed_global_data():
    """
    Idempotently ensure the reserved classrooms, default store items and
    default project templates exist.

    Skips gracefully when running a 'flask db' command, so that
    'flask db upgrade' can load the app before the schema is migrated.
    """
    import logging

    import application.constants as _constants
    from application.models.classroom import Classroom
    from application.models.store_item import DEFAULT_PERK_KEYS, StoreItem

    logger = logging.getLogger(__name__)
    # Guard: skip seeding if the schema hasn't been migrated yet.
    # This allows 'flask db upgrade' to load the app without crashing.
    import sys

    import sqlalchemy

    if "db" in sys.argv:
        logger.info("seed_global_data: skipping — 'flask db' command detected.")
        return

    try:
        # 1. Ensure 'global' classroom exists
        if not db.session.get(Classroom, _constants.GLOBAL_CLASSROOM_ID):
            db.session.add(
                Classroom(
                    id=_constants.GLOBAL_CLASSROOM_ID,
                    name="Global Announcements",
                    language="python",
                )
            )
            db.session.flush()
            logger.info("Seeded 'global' classroom.")

        # 2. Ensure 'archive' classroom exists
        if not db.session.get(Classroom, "archive"):
            db.session.add(Classroom(id="archive", name="Archive", language="python"))
            db.session.flush()
            logger.info("Seeded 'archive' classroom.")

        # 3. Ensure store items exist
        default_store_items = [
            {
                "name": "Chat Font Color",
                "description": "Unlock the ability to change the color of your chat messages.",
                "base_price": 0.008,
            },
            {
                "name": "Animated Profile Border",
                "description": "Stand out with an animated border around your profile picture.",
                "base_price": 0.01,
            },
            {
                "name": "Custom Profile Wallpaper",
                "description": "Set a custom wallpaper for your user profile page.",
                "base_price": 0.015,
            },
            {
                "name": "Auto Bitshift",
                "description": "Automatically perform bitshift operations on your packets.",
                "base_price": 0.025,
            },
            {
                "name": "Auto Challenge Claimer",
                "description": "Automatically claim rewards from completed challenges.",
                "base_price": 0.018,
            },
            {
                "name": "Permanent Double Duck",
                "description": "Permanently double your daily and challenge duck earnings! (Does not apply to achievements).",
                "base_price": 0.05,
            },
        ]

        for item_data in default_store_items:
            perk_key = DEFAULT_PERK_KEYS[item_data["name"]]
            # The key finds an item an admin renamed; the name finds one from before keys
            item = (
                StoreItem.query.filter_by(perk_key=perk_key).first()
                or StoreItem.query.filter_by(name=item_data["name"]).first()
            )
            if not item:
                db.session.add(StoreItem(perk_key=perk_key, **item_data))
                logger.info(f"Seeded store item '{item_data['name']}'.")
            elif not item.perk_key:
                item.perk_key = perk_key

        # 4. Ensure default project templates exist
        from application.models.project_template import ProjectTemplate

        default_templates = [
            {
                "name": "Text-Based Adventure",
                "description": "In this project students create a text-based adventure game where players navigate through different scenarios solving puzzles and making choices that affect the outcome. The game introduces basic coding concepts such as variables loops and conditionals. It offers an interactive and engaging way to learn programming while creating a fun story-driven experience.",
                "chapter": "Computer Science 2",
                "image_url": "/images/standard_projects/proj_4.jpg",
            },
            {
                "name": "Practical Programming",
                "description": "In this project students designed and built a practical program to solve a real-life problem or simplify a daily task. They brainstormed ideas identified a need and used their coding skills to create a tool or script that met this need. The project encouraged creative thinking and helped students apply what they learned in class. By the end they had a functional program that could be used beyond the classroom showing how coding can make everyday tasks easier.",
                "chapter": None,
                "image_url": "/images/standard_projects/proj_7.jpg",
            },
            {
                "name": "Dangerous Skies",
                "description": "Create an obstacle course using for and while loops based on player performance. Learning Goals: Use for and while loops to build an obstacle course. Concepts Covered: Data Types For Loops Iteration Nesting While Loops",
                "chapter": "Ozaria Chapter 3",
                "image_url": "/images/standard_projects/proj_5.jpg",
            },
            {
                "name": "Turtle Dragon",
                "description": "This project helps students practice key programming concepts like objects, methods, and arguements all while expressing their creativity. Each student will design and code their own unique dragon bringing it to life through code.",
                "chapter": "Introduction to Computer Science",
                "image_url": "/images/standard_projects/proj_6.jpg",
            },
            {
                "name": "Simulation",
                "description": "In this capstone project students will create a simulation of their choosing. The project emphasizes applying the Engineering Design Process: defining the problem designing a solution building the simulation revising based on user feedback and reflecting on the process. Students are encouraged to use tools and resources including randomization or other functions to create dynamic simulations. Peer collaboration is key as students will test each other's simulations and provide constructive feedback to improve the final project.",
                "chapter": "Computer Science 3",
                "image_url": "/images/standard_projects/proj_8.jpg",
            },
            {
                "name": "bolt.new",
                "description": "In this project students utilize bolt.new—an AI-powered web development environment—to prompt iterate and deploy a full-stack web application using natural language commands.",
                "chapter": None,
                "image_url": "/images/standard_projects/proj_9.jpg",
            },
            {
                "name": "Tabula Rasa",
                "description": "In this project students create a CodeCombat game level from scratch by spawning all the objects enemies and goals needed to make the game playable. They learn how to use coordinates to position items on the grid set object properties to control behavior and define victory conditions through goals. By the end students understand how a game world is built programmatically—how each element is placed configured and connected to form a complete functional level.",
                "chapter": "Game Development 1",
                "image_url": "/images/standard_projects/proj_3.jpg",
            },
            {
                "name": "Gauntlet",
                "description": "In this challenge students must program their hero to survive a gauntlet of enemies and traps. The project focuses on refining movement logic timing and debugging code to ensure the hero completes the course safely.",
                "chapter": "Sky Mountain",
                "image_url": "/images/standard_projects/proj_10.jpg",
            },
            {
                "name": "Game Dev 1 Final Project",
                "description": "In this project students create a CodeCombat game level from scratch by spawning all the objects enemies and goals needed to make the game playable. They learn how to use coordinates to position items on the grid set object properties to control behavior and define victory conditions through goals.",
                "chapter": "Game Development 1",
                "image_url": "/images/standard_projects/proj_11.jpg",
            },
            {
                "name": "Story Maker",
                "description": "Students use event handling and conditionals to create an interactive story. This project focuses on capturing user input to create branching narratives allowing players to choose different paths through the storyline.",
                "chapter": "Ozaria Chapter 2",
                "image_url": "/images/standard_projects/proj_12.jpg",
            },
            {
                "name": "Wanted Poster",
                "description": "Students apply their knowledge of layout and positioning to design a digital Wanted Poster. This project emphasizes the use of coordinates (or HTML/CSS) to arrange text and images in a visually appealing format.",
                "chapter": "Web Development 1",
                "image_url": "/images/standard_projects/proj_13.jpg",
            },
            {
                "name": "Game Dev 2 Final Project",
                "description": "Students build a complex game level that introduces user input handling. They learn to create event listeners for keyboard or mouse actions allowing for interactive character movement and game mechanics.",
                "chapter": "Game Development 2",
                "image_url": "/images/standard_projects/proj_14.jpg",
            },
            {
                "name": "Quizlet",
                "description": "Students create a quiz application using data structures like arrays and dictionaries. The focus is on storing questions and answers paired together checking user input against the stored data and tracking the score.",
                "chapter": "Web Development 2",
                "image_url": "/images/standard_projects/proj_15.jpg",
            },
            {
                "name": "Game Dev 3",
                "description": "In this advanced game development project students implement complex game logic including multiple levels scoring systems and enemy AI behavior. It requires mastering functions and state management.",
                "chapter": "Game Development 3",
                "image_url": "/images/standard_projects/proj_16.webp",
            },
            {
                "name": "Arcade Card or Board Game",
                "description": "Students design and program a digital version of a classic arcade card or board game. This project emphasizes object-oriented programming principles game physics and complex logic flow.",
                "chapter": "Computer Science 4",
                "image_url": "/images/standard_projects/proj_17.webp",
            },
            {
                "name": "Curiosity Sandbox",
                "description": "Students utilize advanced logic and creative coding tools to build an open-ended simulation or interactive art piece. The project encourages experimentation with loops and variables to generate dynamic visual effects.",
                "chapter": "Ozaria 4",
                "image_url": "/images/standard_projects/proj_18.webp",
            },
            {
                "name": "Binary Search & Algorithms",
                "description": "Students explore computer science fundamentals by implementing efficient search and sorting algorithms to solve complex data problems.",
                "chapter": "Computer Science 5",
                "image_url": "/images/standard_projects/proj_19.webp",
            },
            {
                "name": "Capstone Challenge",
                "description": "The final challenge where students combine all learned skills to solve complex algorithmic puzzles or build a comprehensive software application from scratch.",
                "chapter": "Computer Science 6",
                "image_url": "/images/standard_projects/proj_20.webp",
            },
            {
                "name": "Group Roblox Game",
                "description": "Our class has completed our first group project: their very own Roblox game! By working together, they were able to build something much bigger than they could have achieved individually. While the game itself still has a lot of work ahead, this project has been a fantastic experience in teamwork, collaboration, and real-world development.",
                "chapter": "Ozaria 4",
                "image_url": "/images/standard_projects/proj_21.webp",
            },
            {
                "name": "Favorite Animal Page",
                "description": "",
                "chapter": "Web Development 1",
                "image_url": "/images/standard_projects/proj_22.webp",
            },
            {
                "name": "Profile Page",
                "description": "Students put their knowledge of HTML, CSS, and JS to work by creating their very own profile page! This will be a starting point for a future portfolio/resume page where they can show off all their accomplishments.",
                "chapter": "Web Development 2",
                "image_url": "/images/standard_projects/proj_23.webp",
            },
            {
                "name": "CS1 Capstone",
                "description": "Students create a custom Python project utilizing Turtle graphics to design artwork, draw shapes, and build animations. They learn how to control turtle movement, use variables, loops, and conditions to structure their drawing logic, and organize code into functions. By the end, students understand coordinate systems, color maps, and procedural drawing.",
                "chapter": "Computer Science 1",
                "image_url": "/images/standard_projects/proj_1.jpg",
            },
            {
                "name": "CS2 Capstone",
                "description": "Students design and build a 2D interactive game or simulation using conditional logic, keyboard controls, and collision detection. They learn to manage game state, implement loops, handle player input, and dynamically update game elements on screen. By the end, students understand key game design principles and state-driven program flow.",
                "chapter": "Computer Science 2",
                "image_url": "/images/standard_projects/proj_2.jpg",
            },
        ]

        for template_data in default_templates:
            template = ProjectTemplate.query.filter_by(
                name=template_data["name"]
            ).first()
            if not template:
                db.session.add(ProjectTemplate(**template_data))
                logger.info(f"Seeded project template '{template_data['name']}'.")
            else:
                # Backfill only: an admin's edits to a template survive restarts and
                # deploys (flask seed --overwrite is the explicit way to reset them).
                if not template.chapter and template_data.get("chapter"):
                    template.chapter = template_data.get("chapter")
                    logger.info(f"Backfilled chapter for project template '{template_data['name']}'.")
                if not template.image_url and template_data.get("image_url"):
                    template.image_url = template_data["image_url"]
                    logger.info(f"Backfilled image for project template '{template_data['name']}'.")
                # Rows seeded before the stray closing quote was removed from the Group Roblox Game text.
                if template.name == "Group Roblox Game" and template.description and "\u201d" in template.description:
                    template.description = template.description.replace(" '\u201d ", ": ").replace(" \u201d ", ": ")

        # 5. Rows saved before the large PNGs became WebP still point at the deleted files; a project
        # copies its template's image_url, so both tables need the rewrite.
        from application.models.project import Project

        for model in (ProjectTemplate, Project):
            stale_rows = model.query.filter(
                model.image_url.in_(list(CONVERTED_STANDARD_PROJECT_IMAGES))
            ).all()
            for row in stale_rows:
                row.image_url = CONVERTED_STANDARD_PROJECT_IMAGES[row.image_url]
            if stale_rows:
                logger.info(
                    f"Repointed {len(stale_rows)} {model.__tablename__} image(s) to WebP."
                )

        db.session.commit()

    except sqlalchemy.exc.OperationalError as exc:
        db.session.rollback()
        if not _SCHEMA_NOT_READY.search(str(getattr(exc, "orig", None) or exc).lower()):
            # A locked database and the like: booting without the default data would
            # leave the app up with no 'global' classroom or store items
            logger.exception(f"seed_global_data failed: {exc}")
            raise
        logger.warning(
            f"seed_global_data skipped, the schema is not ready (migrations pending?): {exc}"
        )
    except Exception as exc:
        db.session.rollback()
        logger.exception(f"seed_global_data failed: {exc}")
        raise
