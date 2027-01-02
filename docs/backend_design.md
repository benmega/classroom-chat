# Backend Design

The Flask app in `backend/`: factory, blueprints, auth, sockets, scheduled work and file handling. Endpoints are in [api_reference.md](api_reference.md), tables in [database_schema.md](database_schema.md), deployment in [infrastructure_and_devops.md](infrastructure_and_devops.md).

## Stack

Flask 3, Flask-SQLAlchemy, Flask-Migrate (Alembic), Flask-SocketIO on gevent, Flask-Limiter, Flask-WTF (CSRF), Flask-CORS, Flask-Talisman, Flask-APScheduler. Pins are in `backend/requirements.txt`. The admin UI is React talking to the API; there is no server-rendered admin.

## Application factory

`create_app()` in `backend/application/__init__.py` picks `DevelopmentConfig`, `TestingConfig` or `ProductionConfig` from `FLASK_ENV` (`application/config.py`); anything but an explicit `development` or `testing`, an unset value included, is production. It:

- applies Talisman (HTTPS forced in production) and CORS with the config's origins and credentials on; Socket.IO gets the same origin list, because `*` is blocked by browsers on credentialed requests;
- wraps the WSGI app in `ProxyFix` when `TRUSTED_PROXY_COUNT` is above 0 (1 in production behind nginx, 0 elsewhere), so a forwarded header can never spoof `127.0.0.1` past dev-login's localhost guard;
- initialises the extensions (`application/extensions.py`); a failed Socket.IO or scheduler init stops start-up, except under `TESTING`;
- registers the blueprints (`routes/__init__.py`, plus `sandbox_bp` under `/api`) and the `flask seed`, `flask two-factor-reset` and `flask push-flush` commands;
- loads the logged-in user into `g.user` in `before_request` (signing out an admin session that has not passed two-factor), sets the readable `csrf_token_v2` cookie in `after_request`, and maps `RequestEntityTooLarge` to 413, `RateLimitExceeded` to a JSON 429 (numeric `retry_after` and a `Retry-After` header) and, on paths containing `/api/`, every other HTTP error and unhandled exception to a JSON `{error}`.

`MAX_CONTENT_LENGTH` is 25 MB. The endpoints in `LARGE_UPLOAD_ENDPOINTS` (project create and edit, work submissions) get 2 GB for a logged-in caller (anonymous callers keep 25 MB). A submission that is not a video is still cut off at 20 MB while it arrives (`utilities/upload_request.py`), before the rest reaches the disk. The hook that raises the limit is registered before `csrf.init_app`, because CSRF parses multipart bodies under whatever limit is in force.

### Schema ownership

Outside production the factory runs `db.create_all()` and, in development, a schema-drift check. In production it never creates tables: `deploy.sh` runs `flask db upgrade` (Alembic alone owns the schema), and the factory only logs whether the database matches the models. `setup_models()` in `application/models/__init__.py` imports every model so it registers with SQLAlchemy; a new model must be added there. Defaults (the single `configuration` row, reserved classrooms, store items, project templates) are created idempotently at start-up. A `flask db` command builds and seeds nothing.

### Database

