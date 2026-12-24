# Backend Design

The Flask app in `backend/`: factory, blueprints, auth, sockets, scheduled work and file handling. Endpoints are in [api_reference.md](api_reference.md), tables in [database_schema.md](database_schema.md), deployment in [infrastructure_and_devops.md](infrastructure_and_devops.md).

## Stack

Flask 3, Flask-SQLAlchemy, Flask-Migrate (Alembic), Flask-SocketIO on gevent, Flask-Limiter, Flask-WTF (CSRF), Flask-CORS, Flask-Talisman, Flask-APScheduler. Pins are in `backend/requirements.txt`. The admin UI is React talking to the API; there is no server-rendered admin.

## Application factory

`create_app()` in `backend/application/__init__.py` picks `DevelopmentConfig`, `TestingConfig` or `ProductionConfig` from `FLASK_ENV` (`application/config.py`); anything but an explicit `development` or `testing`, an unset value included, is production. It:

- applies Talisman (HTTPS forced in production) and CORS with the config's origins and credentials on; Socket.IO gets the same origin list, because `*` is blocked by browsers on credentialed requests;
- wraps the WSGI app in `ProxyFix` when `TRUSTED_PROXY_COUNT` is above 0 (1 in production behind nginx, 0 elsewhere), so a forwarded header can never spoof `127.0.0.1` past dev-login's localhost guard;
- initialises the extensions (`application/extensions.py`); a failed Socket.IO or scheduler init stops start-up, except under `TESTING`;
- registers the blueprints (`routes/__init__.py`, plus `sandbox_bp` under `/api`) and the `flask seed` and `flask two-factor-reset` commands;
- loads the logged-in user into `g.user` in `before_request` (signing out an admin session that has not passed two-factor), sets the readable `csrf_token_v2` cookie in `after_request`, and maps `RequestEntityTooLarge` to 413, `RateLimitExceeded` to a JSON 429 (numeric `retry_after` and a `Retry-After` header) and, on paths containing `/api/`, every other HTTP error and unhandled exception to a JSON `{error}`.

`MAX_CONTENT_LENGTH` is 25 MB. The endpoints in `LARGE_UPLOAD_ENDPOINTS` (project create and edit, work submissions) get 2 GB for a logged-in caller (anonymous callers keep 25 MB). A submission that is not a video is still cut off at 20 MB while it arrives (`utilities/upload_request.py`), before the rest reaches the disk. The hook that raises the limit is registered before `csrf.init_app`, because CSRF parses multipart bodies under whatever limit is in force.

### Schema ownership

Outside production the factory runs `db.create_all()` and, in development, a schema-drift check. In production it never creates tables: `deploy.sh` runs `flask db upgrade` (Alembic alone owns the schema), and the factory only logs whether the database matches the models. `setup_models()` in `application/models/__init__.py` imports every model so it registers with SQLAlchemy; a new model must be added there. Defaults (the single `configuration` row, reserved classrooms, store items, project templates) are created idempotently at start-up.

### Database

