# Classroom Chat Frontend

React 19 + Vite single-page app. Architecture: [docs/frontend_design.md](../docs/frontend_design.md). Project setup and first run: [README.md](../README.md).

## Scripts

Run from `frontend/` (Node `^20.19.0 || >=22.12.0`).

| Command | Does |
|-|-|
| `npm run dev` | Vite dev server on http://localhost:5173 |
| `npm run build` | production build to `frontend/dist` |
| `npm run build:strict` | same build with a 768 MB heap cap, to catch memory regressions |
| `npm run preview` | serve the build locally |
| `npm run lint` | ESLint |
| `npm test` / `npm run test:watch` | Vitest, single run / watch |
| `npm run test:e2e` / `npm run test:e2e:ui` | Playwright (first time: `npx playwright install`) |

## Dev proxy

The dev server and `npm run preview` proxy API paths (`/api`, `/user`, `/message`, `/socket.io`, ...) to the Flask backend, so start the backend first (`cd backend && python main.py`). The proxied prefixes are in `vite.config.js`. A browser navigation to `/user/profile/:slug` gets the SPA, not the API. For `/static`, files that exist in `frontend/public` are served from there, as in production; the rest comes from the backend.

## Environment variables

Read from the shell or a git-ignored `frontend/.env` (copy `.env.example`); restart the dev server after editing.

| Variable | Use |
|-|-|
| `VITE_API_URL` | Backend and Socket.IO origin. Unset: same origin (the dev proxy). A production build without it logs a console warning. |
| `VITE_WAKEUP_API_URL` | Endpoint the "server is sleeping" page calls to start the backend. Unset: built-in production URL. |
| `VITE_DEV_API` | Dev and preview only: proxy target, default `http://localhost:8000`. |

A frontend on another origin than the API (the S3/CloudFront build) must be listed in the backend's `CORS_ORIGINS`; see `backend/.env.example` and `backend/application/config.py`.

## Deploy

Pushes to the `deploy` branch run `.github/workflows/deploy-frontend.yml`, which builds and syncs to S3 + CloudFront with `VITE_API_URL` and `VITE_WAKEUP_API_URL` set. `deploy.yml` deploys the backend only.

## Testing

- Vitest unit and integration tests sit beside the code (`Name.test.jsx`); MSW mocks the backend (`src/test/mocks`).
- Playwright specs are in `tests-e2e/`. Specs that import `test` from `tests-e2e/support/mockBackend.js` need no backend: they fake the session and answer every call with a mock, and a call no mock answers fails the test. Other specs sign in through `/api/dev-login` against a running, seeded backend, or mock only some calls. Write new specs on the mock fixture.
