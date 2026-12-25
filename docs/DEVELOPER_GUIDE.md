# Developer Guide

First-time setup and running the app are in [../README.md](../README.md#setup). The repository layout is in the README; backend and frontend design in [backend_design.md](backend_design.md) and [frontend_design.md](frontend_design.md). This page covers what keeps a checkout in line with CI, and what surprises people.

## Setup that matches CI

- Backend: Python 3.11 (`.python-version`), `pip install -r requirements-dev.txt` from `backend/`. Ruff and mypy are pinned in `requirements-lint.txt`.
- Frontend: Node 22 (`frontend/.nvmrc`; `package.json` also accepts 20.19+), then `npm ci` from `frontend/`. `npm ci` installs exactly what the lockfile pins; use `npm install` only to change dependencies.
- Before a PR, on Windows: `powershell scripts/preflight.ps1`. [testing_and_qa.md](testing_and_qa.md#commands) says what it runs, how that differs from CI, and the single commands.

## Git hooks

Once per clone: `git config core.hooksPath scripts/hooks`, which is all that `scripts/install-hooks.ps1` does. The setting is in the shared repository config, so it covers every worktree of the clone and picks up later hook changes.

The tracked `pre-push` hook runs Ruff (`backend/`), mypy and ESLint (`frontend/`), the Ruff and ESLint checks of `lint.yml` plus mypy from `tests.yml`. It needs `ruff` and `python` with the backend dev requirements on `PATH`, and `npm ci` done. `git push --no-verify` skips it.

## Branching

- Cut a feature branch from `main` and open a PR against `main`; reference its issue with `Fixes #<number>`. Bugs are tracked in GitHub Issues and handled with `gh` ([issue_resolver_guide.md](issue_resolver_guide.md), which also covers the agent workflows).
- `tests.yml` and `lint.yml` run on every PR and on pushes to `main`.
- To release, push `main` to `deploy`. That runs `deploy.yml` (EC2) and `deploy-frontend.yml` (S3 and CloudFront), each gated on `tests.yml` and `lint.yml`.
- Dependabot opens weekly dependency PRs (`.github/dependabot.yml`).

## Things that surprise people

- One process: the rate limiter, Socket.IO presence (`_active_sessions`) and the APScheduler cleanup job keep state in process memory, so production runs `gunicorn -w 1`. See [Single-process assumptions](infrastructure_and_devops.md#single-process-assumptions) before adding workers; `SCHEDULER_ENABLED=0` stops a process from starting the scheduler.
- Schema: outside production the app calls `db.create_all()` at startup (not for `flask db` commands); production is migration-only (`flask db upgrade` in `deploy.sh`). Make schema changes as Alembic migrations anyway.
- Rate limiting is off in `TestingConfig`. CSRF is `flask-wtf` with a double-submit cookie, `csrf_token_v2`.
- Chat messages are sent through the Socket.IO `send_message` event, so put validation in `handle_send_message` (`application/socket_events.py`), not in an HTTP route. See [Sockets](backend_design.md#sockets).
- Flask does not serve the UI in development. `application/utilities/spa.py` (`serve_spa_index`) renders `frontend/dist/index.html` when a build exists there; otherwise it returns a JSON 404 pointing at the Vite server on port 5173. The deployed SPA is built and hosted by `deploy-frontend.yml`; `deploy.sh` does not build it. `backend/application/templates/dev_login.html` is the only Jinja template.
- `/dev-login` (also `/api/dev-login`) is registered only when `FLASK_ENV` is `development` or `testing` (unset counts as production) and answers only to this machine: anyone else gets a 403, also through Vite. Flask sees every proxied request come from loopback, so each proxy entry in `vite.config.js` needs `xfwd`, which passes on the caller's address for the route to check.
- Images: `frontend/public/static/images` is the SPA's copy of the default avatar and placeholder, `frontend/static/images` the backend's. Keep both small.
- Admin has two surfaces: the hand-built pages in `src/pages/Admin/` and a `react-admin` panel (`src/admin/AdminPanel.jsx`, at `/admin/advanced-crud`) backed by `routes/admin/crud_routes.py`. Grow the `routes/admin/` split for new admin features rather than one large file.
- Easter eggs are deliberate (for example the duck quack sound in `useLayout.js`). Read [../PERSONALITY_GUIDE.md](../PERSONALITY_GUIDE.md) before removing one.

## Seeding the database

`flask seed` (from `backend/`, `FLASK_APP=main.py`) loads the data kept in version-controlled files. `deploy.sh` runs it on every deploy, so it must be safe to repeat. The CSV files are in `backend/instance/migration/`.

- Insert-only: courses (`courses_seed.csv`), achievements (`achievements_seed.csv`), course instances (`course_instances_seed.csv`), challenges (`level_seed_data.csv`, matched by slug) and standard project templates (`application/commands/projects_data.py`, matched by name) are created when missing and not overwritten afterwards, so edits made in the admin UI survive every deploy.
- `flask seed --overwrite`: makes the files the source of truth again. It rewrites existing challenges (name, domain, difficulty, value, description, course) and project templates (chapter, description), discarding admin-UI edits to those fields. It never deletes rows, and `deploy.sh` never passes it. It does not touch courses, achievements, course instances, the 3D modeling track or the student tests, which follow their own rules.
- 3D modeling track (`application/commands/three_d_data.py`): every seed resets course names and domain, challenge domain, course and sequence, and template chapter, challenge link and project type. Descriptions, goals, concepts and template difficulty are filled only when blank, except that a submit goal the seed wrote earlier gets its current wording. Challenges are also matched by name, so the next seed turns a 3D slug changed in the admin UI back into the file's.
- Student tests (`application/commands/quiz_data/*.json`): content follows the files, and a question dropped from a file is deleted. The admin settings of an existing test are kept. See [student_tests.md](student_tests.md#9-seed-data).
- Skipped with a message, exit code still 0: a missing CSV file, a course instance whose classroom or course does not exist, a challenge row that repeats a slug (the first row is used) and a row the database rejects because its schema is older than the models ([development databases](infrastructure_and_devops.md#development-databases)).
- Non-zero exit: a challenge row that cannot be read, such as too few cells or a value that is not a number, is skipped and the rest of the file is seeded. A section that fails is rolled back and reported, and the others still run.
- Renaming a challenge slug in the admin UI moves the completion logs, project templates and level games that use the old slug in the same transaction. It is refused with `409` when another challenge already has the slug, ignoring case and reading dashes as spaces, or when a student already has a log under both slugs for the same course instance. The CSV is not edited: if it still lists the old slug, the next `flask seed` adds a challenge with that slug again. Change the slug in the CSV in the same commit.

## Troubleshooting

- The backend listens on 127.0.0.1:8000 (`HOST` and `PORT` override them; `HOST=0.0.0.0` opens the dev API, which runs with CSRF off, to the LAN); the Vite dev server is on 5173 and proxies the API and Socket.IO to the backend (`VITE_DEV_API`).
- Browser CORS errors in development: the dev config allows only `localhost` and `127.0.0.1` on ports 5173-5175, 4173 and 8000 (`DEFAULT_DEV_CORS_ORIGINS` in `config.py`). `npm run dev -- --host`, which `run_dev.ps1 -Lan` uses, opens the app and the API to the LAN; only Socket.IO refuses a LAN address, so chat does not connect there. A development server is not protected against the people on its network: open it only on one you trust.
- An unset `FLASK_ENV` is production. Without a `SECRET_KEY`, development makes a random one on its first start and keeps it in `backend/instance/dev_secret_key`, which git ignores; production refuses to start without a real value. `deploy.yml` writes the server's `backend/.env` (with `FLASK_ENV=production`) from GitHub Secrets. A `.env` copied from `backend/.env.example` for a server needs `FLASK_ENV=production`. Parent sign-in needs the `COGNITO_*` variables; the rest of the app does not.
- Windows: `.\run_dev.ps1` opens both servers in separate windows, activating `backend/.venv` or `backend/venv` if present. Both answer only to this machine. `.\run_dev.ps1 -Lan` starts Vite with `--host`, which opens the app and the dev API to your network, for example to try the app on a phone: use it only on a network you trust.
