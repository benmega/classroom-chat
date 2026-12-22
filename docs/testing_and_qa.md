# Testing and QA

## Commands

```bash
# backend/ (venv active; pip install -r requirements-dev.txt)
python -m pytest                                         # fast, no coverage
python -m pytest --cov=application --cov-fail-under=92   # what CI runs
python -m mypy .
ruff check .

# frontend/
npm run test                          # Vitest; add -- --coverage for the thresholds
npm run lint
npx playwright install                # first time only
npm run test:e2e
```

`scripts/preflight.ps1` runs everything CI runs, plus the N+1 heuristic, `flask db check` (stamping a dev database that has no migration stamp first) and a bundle-size warning. Run it before a PR.

## Layout

Backend (Pytest; `backend/pytest.ini` collects only `backend/tests/` and sets `--strict-markers`):

- `tests/conftest.py` holds the app, database and authenticated-client fixtures; `tests/factories.py` the factory_boy factories.
- `tests/app/routes/` has one file per blueprint; `tests/app/models/`, `tests/application/services/` and `tests/application/utilities/` hold unit tests.
- `tests/test_migration_*.py` cover migrations; `tests/test_socket_events.py` and `tests/app/test_app_socket_events.py` cover Socket.IO.
- External services (S3, Cognito) are mocked. `backend/.coveragerc` lists the files left out of coverage.

Frontend (Vitest with React Testing Library, happy-dom, MSW; setup in `src/test/setup.js`):

- Tests sit next to the code as `*.test.jsx`.
- Coverage thresholds and excluded files are in `frontend/vite.config.js`. Raise the thresholds when coverage rises; do not lower them to land a change.

E2E (Playwright, `frontend/tests-e2e/`, Chromium, one worker):

- `playwright.config.js` starts `python main.py` (waiting on `/server/health`) and `npm run dev`; outside CI it reuses servers already running.
- Specs that sign in need `python scripts/seed_e2e_users.py` (from `backend/`, `FLASK_ENV=development`); `student_tests.spec.js` also needs `flask seed`.
- `desktop_audit.spec.js`, `mobile_test.spec.js`, `parent_mobile_audit.spec.js` and `take_mobile_screenshots.spec.js` capture screenshots for the UI audit. The Python capture scripts in `scripts/` need `pip install -r requirements-tools.txt` (from `backend/`) and `playwright install chromium`.

Student-test coverage is listed in [student_tests.md](student_tests.md#11-adding-a-test).

## CI

Workflows are in `.github/workflows/`. `tests.yml` and `lint.yml` run on pull requests and on pushes to `main` and `working`; both are reusable so the deploy workflows can gate on them.

| Workflow | Runs |
|-|-|
| `tests.yml` | Backend: mypy, single Alembic head, `check_admin_auth.py`, `lint_migrations.py`, `validate_migrations.py`, pytest with the coverage floor (installs `requirements-dev.txt` and `.github/scripts/requirements.txt`). Frontend unit: `npm run test -- --coverage`. Frontend build: `npm run build`. E2E: Playwright against a backend installed from `requirements.txt`; report uploaded on failure |
| `lint.yml` | Ruff over `backend/`; ESLint over `frontend/`, then `npm audit` gated by `scripts/npm_audit_gate.mjs` (high and critical only) |
| `pip-audit.yml` | `pip-audit` on the runtime requirements, weekly and when a requirements file changes |
| `deploy.yml`, `deploy-frontend.yml` | Push to `deploy`, after `tests.yml` and `lint.yml` pass |

The pre-push hook runs Ruff, mypy and ESLint ([DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md#git-hooks)).

## UI audit criteria

Used by the `test-ui-desktop` and `test-ui-mobile` skills. Sign in with `/dev-login`, walk the main flows (login, dashboard, chat, profile, admin) and check:

- Functional: every button, link and form works; on mobile, touch targets are usable and the hamburger menu works.
- User flow: primary paths (send a message, move between modules) are clear and error-free.
- Visual: no overlap, clipping, misalignment, horizontal overflow or unreadable text.
- Aesthetics: follows [AESTHETIC_GUIDELINES.md](AESTHETIC_GUIDELINES.md).
- Console and server output: record any error or warning from `npm run dev` or `python main.py`.

Viewports: desktop 1440 and 1280 px wide, mobile 390 px. File each bug as a GitHub issue with `gh issue create` ([issue_resolver_guide.md](issue_resolver_guide.md)).
