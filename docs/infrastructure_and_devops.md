# Infrastructure and DevOps

Production hosting: a Flask JSON API plus Socket.IO on one EC2 instance, and a React SPA built in
GitHub Actions and published to S3 + CloudFront.

## Origins

The browser talks to two origins under `benmega.com`:

| Origin | Served by | Serves |
| :--- | :--- | :--- |
| `https://blossom.benmega.com` | CloudFront in front of an S3 bucket, published by `deploy-frontend.yml` | The SPA: `index.html`, hashed JS and CSS, everything from `frontend/public` (including `/static/...` and `/images/...`) |
| `https://api-blossom.benmega.com` | EC2: nginx (TLS, CORS preflight) in front of gunicorn on `127.0.0.1:8000`; `infrastructure/update-dns.sh` keeps the Route 53 record current | The JSON API (`/api`, `/user`, `/message`, `/challenge`, `/duck_trade`, `/notes`, `/server`), Socket.IO (`/socket.io`) and uploaded files (for example `/user/profile_pictures/...`, `/user/project_images/...`) |

The instance can be stopped when idle; [what a stop does first](#4-systemd-gunicorn-service). The "server is sleeping" page (`ServerOffline.jsx`) starts it
through an API Gateway endpoint (`VITE_WAKEUP_API_URL`, with a built-in default), a third origin used
only for that.

Origin choice in the frontend:

- `deploy-frontend.yml` builds with `VITE_API_URL=https://api-blossom.benmega.com`. Unset (development)
  means the same origin, which is the Vite proxy.
- `getApiUrl()` in `frontend/src/utils/apiUrl.js` leaves absolute URLs alone, keeps `/static/...` and
  `/images/...` on the frontend origin and puts every other path on the API origin. The Socket.IO
  endpoint and the bookmarklet links use `getAbsoluteApiBaseUrl()`.
- nginx does not proxy `/static`, so a `/static/...` path built against the API origin is a 404.

Deep links: S3 cannot rewrite paths, so the CloudFront distribution maps 403 and 404 to `/index.html`
with status 200 (set on the distribution, not in this repo) and React Router takes over.

### Cookies and CSRF

The two hosts are subdomains of `benmega.com`, so SPA requests are same-site and carry cookies
(`withCredentials`).

- Session cookie: domain `.benmega.com`, `Secure`, `HttpOnly`, `SameSite=Lax`. `Lax` is enough because
  nothing is embedded cross-site; the CodeCombat/Ozaria bookmarklet opens `/challenge/submit` with
  `window.open`, a top-level GET, which `Lax` allows.
- CSRF is Flask-WTF's double submit. Every API response sets `csrf_token_v2` (domain `.benmega.com`,
  `Secure`, `SameSite=Lax`, deliberately not `HttpOnly`); the SPA reads it and sends it back as
  `X-CSRFToken` (`frontend/src/api/client.js`).
- `WTF_CSRF_SSL_STRICT` is off: Flask-WTF's strict check wants the `Referer` host to equal the request
  host, which cannot hold with the SPA and API on different hosts. The token, `SameSite=Lax` and the
  CORS allow-list remain.

### CORS

- `CORS_ORIGINS` defaults to `https://blossom.benmega.com` and the CloudFront domain
  (`DEFAULT_PROD_CORS_ORIGINS` in `config.py`). Socket.IO uses the same list.
- The CodeCombat and Ozaria origins (`BOOKMARKLET_ORIGINS`) are allowed on `/challenge/submit` only.
- `deploy.yml` does not write `CORS_ORIGINS` and rewrites `backend/.env` on every deploy, so a hand edit
  is lost; change the default list in `config.py`.
- nginx answers preflight itself and names only `https://blossom.benmega.com`. It also replaces
  Flask's `Access-Control-Allow-Origin` on every proxied response with that origin, so in production a
  browser accepts no other origin from the lists above. Serving the SPA from another host also means
  editing `infrastructure/nginx/api-blossom.benmega.com.conf`.

---

## 1. Directory Layout (EC2 Server, Backend Only)

