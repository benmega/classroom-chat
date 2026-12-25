# Classroom Chat

A gamified learning platform for a coding classroom. Students earn Ducks, a virtual currency, for completing CodeCombat and Ozaria levels, chat with their class in real time, build a profile and project portfolio, and spend what they earn in a shop. Teachers run it from an admin area; parents sign in to follow their child's progress.

Why Bit Shift makes students do binary sums is in [docs/EDUCATIONAL_DESIGN.md](docs/EDUCATIONAL_DESIGN.md). The app is playful on purpose: read [PERSONALITY_GUIDE.md](PERSONALITY_GUIDE.md) before removing anything that looks like an Easter egg.

## What it does

- **Chat**: one feed over Socket.IO, screened against an admin-managed banned-word list. Students post to their own classrooms or to whoever is online; admins can also target individual students.
- **Ducks**: a student claims a level by sending its CodeCombat or Ozaria URL to `/challenge/submit`, from the app or from a bookmarklet on those sites that the "Auto Challenge Claimer" perk unlocks. The level is logged and pays Ducks, scaled by an admin-set multiplier. The first login of the day pays one more Duck, or two for a student whose username ends in a number and whose password has at least 8 characters. The "Permanent Double Duck" perk doubles daily, challenge and approved-project Ducks, but not those from achievements or tests.
- **Bit Shift**: a student turns some Ducks into binary "bit" and "byte" ducks and submits it as a trade; an admin approves (which deducts the Ducks) or rejects it.
- **Shop**: Packets, earned from reviewed projects or granted by an admin, buy perks (chat colour, profile border, wallpaper, auto bitshift, auto challenge claimer, double Ducks).
- **Progress**: achievement badges, course certificates submitted by URL and reviewed by an admin, a zoomable skill tree per course track with a per-course level breakdown, a contribution graph on the profile, and multiple-choice [student tests](docs/student_tests.md) at `/tests`.
- **Profiles and projects**: public profiles, skills, and projects with code or 3D files and an optional video (stored in S3, transcribed by [a Lambda](infrastructure/lambda_transcriber/)). Admins assign standard project templates to students.
- **Classrooms**: students join with a code (attempts are rate-limited and logged), ask an admin to approve a course instance the system does not recognise, and send homework files to an inbox (`/api/submissions`). An admin can switch a class into "sandbox" mode, a list of games, or set a classroom device up as a kiosk (`/admin/classes/:classId/kiosk`) where students photograph handwritten notes.
- **Parents**: sign in through AWS Cognito, link to a child with a connection code, see progress reports.
- **Observers**: a read-only role that sees every student's report card from `/observer/dashboard`, but cannot chat, take tests, create projects or earn Ducks. Admins create parent and observer accounts from the Users page.
- **Admin**: dashboard, users, classes, review queues, the Duck and Packet transaction log, and a generic CRUD panel (react-admin) at `/admin/advanced-crud`. Admins sign in with a password and a code from an authenticator app. On To Review, "Generate comment" drafts a parent-facing project comment with OpenAI (`OPENAI_API_KEY`) and returns it unsaved; its instructions are edited at `/admin/advanced`.

## Stack

- Backend: Flask 3.1 with SQLAlchemy 2 on SQLite, Flask-SocketIO on gevent, Flask-Migrate (Alembic), Flask-Limiter, Flask-WTF (CSRF), APScheduler.
- Frontend: React 19, Vite, React Router 7, Zustand, Axios, socket.io-client, react-admin.
- Hosting: S3 and CloudFront for the built frontend, EC2 with nginx and gunicorn for the API, Cognito for parent accounts, SES for email, OpenAI for comment drafts. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Setup

You need Python 3.11 (what CI uses) and Node.js 20.19+ or 22.12+. There is no database server to install.

```bash
cd backend
python -m venv venv
source venv/bin/activate                  # Windows PowerShell: .\venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt       # runtime + test and lint tools
cp .env.example .env                      # the defaults are fine for development

cd ../frontend
npm ci

cd ..
git config core.hooksPath scripts/hooks   # once per clone: the pre-push lint hook
```

The scripts that make QR codes, student cards and screenshots also need `pip install -r requirements-tools.txt`, and the screenshot ones `playwright install chromium`. An unset `FLASK_ENV` counts as production, so local runs need `FLASK_ENV=development`, which the `.env` template sets. In production the backend refuses to start without a real `SECRET_KEY`; every variable is explained in [backend/.env.example](backend/.env.example) and [frontend/.env.example](frontend/.env.example).

## Run

```bash
# Terminal 1, from backend/ with the venv active (port 8000, or PORT)
python main.py

# Terminal 2, from frontend/
npm run dev
```