SQLite in every environment (`DEV_DATABASE_URI` / `DATABASE_URL`; no other driver is installed). Every connection gets `journal_mode=WAL`, `synchronous=NORMAL` and `busy_timeout=2000` from a connect listener in `extensions.py`; see [infrastructure_and_devops.md](infrastructure_and_devops.md#sqlite-runtime-settings). Constraints follow the naming convention in `extensions.py`, and migrations render in batch mode because SQLite cannot alter constraints in place.

## Blueprints

All are registered in `routes/__init__.py`; the endpoint catalog is [api_reference.md](api_reference.md).

| Blueprint | Prefix | Module |
| :--- | :--- | :--- |
| `user` | `/user` | `user_routes.py`: login, signup, profile, projects, project files, uploads |
| `admin` | `/api/admin` | `admin_routes.py` and `routes/admin/*`; `admin_crud` nests at `/api/admin/crud` |
| `message` | `/message` | `message_routes.py`: feed, unread count, delete (sending is a socket event) |
| `achievements`, `achievements_api` | `/api/achievements` | `achievement_routes.py`, `api_achievements.py` |
| `notes` | `/notes` | `notes_routes.py` |
| `cognito` | `/api/auth/cognito` | `cognito_routes.py`: parent sign-in through AWS Cognito |
| `dev_login` | none | Registered only when `FLASK_ENV` is `development` or `testing`; also requires DEBUG and a local client address |
| `shop_routes`, `duck_trade` | `/api/shop`, `/duck_trade` | Store and Bit Shift trades |
| `parent` | `/api/parents` | Parent and observer portal |
| `activity` | `/api/me` | Student activity timeline |
| `classroom_bp`, `course_request` | `/api/classroom`, `/api/course-requests` | Join codes; course-track requests |
| `project_templates` | `/api/project-templates` | Template CRUD |
| `submission` | `/api/submissions` | Work uploads |
| `quiz` | `/api/quizzes` | Student tests ([student_tests.md](student_tests.md)) |
| `sandbox_bp` | `/api` | Level games and classroom sandbox mode |
| `webhooks_api` | `/api/webhooks` | Secret-protected callbacks from the AWS Lambdas |
| `challenge` | `/challenge` | Challenge claims (CORS for codecombat.com and ozaria.com) |
| `session` | `/api/session` | Presence heartbeat |
| `server_info` | `/server` | `/health` (database and migration head, 200 or 503) and `/live` |
| `general` | none | Sounds in development and the SPA catch-all |

Logic that more than one route needs lives in `application/services/` (achievement engine, challenge completion, quiz grading, skills, level games, moderation, email, project-comment generation).

## Auth and access

- Sessions are cookie-based Flask sessions (`session["user"]` is the user id), permanent, with a 10-hour lifetime.
- `@require_login` (`decorators/login_required.py`) answers an anonymous request with a JSON 401, whatever the client accepts. `@admin_only` (`decorators/admin_required.py`) answers 401 when anonymous and 403 when `role` is not `admin`.
- Roles on `users.role`: `student`, `parent`, `observer` (read-only access to every student) and `admin`. Checks beyond `admin_only` are inline in the route, so read the handler; the quiz admin routes, for one, use `@require_login` plus an in-route admin check.
- Admins sign in with a password and then a six-digit code from an authenticator app (TOTP, `services/two_factor.py`): the password step answers `two_factor: setup` (with a QR code, the first time) or `verify` instead of a session, and `POST /user/login/two-factor` signs in. Every request and socket connect turns away an admin session that has not passed the code step, so sessions from before the rule, dev-login aside, end. Whoever signs in first after the account exists enrols the authenticator, so a new admin signs in and enrols straight after the account is created. A lost phone: `flask two-factor-reset <username>` on the server, and the next login sets up a new one. Off in `TestingConfig` only, because most tests write the session directly; `tests/app/test_two_factor.py` turns it on.
- Signup creates an unapproved student and an admin approves before login works. Parents sign in through Cognito, not the password form.
- CSRF (Flask-WTF) is on in production only. The frontend echoes the `csrf_token_v2` cookie as a header on mutating requests. `csrf.exempt` routes: login, signup, the webhooks and `/challenge/submit`. Logout checks the token itself, so a session that already expired is answered as signed out rather than with a 400.
- Rate limits (`extensions.py`): 50/second, 500/minute, 2000/hour and 20000/day by default, counted per user id when logged in and per client address otherwise; routes add their own with `@limiter.limit`. The decorator must sit below `@bp.route`, or it is not applied.

## Response envelope

`@api_response` (`decorators/api_response.py`) wraps a view's return value as `{status, data, error}`: `status` is `success` (below 400) or `error`, and `error` is always a string. A dict returned with an error status supplies the `error` text (from its `error`, else `message`) and its other keys sit beside it. Unhandled exceptions give a 500 `"Internal server error"` and roll the session back. Not every route uses it; [api_reference.md](api_reference.md) marks the ones that do not.

## Sockets

Handlers are in `application/socket_events.py`, loaded by the factory importing the module. The async mode is `gevent` unless `SOCKETIO_ASYNC_MODE` says otherwise; `main.py` reads the same variable (after loading `.env`) and applies `gevent.monkey.patch_all()` before the app is imported.

- A connection joins `user:<id>`, `classroom:global` and `classroom:<id>` for each enrolled classroom; admins join every classroom room plus `admin`. Rooms are fixed at connect, so enrolment, unenrolment, classroom deletion and role changes call `sync_user_rooms` and its helpers to move open sockets. Logout disconnects the user's sockets so none outlives its login. Parents are refused at connect (they have no chat feed over HTTP either) and disconnected if their role becomes parent.
- The client emits `send_message`; the handler validates, saves and emits `message_received` to the target rooms. There is no HTTP send route.
- Server events: `message_received`, `user_status_change`, `classroom_enrolled`, `activity_resolved`, `achievement_unlocked`, `user_updated`, `message_deleted`, `sandbox_status_changed`.
- `_active_sessions` (open socket ids per user) is per process, which is why production runs one gunicorn worker. Socket activity refreshes the open `SessionLog.last_seen`.

## Scheduled work

One APScheduler job, `session_cleanup` in `tasks.py`, runs every minute and closes sessions with no heartbeat for `SESSION_STALE_TIMEOUT_MINUTES` (default 10), leaving users with an open socket alone. It must run in exactly one process: it is off under test and for `flask db` commands, off when `SCHEDULER_ENABLED=0`, and skipped in the Werkzeug reloader's parent process.

## Files and uploads

User uploads live in `userData/` at the repo root (profile pictures, wallpapers, project images and files, submissions, certificates); note images go to S3 when configured. A template image that was uploaded but never saved to a template or project is removed by a later template image upload once it is a day old.

- Images (`utilities/image_upload.py`): a byte cap per kind (413), content verified with Pillow (PNG, JPEG, GIF and WebP only, else 400), pixel and animation-frame caps, and a stored name of `<uuid>.<verified extension>`, never the client's. Profile pictures and project images are re-encoded (EXIF rotation applied, metadata dropped, 512 and 1600 px long edge; animated files kept as uploaded), badges become a 256 px `<slug>.png`, notes keep their bytes. Caps are `IMAGE_MAX_BYTES_*`, `MAX_IMAGE_PIXELS` and `IMAGE_MAX_FRAMES` in `config.py`.
- Project files (`utilities/project_files.py`): every file of an upload is validated first (type and size per kind, project count and total, UTF-8 for source files, STL and GLB magic bytes, the image pipeline for image assets), then all are written as `project_files/<uuid>.<ext>` or none are.
- A stored file follows its row's transaction (`utilities/stored_files.py`, shared with submissions): removed once a delete or replacement commits, and removed again if the transaction that wrote it does not. A project image still used by a template or another project is kept.

## Repeated requests

A double click or a retry must have the effect of one request.

- Creates that a resend could duplicate (chat messages, work submissions) take a `client_request_id`: the client picks one per thing it sends and reuses it for every resend of that thing (`frontend/src/utils/requestId.js`). A unique index on `(user_id, client_request_id)` makes the server answer a resend with the first row, also when two copies race.
- Balances change in one SQL `UPDATE` (`User.add_ducks`, `User.add_packets`), never read-modify-write on a loaded row, so concurrent changes cannot overwrite each other.
- Set-state actions (join a classroom, link a child, approve) answer a repeat with success and send their emails and events only on the change of state; a unique constraint turns a race into that same answer.

## Looks unused, is loaded dynamically

- Anything decorated with `@bp.route`, `@socketio.on`, `@scheduler.task`, `@app.before_request`, `@app.errorhandler`, `@app.context_processor` or `@app.template_filter` is registered by the decoration and never called by name.
- `setup_models()` imports models only to register them.
- Modules under `routes/admin/` are imported for their decorators by `admin_routes.py`; `dev_login_routes` only by `register_blueprints`, and not in production.
- `emit_classroom_enrolled`, `emit_activity_resolved`, `sync_user_rooms` and `disconnect_user_sockets` in `socket_events.py` are called from route modules.
- `application/commands/*_data.py` and `quiz_data/` feed `flask seed`. `backend/tools/` and `backend/scripts/` are run by hand or by CI and never imported by the app.
- `application/templates/dev_login.html` is the dev-login page; the SPA index comes from `frontend/dist` through `utilities/spa.py`.

## Layout

```text
backend/
├── application/
│   ├── commands/      # flask seed and its data
│   ├── decorators/    # require_login, admin_only, api_response
│   ├── models/        # SQLAlchemy models
│   ├── routes/        # blueprints (routes/admin/ holds the admin modules)
│   ├── services/      # business logic and external wrappers
│   ├── utilities/     # images, project files, spa.py, session cleanup, schema check
│   ├── static/ templates/
│   ├── config.py  constants.py  extensions.py
│   ├── socket_events.py   # Socket.IO handlers
│   └── tasks.py           # scheduled job
├── instance/          # SQLite files and logs (gitignored)
├── migrations/        # Alembic
├── scripts/           # CI checks (migration lint, admin-auth, N+1) and e2e user seeding
├── tools/             # manual maintenance scripts, not run on deploy
├── tests/             # pytest suite, see testing_and_qa.md
├── main.py            # development entry point; production runs gunicorn
└── requirements*.txt  # runtime (the only file deploy.sh installs), -dev, -lint, -tools
```