```
~/classroom-chat/
├── venv/                  # Python virtualenv, at the project root
├── backend/
│   ├── main.py            # Entrypoint (gunicorn main:app)
│   ├── application/       # Flask app factory, routes
│   ├── requirements.txt
│   ├── migrations/        # Alembic (run by deploy.sh)
│   ├── tools/             # Manual maintenance scripts (deploy.sh runs none)
│   ├── .env               # Not committed; written by deploy.yml
│   └── instance/
│       ├── prod_users.db  # Production SQLite database
│       ├── app.log        # Application log, 10 MB per file, 5 old files kept
│       └── backups/       # Pre-deploy snapshots
├── userData/              # Uploaded files
└── deploy.sh
```

---

## 2. Environment Variables

`backend/.env` must exist on the server. It is never committed; `deploy.yml` rewrites it from GitHub
Secrets on every deploy and sets mode 600 (the gunicorn unit runs as the same account). A secret that
is unset or empty is left out, so the code default applies; an empty `SECRET_KEY` stops the deploy
before anything changes. `deploy.sh` aborts when the file is missing. `backend/.env.example` is the
template for development.

| Variable | Used by | Notes |
| :--- | :--- | :--- |
| `FLASK_ENV` | `config.py`, `__init__.py`, routes | `production` on EC2; only an explicit `development` or `testing` enables dev-only behaviour (`/dev-login`, `create_all`), unset or anything else is production |
| `SECRET_KEY` | `config.py` | Required in production; obvious placeholders are rejected; a production boot with fewer than 32 characters logs a warning |
| `DATABASE_URL` | `config.py` (production) | Default is `backend/instance/prod_users.db`; `deploy.yml` writes the same path |
| `DEV_DATABASE_URI` | `config.py` (development) | Optional dev override |
| `WEBHOOK_SECRET` | `routes/api_webhooks.py` | Webhook calls are rejected (and logged) while unset; a production boot without it logs a warning |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | `services/comment_generator.py` | Admin "Generate comment" button; answers 503 while the key is unset. Model defaults to `gpt-4o-mini` |
| `WEBHOOK_URL` | `infrastructure/lambda_transcriber/lambda_function.py` | Lambda environment, not the Flask app |
| `CORS_ORIGINS` | `config.py` (production) | Comma-separated. Not written by `deploy.yml`, so the code default applies. Localhost origins are defaults outside production only |
| `FRONTEND_URL` | `config.py`, `utilities/spa.py` | Public address of the React app, for links in emails and API responses. Default `https://blossom.benmega.com` in production, `http://localhost:5173` elsewhere; trailing slash ignored. Not written by `deploy.yml` |
| `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, `COGNITO_DOMAIN`, `COGNITO_REDIRECT_URI`, `COGNITO_REGION` | `config.py` | Parent sign-in; written by `deploy.yml`. Region defaults to `us-east-1` |
| `SOCKETIO_ASYNC_MODE` | `main.py`, `config.py` | Default `gevent`. `main.py` loads `.env` before deciding whether to monkey-patch, so both read the same value |
| `HOST`, `PORT`, `FLASK_DEBUG`, `FLASK_USE_RELOADER` | `main.py` (`python main.py` only); `__init__.py` also reads the last | Defaults 127.0.0.1 / 8000 / on / on |
| `RATELIMIT_STORAGE_URI` | `config.py` | Default `memory://` (per process; see [Single-process assumptions](#single-process-assumptions)) |
| `SCHEDULER_ENABLED` | `config.py`, `__init__.py` | Default on. `0`/`false`/`no` keeps this process from starting the scheduler |
| `SESSION_STALE_TIMEOUT_MINUTES` | `config.py`, `tasks.py` | Default 10. Minutes without a heartbeat before an open session is closed; a user with an open Socket.IO connection counts as active |
| `FIREBASE_SERVICE_ACCOUNT_B64` | `config.py`, `services/push.py` | [Push messages](backend_design.md#push-messages) to parents' phones; written by `deploy.yml`. The base64 of a service account's JSON key (`base64 -w0 key.json`), from the Firebase project that holds the Android app `com.benmega.classroomchat.parents`, with the Firebase Cloud Messaging API (V1) on. Unset, nothing is sent |
| `TRUSTED_PROXY_COUNT` | `config.py`, `__init__.py` | Proxies whose `X-Forwarded-*` headers are trusted (werkzeug `ProxyFix`). Default 1 in production (nginx), 0 elsewhere |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` | S3 clients (`models/note.py`, `helper_functions.py`, `user_routes.py`, `notes_routes.py`) | Optional; region defaults to `ap-southeast-1`. The key pair is written by `deploy.yml` |
| `S3_NOTES_BUCKET`, `S3_UPLOAD_BUCKET` | `config.py` | Notes images, project videos. Defaults are the production buckets |
| `AWS_SES_REGION`, `SES_SENDER_EMAIL`, `ADMIN_EMAIL_ADDRESS` | `config.py` | Defaults `ap-southeast-1` / `noreply@benmega.com` / unset (admin emails skipped) |
| `AWS_SES_ACCESS_KEY_ID`, `AWS_SES_SECRET_ACCESS_KEY` | `services/email_service.py` | Dedicated SES credentials; otherwise the default AWS credentials |
| `EC2_INSTANCE_ID`, `AWS_REGION_FALLBACK`, `CLOUDWATCH_PUBLISH_INTERVAL_SECONDS` | `config.py`, `routes/session_routes.py` | Heartbeat metric. Instance id and region used when the instance metadata service does not answer (production instance, `ap-southeast-1`); publish interval, default 60 |
| `PROFILE_BASE_URL` | `tools/profile_urls.py` | QR-code tools only; default `https://blossom.benmega.com` |

---

## 3. One-Time Server Setup

Run once after provisioning a new EC2 instance. Before the first deploy the host also needs:

- nginx, with a Let's Encrypt certificate for `api-blossom.benmega.com`; the config includes
  certbot's TLS files
- the `sqlite3` command, which `deploy.sh` calls
- the AWS CLI at `/usr/local/bin/aws`, allowed to change the Route 53 record and health check
- `sudo` without a password prompt, since the deploy runs unattended over SSH

```bash
# 1. Clone the repo
git clone <repo-url> ~/classroom-chat
cd ~/classroom-chat
git checkout deploy

# 2. Create the virtualenv and install deps
python3 -m venv venv
venv/bin/pip install -r backend/requirements.txt

# 3. Optional: swap file on a low-RAM instance
sudo fallocate -l 1G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# 4. Create backend/.env from the template. The example defaults to FLASK_ENV=development:
#    set FLASK_ENV=production and real values. deploy.yml overwrites this file on every deploy.
cp backend/.env.example backend/.env
nano backend/.env

# 5. Nothing to do for the database: the first deploy.sh run creates the schema from the
#    models and stamps it to head (section 8). `flask db upgrade` alone cannot build a
#    schema from an empty database.
```

The gunicorn unit (section 4) is installed by every deploy; enable it once with
`sudo systemctl enable gunicorn-benmega`.

---

## 4. Systemd: Gunicorn Service

Unit: `/etc/systemd/system/gunicorn-benmega.service`. Its source is
[`infrastructure/ec2/gunicorn-benmega.service`](../infrastructure/ec2/gunicorn-benmega.service): every
deploy copies it there and runs `systemctl daemon-reload` before the restart, so edit the repo file,
not the host copy.

- `User=ubuntu`, `WorkingDirectory=/home/ubuntu/classroom-chat/backend` (so gunicorn finds `main.py`
  and `application/`), `Restart=always`.
- `ExecStart`: the root `venv`'s gunicorn with
  `-k geventwebsocket.gunicorn.workers.GeventWebSocketWorker -w 1 -b 127.0.0.1:8000 main:app --timeout 300`.
  The gevent-websocket worker class is required for Socket.IO.
- It binds `127.0.0.1:8000`: only nginx on the same host reaches gunicorn.
- Every requested stop, restarts and shutdowns of the instance included, first runs `flask --app main push-flush`
  (`ExecStop`), which sends the news still waiting and, if it sent any, waits 45 s. `After=network.target
  nginx.service` makes systemd stop this unit before nginx, so the phones can still fetch. The command
  has to fit in systemd's default stop timeout of 90 s. After a crash, when systemd sets no `$MAINPID`,
  it is skipped so that the restart does not wait. The news is then still in the database, as after a
  hard stop, and goes out when the app runs again.

### Single-process assumptions

The app runs as one gunicorn worker (`-w 1`). Several pieces of state live in that process's memory, so
a second worker (or any other long-running process that loads the app) does not fail loudly, it gives
wrong answers:

| State | Where | With more than one process |
| :--- | :--- | :--- |
| Rate limiter | `limiter` in `extensions.py`; storage `RATELIMIT_STORAGE_URI`, default `memory://` | Each worker counts separately, so every limit is multiplied by the worker count. Sharing counters needs a shared store such as Redis, which is not installed or provisioned. |
| Socket.IO presence and rooms | `_active_sessions` in `socket_events.py`; `socketio.init_app` has no `message_queue` | Presence, "first connection" detection and broadcasts only see clients on the same worker. |
| Scheduler | APScheduler jobs `session_cleanup` and `news_push` (`tasks.py`), started by `create_app` | Every process that runs `create_app` starts its own scheduler. The cleanup spares only users whose socket is open in its own process (`connected_user_ids()`), so elsewhere it treats them as disconnected. Two news pushes can send the same news twice. |
| Heartbeat CloudWatch metric | `heartbeat` in `routes/session_routes.py` | Published synchronously by a heartbeat of a user with an open session, at most once per `CLOUDWATCH_PUBLISH_INTERVAL_SECONDS` per process, so each worker adds its own datapoints. The instance id and region come from IMDSv2, else the fallbacks in section 2. |

Rate limits are keyed by user id for logged-in requests and by client address otherwise. Login, the
two-factor code step, signup, the Cognito routes and the two parent device token routes are
keyed by address even with a session; the two-factor step and the device token routes each have a second limit of their own.

Only the scheduler has an off switch. With more than one worker, start it in exactly one and set
`SCHEDULER_ENABLED=0` in the others. By default it starts in every process that loads the app, except:

- under pytest (`TESTING`)
- `flask` commands other than `flask run` (`seed`, `shell`, `two-factor-reset`, `push-flush`, `db ...`) and the
  scripts in `backend/scripts`, `backend/tools` and `backend/reports`
- outside production, a process that is not the child of the Werkzeug reloader, unless
  `FLASK_USE_RELOADER=False`. `python main.py` starts such a child; a plain `flask run` does not
- any process with `SCHEDULER_ENABLED=0` (`deploy.sh` sets it for its own database commands)

Running several workers or hosts also needs the rate limiter on a shared store and a Socket.IO
`message_queue` with presence moved out of `_active_sessions`.

At start-up the app fails to boot, instead of coming up half working, when Socket.IO or the scheduler
cannot be initialised (for example a mistyped `SOCKETIO_ASYNC_MODE`); the traceback is in the log.
Under pytest the failure is only logged.

### SQLite runtime settings

`application/extensions.py` registers a SQLAlchemy `connect` listener on the `Engine` class (so it
reaches every engine, Alembic's and the tests' included) that applies `SQLITE_PRAGMAS` to every new
SQLite connection, in this order:

| Pragma | Value | Why |
| :--- | :--- | :--- |
| `busy_timeout` | `2000` | SQLite waits for a lock in C, which cannot yield to gevent, so while one request waits the single worker stands still. pysqlite's default is 5 s. First, so the journal-mode switch waits instead of failing at once. |
| `journal_mode` | `WAL` | Readers and the writer do not block each other. Stored in the database file; an in-memory database answers `memory`, which is fine. |
| `synchronous` | `NORMAL` | The usual WAL companion: a commit does not wait for the disk. A power cut can lose the last commits but cannot corrupt the file. |

`foreign_keys` is not set, so SQLite does not enforce foreign keys. A pragma that fails (for example
the journal-mode switch while another process holds the file open) is logged as a warning and does not
stop the connection; the next connection tries again.

Keep write transactions short: a long-running step (a subprocess, a streamed response) must not sit
inside one, because it stalls the whole worker.

WAL adds `prod_users.db-wal` and `prod_users.db-shm` next to the database; they are part of it while
the service runs. Do not back up by copying `prod_users.db` alone: use the SQLite online backup API
(as `deploy.sh` does) or `sqlite3 prod_users.db ".backup 'copy.db'"`. To replace the database file,
stop the service and delete both extra files first (`deploy.sh`'s rollback does exactly that).

---

## 5. Nginx (Backend API Proxy)

nginx only proxies the API: TLS termination for `api-blossom.benmega.com`, then gunicorn. The config is
[`infrastructure/nginx/api-blossom.benmega.com.conf`](../infrastructure/nginx/api-blossom.benmega.com.conf).
Every deploy copies it to `/etc/nginx/sites-available/benmega`, links it into `sites-enabled` if
needed, runs `nginx -t` and reloads nginx, so edit the repo file, not the server copy. A config that fails
`nginx -t` is replaced by the previous file and the deploy rolls back. It covers:

- HTTP to HTTPS redirect and TLS (Let's Encrypt certificate)
- Security headers (HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`)
- CORS preflight: `OPTIONS` to the API routes is answered by nginx, ahead of Flask
- Proxying of the API prefixes (`api`, `user`, `message`, `challenge`, `duck_trade`, `notes`, `server`)
  to `127.0.0.1:8000` with 600 s read/send timeouts and a 26 MB request body limit. Flask caps bodies at
  25 MB (`MAX_CONTENT_LENGTH`) except `user.new_project`, `user.edit_project` and
  `submission.submit_work` for a logged-in caller, which allow 2 GB (`LARGE_UPLOAD_ENDPOINTS` in
  `config.py`; a submission that is not a video stops at 20 MB). Those three URLs have their own nginx location with the 2 GB limit and
  `proxy_request_buffering off`, so an anonymous request is refused by Flask without nginx spooling it
  to disk.
- `/socket.io` proxying with the `Upgrade` headers and a 120 s read timeout

`/dev-login` is deliberately not proxied; it is disabled in production. A new top-level URL prefix in
the Flask app must be added to the nginx regex; `backend/tests/test_deploy_files.py` fails when the
two lists differ.

The SPA is never served from this host: CloudFront terminates TLS for `blossom.benmega.com`, and hard
refreshes work because of the mapping under [Origins](#origins). A host deployed with an older
`deploy.sh` may still have a `blossom-frontend` site enabled; it is unmanaged, so remove it once by
hand:

```bash
sudo rm -f /etc/nginx/sites-enabled/blossom-frontend /etc/nginx/sites-available/blossom-frontend
sudo systemctl reload nginx
```

---

## 6. CI/CD (GitHub Actions)

- `deploy-frontend.yml`: on push to `deploy` (and manually), after the test and lint gates. Builds the
  SPA with `VITE_API_URL` and `VITE_WAKEUP_API_URL`, uploads it to the S3 bucket (`index.html` last,
  with `Cache-Control: no-cache`), invalidates CloudFront and only then deletes the previous build's
  files, which a not-yet-invalidated `index.html` still loads. The only place the production frontend is built. Runs queue behind an
  in-flight run (`concurrency`) instead of cancelling it.
- `deploy.yml`: on push to `deploy`, after the test and lint gates. SSHes into EC2, writes
  `backend/.env` from GitHub Secrets, then runs `deploy.sh` (section 8). Serialised, so two deploys
  never run `deploy.sh` at once. It deploys the commit its gates tested, and stops if `deploy` has
  moved on since. Secrets reach the server through the SSH action's `envs`, never spliced into the
  script.
- `tests.yml`, `lint.yml` and `pip-audit.yml`: the first two are the gates of both deploy workflows,
  and no deploy waits for `pip-audit.yml`. What each runs:
  [testing_and_qa.md](testing_and_qa.md#ci).
- `.github/dependabot.yml`: weekly update PRs for `backend/`, `.github/scripts/` and the transcriber
  Lambda (pip), the Lambda image (docker), `frontend/` (npm) and the workflows. Minor and patch updates
  are grouped for `backend/`, `frontend/` and the workflows.
- `ai-coder.yml`: runs when the repository owner puts the `ai-plan` (plan, then code) or `ai-draft` (code
  directly) label on an issue or PR; do not add those labels casually. The `code` job holds a
  read-only token; `analyze` can comment and edit labels. `code` exports its changes as one patch
  without `.github/`, and `publish` applies it to a fresh checkout (refusing `.git` paths and `.github/`
  changes) and pushes to the PR branch, or opens a PR titled `AI Draft: ...` that is not marked as a
  draft, with the personal access token. An agent step that fails or times out still has its changes
  published (a new PR says the run did not finish). The agent's tests run with the runner's privileges, so
  agent-written code can read `OPENAI_API_KEY` and that job's read-only token (never the personal
  access token): the owner-only trigger is the protection, and the OpenAI key needs a spending limit.

GitHub Secrets used: `EC2_USERNAME`, `EC2_SSH_KEY`, `SECRET_KEY`, `ADMIN_USERNAME` and `ADMIN_PASSWORD`
(written to `.env` but not read by the app; kept so a rollback to a commit that requires them can
boot), `WEBHOOK_SECRET`, `OPENAI_API_KEY`, the `COGNITO_*` values, `AWS_ACCESS_KEY_ID` and
`AWS_SECRET_ACCESS_KEY` (also used for the S3 sync), the `AWS_SES_*`, `SES_SENDER_EMAIL` and
`ADMIN_EMAIL_ADDRESS` values, `FIREBASE_SERVICE_ACCOUNT_B64`, and `MY_WORKFLOW_TOKEN` (personal access token, `ai-coder.yml`).

---

## 7. Route 53 Health Check

A Route 53 failover record for `api-blossom.benmega.com` and its health check (path `/server/health`)
both point at the instance's public IP. The instance has a dynamic IP (no Elastic IP), and
`infrastructure/update-dns.sh` re-points the record and the health check at the current IP; `deploy.sh`
runs it on every deploy. A failed update neither stops nor undoes the release: `deploy.sh` finishes it
and then exits non-zero. After a restart that changes the IP, the check fails until the script runs
again. An Elastic IP would remove this at extra cost.

`/server/health` is also the gate at the end of `deploy.sh`. It opens its own connection and runs two
checks, answering `200` with the checks or `503` naming the failed ones:

| Check | Passes when | Fails when |
| :--- | :--- | :--- |
| `database` | `SELECT 1` succeeds | the connection or query fails (the error goes to the log, not the response) |
| `migrations` | the revision in `alembic_version` is the head of `backend/migrations` (head read once per process) | the revision differs, the table is empty, or the scripts cannot be read. A database with no `alembic_version` table (one `create_all` built: development, tests) passes outside production and fails in production, where `deploy.sh` always stamps the schema. |

`deploy.sh` asks over plain HTTP, so it sends the `X-Forwarded-Proto: https` that nginx adds to an HTTPS
request. Without that header Flask-Talisman answers `302` to HTTPS in production before any check runs,
and `curl -f` counts a redirect as success. To see the checks on the server:

```bash
curl -H 'X-Forwarded-Proto: https' http://127.0.0.1:8000/server/health
```

It does not probe the scheduler or sockets and costs two or three small queries. `/server/live` has no
database access (always `200 SystemHealthy` while the process serves requests); point Route 53 at it if
a database problem should not mark the host unhealthy in DNS. Neither route is rate limited.

---

## 8. Database Migrations

Alembic (Flask-Migrate) is the only supported way to change the schema. Migrations live in
`backend/migrations/versions/` as one linear history with a single head; `tests.yml` fails on more than
one. Raw `sqlite3` scripts and one-off migration runners are not used; do not bring them back.

### Production upgrade sequence

`deploy.sh` is the only upgrade path for production; `deploy.yml` runs it on every push to `deploy`,
after moving the code to `origin/deploy` itself so that the script that runs is the one just pushed.
Before the database section it installs the requirements, installs the nginx config (section 5) and
runs `update-dns.sh` (section 7). The database section runs from `backend/` with
`FLASK_ENV=production` and `SCHEDULER_ENABLED=0`, in this order. A failure in steps 2 to 7 ends the
block and rolls the deploy back, so the service is never restarted on a schema that does not match the
code.

1. Backup: online SQLite backup of `prod_users.db` (plain copy as fallback) to
   `backend/instance/backups/pre_deploy_<timestamp>.db`. The online backup includes what is still in
   the WAL file; the plain copy can miss it. Rollback restores this file.
2. Heal `last_daily_duck`: an inline `sqlite3` snippet that repairs integer values in
   `users.last_daily_duck`, run before the app is imported.
3. Bootstrap check: with no `alembic_version` table this is a fresh install, so `db.create_all()` builds
   the schema from the models and the database is stamped to `head`. Otherwise Alembic owns the schema
   and `create_all` is not called.
4. Dangling-stamp purge: if `flask db current` fails because `alembic_version` names a revision that no
   longer exists, `flask db stamp base --purge` clears the stamp. Any other failure of that command
   ends the block and rolls the deploy back.
5. `flask db upgrade`, then `flask db check`, which exits non-zero when Alembic still finds a
   difference between the models and the migrated database. That triggers the rollback before the
   service restarts, so a model change without its migration never reaches the running service.
6. `flask seed`: data backed by files in the repo. A section that fails is rolled back and reported,
   the others still run, and the command then exits non-zero, which rolls the deploy back. So does a
   challenge row that cannot be read. What it writes, skips and overwrites:
   [Seeding the database](DEVELOPER_GUIDE.md#seeding-the-database).
7. Admin role: `sqlite3 ... UPDATE users SET role='admin' WHERE LOWER(username)='ben'`.

Then the unit is installed, the service restarts and the health check runs: up to 20 attempts, 3 s
apart, with the last response printed before a rollback. Section 7 says what this check can catch.

A failure in steps 2 to 7, in `nginx -t`, in the unit install, in the service restart or in the health
check rolls back: it stops the service,
resets the code to the previous commit, restores the step 1 backup if this deploy got as far as making
one (deleting the `-wal` and `-shm` files first), reinstalls the previous requirements and unit, and
restarts the service. An nginx config that passed `nginx -t` stays in place. A failure elsewhere, such as in
`pip install`, the nginx reload or the backup, stops the script with no rollback: the new code stays on
disk under the still-running service.

The reserved `global` and `archive` classrooms are not a deploy step: `seed_global_data()` in
`application/__init__.py` creates them (with the default store items and project templates) whenever
the app starts, except under `flask db`, so `flask seed` creates them too.

The bootstrap in step 3 exists because the root revision (`3a10e78a7fd0`) is an empty placeholder: the
history upgrades an existing schema and cannot build one (`flask db upgrade` on a blank database fails
with `NoSuchTableError: users`).

### Rules

- Change the schema only with Alembic: change the models, run `flask db migrate -m "..."`, review the
  generated file and commit it with the model change. Run `flask db heads` before pushing; there must be
  one head. `backend/scripts/lint_migrations.py`, run by `tests.yml` and `scripts/preflight.ps1`,
  lints migrations for idempotency: a batch add or drop in `upgrade()` sits inside an `if`, or carries
  `# lint: guarded` when it is guarded another way.
- `backend/tests/test_schema.py` fails when a model changes without a migration. It upgrades a legacy
  schema (`backend/tests/schemas/legacy_b2fd06ed54ab.sql`, no rows) to head and compares it with the
  models, checks that a database built from the models and stamped needs no migration, and that there is
  one head. The comparison includes CHECK constraints and the `WHERE` clause of partial indexes, which
  Alembic's autogenerate skips. It does not compare column types or server defaults; the `flask db check`
  that `tests.yml` runs on the same upgraded schema compares the types.
- No raw-SQL or one-off database scripts (ad hoc `sqlite3` files, `ALTER TABLE` snippets). Steps 2 and
  7 are the only raw SQL writes in `deploy.sh`; do not add more.
- A one-time data fix is an Alembic data migration. Data every install needs is an idempotent upsert in
  `flask seed` (runs on every deploy).
- `db.create_all()` never alters existing tables, so never rely on it for schema changes. The app factory
  calls it only outside production; `deploy.sh` uses it once to bootstrap a new database before
  stamping. A new model table needs a `create_table` migration like any other change.
- Schema drift is logged at start-up (`application/utilities/schema_check.py`). Development gets the
  full report. Production gets one line (`log_schema_drift_summary`: difference count, Alembic revision,
  the first ten differences, and `flask db check` to list all). It only reads the schema, never raises
  and never blocks the start.

### Development databases

A development database is normally built by `create_all`, which never alters an existing table, so
after a pull that changes the models the next start logs the drift report. Commands run from `backend/`
with `FLASK_APP=main.py`:

- Built by `create_all` (no Alembic revision): delete the file and the next start builds a new one. To
  keep its data, `flask db stamp <revision>` (the head when it was built, from `flask db heads` at that
  commit; `5c02b3fd911f` just before the October 2026 constraint migrations), then `flask db upgrade`.
  Upgrading without the stamp replays the whole history against an existing schema and fails
  part-way; `flask db migrate` refuses a database not at head.
- Stamped: run `flask db upgrade`.

Only your own model change needs a new migration. The database must be at head first (`flask db stamp
head` for one that `create_all` built from the code you started from). Then:

```bash
flask db migrate -m "describe the change"
flask db upgrade
```

`flask seed` reports rows the database rejected when its schema is older than the models; apply the
steps above and seed again.

---

## 9. AWS Stacks and Lambdas

Region `ap-southeast-1`. The AWS CLI needs credentials with rights over each resource below.

- SES sender: `infrastructure/ses.yml` (IAM user and access key; the domain is verified in SES beforehand).
  `sam deploy --template-file infrastructure/ses.yml` reads `infrastructure/samconfig.toml`, next to the template. The stack outputs
  become the `AWS_SES_ACCESS_KEY_ID` and `AWS_SES_SECRET_ACCESS_KEY` GitHub secrets.
- Cognito: `infrastructure/cognito.yml` (parent sign-in). Deploy with
  `aws cloudformation deploy --template-file infrastructure/cognito.yml --stack-name <name> --parameter-overrides DomainPrefix=<unique> CallbackUrl=<url>`.
  The outputs give `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` and `COGNITO_DOMAIN`. The client secret is not an output:
  `aws cognito-idp describe-user-pool-client --user-pool-id <pool> --client-id <client> --query UserPoolClient.ClientSecret --output text`
  gives the `COGNITO_CLIENT_SECRET` secret. Set the `COGNITO_REGION` secret to the pool's region,
  because the app defaults to `us-east-1`.
  The pool holds the parent accounts, so it has deletion protection and outlives a deleted stack. A new
  `EnvironmentName` renames the pool and its client in place.
- Transcriber: `infrastructure/lambda_transcriber` is a container image. Build it, push it to an ECR repository,
  then `aws lambda update-function-code --function-name <name> --image-uri <image>`. The function is triggered by an
  S3 upload event, reads `project_id` from the object metadata and needs the `WEBHOOK_URL` and `WEBHOOK_SECRET`
  environment values (the secret matches the app's `WEBHOOK_SECRET`). It sends the object's key and ETag with the
  transcript, so that the app drops the transcript of a video that has since been replaced; an image built
  without them has every transcript accepted.
- Mail forwarder: `infrastructure/ses_forwarder/lambda_function.py`. The SES receipt rule is not in `ses.yml`:
  create a rule in the receipt rule set (`inbound-benmega`, rule `forward`) for the addresses to forward, with one
  action, store in an S3 bucket that expires objects after one day. The bucket's object-created event triggers the
  function. Deploy a change by zipping the file and running
  `aws lambda update-function-code --function-name ses_forwarder --zip-file fileb://function.zip`. While SES is in
  sandbox, the destination address must be verified. The From and destination addresses are
  constants in the file. A message over 10 MB, or one SES rejects, is not forwarded: a notice gives its
  S3 location, so fetch it before it expires.