Open http://localhost:5173. Vite proxies the API and Socket.IO paths to port 8000 (`VITE_DEV_API` changes the target). Use `python main.py`, not `flask run`: Socket.IO needs `socketio.run`. On Windows, `.\run_dev.ps1` in the repository root opens both servers; with `-Lan` it also opens the app to your network, so use that only on one you trust.

The first start creates `backend/instance/dev_users.db` and the reserved classrooms, shop items and project templates. To get something to sign in with and to play with, run these from `backend/`:

```bash
python scripts/seed_e2e_users.py     # admin ben, student blossomstudent01, parent test_parent (passwords are in the script)
FLASK_APP=main.py flask seed         # PowerShell: $env:FLASK_APP = "main.py"; flask seed
```

`flask seed` loads the courses, achievements and challenges from `backend/instance/migration/*.csv`, plus the standard project templates, the 3D track and the shipped student tests. CodeCombat and Ozaria levels are only recognised once they are in the database. On a new database it skips every course instance in the CSV, because their classrooms do not exist there. `http://localhost:8000/dev-login?role=admin` (or `student`, `parent`) logs in as one of the seeded accounts without a password. It never exists in production. Use it for `ben`, because an admin's first password login asks for an authenticator app.

## Tests

```bash
# backend/
python -m pytest
python -m mypy .

# frontend/
npm run test                 # Vitest; add `-- --coverage` to enforce the thresholds in vite.config.js
npm run lint
npx playwright install       # first time only
npm run test:e2e             # Playwright starts both servers; seed the users first (see Run)
```

Lint the backend with `ruff check .` from `backend/`. [docs/testing_and_qa.md](docs/testing_and_qa.md) has the layout and what CI runs; [docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md) has the pre-push hook.

## Layout

| Path | Contents |
| --- | --- |
| `backend/application/` | The Flask app: `models/`, `routes/` (admin routes in `routes/admin/`), `services/`, `utilities/`, `decorators/`, `commands/` (`flask seed`), `socket_events.py`, `tasks.py`, `config.py` |
| `backend/` (rest) | `main.py` entry point, `migrations/` (Alembic), `tests/`, `tools/` and `scripts/` (maintenance and check scripts), `instance/` (SQLite databases, `app.log` and seed CSVs) |
| `frontend/src/` | The React app: `pages/`, `components/`, `hooks/`, `store/`, `api/`, `admin/` (react-admin panel), `utils/` |
| `frontend/` (rest) | `public/` (shipped in the build), `static/` (what Flask serves in development), `tests-e2e/` (Playwright) |
| `infrastructure/` | nginx config, the gunicorn systemd unit, the transcriber Lambda, CloudFormation/SAM templates, DNS and database-sync scripts |
| `deploy.sh`, `.github/workflows/`, `scripts/` | Server deploy script, CI/CD, git hooks and the preflight script |
| `docs/`, `.agents/`, `assets-src/`, `mockups/` | Documentation, instructions and skills for AI coding agents, full-size badge artwork that is not served, unused homepage design drafts |

Uploaded files go to `userData/` at the repository root (git-ignored).

## Deployment

PRs merge into `main`, and a release is a push of `main` to `deploy`. That push runs `tests.yml` and `lint.yml`, then two workflows. `deploy.yml` moves the EC2 host to the tested commit over SSH, writes `backend/.env` from GitHub secrets and runs `deploy.sh`: install, nginx config, DNS, database backup, migrations, seeds, restart and a health check, with automatic rollback. `deploy-frontend.yml` builds the frontend and syncs it to S3, then invalidates CloudFront. The details and the one-time server setup are in [docs/infrastructure_and_devops.md](docs/infrastructure_and_devops.md).

## Where to read next

| To | Read |
| --- | --- |
| See what runs where | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Change the backend | [docs/backend_design.md](docs/backend_design.md), [docs/database_schema.md](docs/database_schema.md), [docs/api_reference.md](docs/api_reference.md) |
| Change the frontend | [docs/frontend_design.md](docs/frontend_design.md), [docs/route_map.md](docs/route_map.md), [docs/AESTHETIC_GUIDELINES.md](docs/AESTHETIC_GUIDELINES.md) |
| Branch, push and avoid the usual surprises | [docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md) |
| Deploy, or change hosting or migrations | [docs/infrastructure_and_devops.md](docs/infrastructure_and_devops.md) |
| Work with AI agents on issues | [docs/issue_resolver_guide.md](docs/issue_resolver_guide.md), [.agents/AGENTS.md](.agents/AGENTS.md) |
| Everything else | [docs/README.md](docs/README.md) |

Rules for contributors and agents, including how the docs are kept, are in [.agents/AGENTS.md](.agents/AGENTS.md) and [.agents/rules/](.agents/rules/).