SQLite in every environment (`DEV_DATABASE_URI` / `DATABASE_URL`; no other driver is installed). A connect listener in `extensions.py` sets the pragmas on every connection; values and reasons are in [infrastructure_and_devops.md](infrastructure_and_devops.md#sqlite-runtime-settings). Constraints follow the naming convention in `extensions.py`, and migrations render in batch mode because SQLite cannot alter constraints in place.

## Blueprints

All are registered in `routes/__init__.py`; the endpoint catalog is [api_reference.md](api_reference.md).

| Blueprint | Prefix | Module |
| :--- | :--- | :--- |
| `user` | `/user` | `user_routes.py`: login, signup, profile, projects, project files, uploads |
| `admin` | `/api/admin` | `admin_routes.py` and `routes/admin/*`; `admin_crud` nests at `/api/admin/crud` |
| `message` | `/message` | `message_routes.py`: feed, unread count, chat context, delete (sending is a socket event) |
| `achievements`, `achievements_api` | `/api/achievements` | `achievement_routes.py`, `api_achievements.py` |
| `notes` | `/notes` | `notes_routes.py` |
| `cognito` | `/api/auth/cognito` | `cognito_routes.py`: parent and observer sign-in through AWS Cognito |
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

Logic that more than one route needs lives in `application/services/` (achievement engine, challenge completion and slugs, quiz grading, skills, level games, moderation, replies, two-factor, email, project-comment generation).

## Auth and access

- Sessions are cookie-based Flask sessions (`session["user"]` is the user id), permanent, with a 10-hour lifetime. A session also keeps its account's creation time (`services/account_mark.py`): SQLite gives a deleted last number to the next account, and a cookie kept from the deleted one is signed out instead of opening it.
- `@require_login` (`decorators/login_required.py`) answers an anonymous request with a JSON 401, whatever the client accepts. `@admin_only` (`decorators/admin_required.py`) answers 401 when anonymous and 403 when `role` is not `admin`.
- Roles on `users.role`: `student`, `parent`, `observer` (read-only access to every student) and `admin`. Checks beyond `admin_only` are inline in the route, so read the handler; the quiz admin routes, for one, use `@require_login` plus an in-route admin check.
- Admins sign in with a password and then a six-digit code from an authenticator app (TOTP, `services/two_factor.py`): the password step answers `two_factor: setup` (with a QR code, the first time) or `verify` instead of a session, and `POST /user/login/two-factor` signs in. Every request and socket connect turns away an admin session that has not passed the code step, including one whose user became an admin while signed in. Dev-login marks its session as passed. Whoever signs in first enrols the authenticator, so a new admin does that straight after the account is created. A lost phone: `flask two-factor-reset <username>` on the server, and the next login sets up a new one. Off in `TestingConfig` only, because most tests write the session directly; `tests/app/test_two_factor.py` turns it on.
- Signup creates an unapproved student and an admin approves before login works. Parents sign up and in through Cognito; the local account it creates gets a random password. Cognito signs in only approved parent and observer accounts, so a shared email address cannot claim a student or admin row.
- CSRF (Flask-WTF) is on in production only. The frontend echoes the `csrf_token_v2` cookie as a header on mutating requests. `csrf.exempt` routes: login, signup, the webhooks, `/challenge/submit` and those that take a parent's device token. Logout checks the token itself, so a session that already expired is answered as signed out rather than with a 400.
- Rate limits (`extensions.py`): 50/second, 500/minute, 2000/hour and 20000/day by default, counted per user id when logged in and per client address otherwise; routes add their own with `@limiter.limit`. The decorator must sit below `@bp.route`, or it is not applied.

## Response envelope

`@api_response` (`decorators/api_response.py`) wraps a view's return value in the JSON envelope described in [api_reference.md](api_reference.md#response-format), which also says which routes use it. An unhandled exception in a wrapped view gives a 500 `"Internal server error"` and rolls the session back.

## Sockets

Handlers are in `application/socket_events.py`, loaded by the factory importing the module. The async mode is `gevent` unless `SOCKETIO_ASYNC_MODE` says otherwise; `main.py` reads the same variable (after loading `.env`) and applies `gevent.monkey.patch_all()` before the app is imported.

- A connection joins `user:<id>`, `classroom:global` and `classroom:<id>` for each enrolled classroom; admins join every classroom room plus `admin`. Rooms are fixed at connect, so enrolment, unenrolment, classroom creation and deletion, and role changes call `sync_user_rooms` and its helpers to move open sockets. Logout disconnects the user's sockets so none outlives its login.
- Connect refuses anonymous sockets, admins who have not passed the code step, and parents, who have no chat feed over HTTP either. A user whose role becomes parent is disconnected. Observers connect and receive, but cannot send.
- The client emits `send_message`; the handler validates, saves and emits `message_received` to the target rooms. No HTTP route sends chat. The parents' contact-teacher route stores a message to the admins without pushing it.
- Server events: `message_received`, `user_status_change`, `classroom_enrolled`, `activity_resolved`, `achievement_unlocked`, `user_updated`, `message_deleted`, `sandbox_status_changed`.
- `_active_sessions` (open socket ids per user) is per process, which is why production runs one gunicorn worker. Socket activity refreshes the open `SessionLog.last_seen`.

## Scheduled work

Two APScheduler jobs in `tasks.py` run every minute. `news_push` sends [push messages](#push-messages). `session_cleanup` closes sessions with no heartbeat for `SESSION_STALE_TIMEOUT_MINUTES` (default 10) and marks users with no open session offline, leaving users with an open socket alone. Only the serving process knows who is connected, so the jobs must run in exactly that one; [Single-process assumptions](infrastructure_and_devops.md#single-process-assumptions) says when it starts.

## Push messages

A parent's phone is told that there is news about a child, never what it is: it then asks the API. `services/push.py` holds all of it.

- **What is news.** A new `ChallengeLog`, `UserAchievement`, `Project` or `Note` sets the student's `users.news_at` in the same transaction, through an ORM `after_insert` listener, so a bulk insert that skips the ORM marks nothing. A mark that fails is logged and the event is saved without it. An admin's grant of a whole chapter marks nothing, because it fills in history. Tests and project reviews mark nothing: the parent's history has no such event.
- **When it goes out.** Once a child has had no new event for 30 minutes, so that a lesson makes one message. Every device of the child's linked, approved parents that has a push address and a working token gets one message a run, however many children have news.
- **Sending.** FCM HTTP v1, a data message that only says to look. Each message is tried once: an address Firebase calls `UNREGISTERED` is cleared, and when Firebase cannot be used at all the run stops. The mark is cleared after the run, failed or not, unless a newer event has moved it: the app's own check is the retry. A process that dies before that sends again.
- **Without a key** nothing is sent and the marks are cleared all the same. A key that cannot be read fails the job and leaves them.
- **`flask push-flush`** sends all open news, quiet or not, and when it sent any waits 45 s so that the phones can fetch it. A [stop of the server](infrastructure_and_devops.md#4-systemd-gunicorn-service) runs it.

## Files and uploads

User uploads live in `userData/` at the repo root (profile pictures, wallpapers, project images and files, submissions, certificates). Note images go to S3 when configured, and project videos go to S3. A template image that was uploaded but never saved to a template or project is removed by a later template image upload once it is a day old.

- Images (`utilities/image_upload.py`): a byte cap per kind (413), content verified with Pillow (PNG, JPEG, GIF and WebP only, else 400), pixel and animation-frame caps, and a stored name of `<uuid>.<verified extension>`, never the client's. Profile pictures, wallpapers and project images are re-encoded (EXIF rotation applied, metadata dropped; pictures shrink to a 512 px long edge and project images to 1600 px; animated files kept as uploaded), badges become a 256 px `<slug>.png`, notes keep their bytes. Caps are `IMAGE_MAX_BYTES_*`, `MAX_IMAGE_PIXELS` and `IMAGE_MAX_FRAMES` in `config.py`.
- Project files (`utilities/project_files.py`): every file of an upload is validated first (type and size per kind, project count and total, UTF-8 for source files, STL and GLB magic bytes, the image pipeline for image assets), then all are written as `project_files/<uuid>.<ext>` or none are.
- A stored file follows its row's transaction (`utilities/stored_files.py`, shared with submissions): removed once a delete or replacement commits, and removed again if the transaction that wrote it does not. A deleted `submissions` or `project_files` row takes its file even through a cascade, but not through a bulk `query.delete()`. Notes and project images are removed only by the routes that delete or replace them, and a parent's note files also [with the account](#deleting-an-account), so any other cascade leaves them behind. A project image still used by a template or another project is kept.

## Deleting an account

A parent deletes their own account with `POST /api/parents/account/delete`, where the password is the proof, and admins delete any account. Every route that deletes a user goes through `remove_user_account` (`utilities/db_helpers.py`).

- The user's rows go by the ORM cascades, messages to the teacher in both copies among them. The teacher's replies stay.
- A parent's account takes more, whoever deletes it: replies stop quoting the deleted messages, a challenge log stops naming them as helper, and their profile picture, their wallpaper if nobody else shows it and their note files are removed after the commit. A removal that fails is logged and leaves the file.
- Their own deletion commits the local account first, then calls Cognito `DeleteUser` with the token of the password check, which needs no IAM right. If Cognito fails, the answer is 503 and the same request finishes the job, because the password still works there. A sign-in in between makes an empty parent account, which the retry removes.
- An admin's deletion leaves the Cognito identity, so its next sign-in makes an account again.
- What stays: the children's own data, the log lines with the user number (no name in the one for an own deletion), deploy backups and web server logs.

## Generated project comments

`services/comment_generator.py` drafts the parent-facing teacher comment for a project with the OpenAI API and saves nothing. The prompt is a part the server writes, followed by instructions an admin can edit:

- The server part holds the student's name, pronouns and the rule for using them, code and transcript, so that an edit cannot lose the student's data. Code and transcript are cut to fixed sizes, so one huge project cannot make a huge request.
- In the instructions only `{subject}`, `{object}` and `{possessive}` are filled in, so that a wording change cannot break on other braces.
- The built-in instructions are not stored, even when an admin saves them unchanged, so that later changes to them still apply.

## Repeated requests

A double click or a retry must have the effect of one request.

- Creates that a resend could duplicate (chat messages, parents' messages to the teacher, work submissions) take a `client_request_id`: the client picks one per thing it sends and reuses it for every resend of that thing (`frontend/src/utils/requestId.js`). A unique index on `(user_id, client_request_id)` makes the server answer a resend with the first row, also when two copies race.
- Balances change in one SQL `UPDATE` (`User.add_ducks`, `User.add_packets`), never read-modify-write on a loaded row, so concurrent changes cannot overwrite each other. The generic admin CRUD `PUT` is the exception: it writes the balances it is sent and logs no transaction.
- Set-state actions (join a classroom, link a child, approve a certificate) answer a repeat with success and send their emails only on the change of state. For join and link, a unique constraint turns a race into that same answer. A course request that is already resolved answers 400.

## Looks unused, is loaded dynamically

- Anything registered by a decorator is never called by name: routes, error handlers, request hooks, template filters and context processors, `@socketio.on`, `@scheduler.task`, `@event.listens_for`, `@click.command`.
- `create_app` imports `socket_events` and `tasks` for their decorators, and `setup_models()` imports models only to register them.
- Modules under `routes/admin/` are imported for their decorators by `admin_routes.py`; `dev_login_routes` only by `register_blueprints`, and not in production.
- `emit_classroom_enrolled`, `emit_activity_resolved`, `sync_user_rooms`, `sync_admin_rooms`, `close_classroom_room` and `disconnect_user_sockets` in `socket_events.py` are called from route modules, and `connected_user_ids` from `utilities/session_cleanup.py`.
- Werkzeug calls `UploadRequest._get_file_stream` in `utilities/upload_request.py`.
- The admin CRUD (`routes/admin/crud_routes.py`) finds model classes and sets their columns by name. The shop perk flags on `User` are read by name through `PERK_FLAGS` in `models/store_item.py`.
- `application/commands/*_data.py` and `quiz_data/` feed `flask seed`. `migrations/versions/` is loaded by Alembic and by `/server/health`. `backend/tools/`, `backend/scripts/` and `backend/reports/` are run by hand, CI or preflight and never imported by the app.
- `application/templates/dev_login.html` is the dev-login page; the SPA index comes from `frontend/dist` through `utilities/spa.py`. The PDFs in `application/static/certificate_templates/` are opened by course name (`utilities/cert_generator.py`).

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
│   └── tasks.py           # scheduled jobs
├── instance/          # SQLite files and logs (gitignored)
├── migrations/        # Alembic
├── scripts/           # CI and preflight checks (admin auth, migrations, N+1) and e2e user seeding
├── tools/             # manual maintenance scripts, not run on deploy
├── reports/           # student card generator, run by hand
├── tests/             # pytest suite, see testing_and_qa.md
├── main.py            # development entry point; production runs gunicorn
└── requirements*.txt  # runtime (the only file deploy.sh installs), -dev, -lint, -tools
```
