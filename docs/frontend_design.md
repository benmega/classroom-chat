# Frontend Design

How the React app in `frontend/` is put together. Setup, scripts and env vars are in [frontend/README.md](../frontend/README.md); routes and guards are in [route_map.md](route_map.md); styling rules are in [AESTHETIC_GUIDELINES.md](AESTHETIC_GUIDELINES.md).

## Stack

React 19, Vite, react-router-dom 7, Zustand, Axios, TanStack Query v5, socket.io-client, vanilla CSS with variables, lucide-react icons, Chart.js (react-chartjs-2), react-admin and MUI (admin CRUD only), three.js and highlight.js (project file viewers).

## Structure

```text
frontend/src/
  api/         axios client (client.js)
  admin/       react-admin app behind /admin/advanced-crud (AdminPanel.jsx)
  assets/      images, css/variables.css (design tokens)
  components/  common, Layout, admin, chat, profile, quiz, Icons
  constants/   socketEvents.js, courseImages.js, courseProgress.js
  context/     SidebarContext
  hooks/       useChatSocket, useFeedLogic, useLogout, per-page logic hooks
  pages/       route views: Admin, Auth, Chat, Error, General, Observer, Parent, Profile, Tests, User
  store/       useAuthStore
  test/        Vitest setup, MSW handlers (mocks/), fixtures
```

`main.jsx` mounts `App` inside a `QueryClientProvider`. Global CSS is `index.css` (shared classes) plus `assets/css/variables.css`.

## Routing

`App.jsx` declares every route; every page component is `React.lazy`, inside one `Suspense` and a `RouteAwareBoundary` that resets its error screen on navigation. The route list and who may open each route are in [route_map.md](route_map.md).

- `ProtectedRoute` waits for the first auth check (`isLoading`), sends signed-out visitors to `/login` with `replace` and `state.from` (the page they asked for; omitted right after a deliberate sign-out), shows `AccessDenied` for `adminOnly` routes, and redirects parents and observers away from student pages.
- `ProtectedLayout` and `PublicLayout` are layout routes: guard and page chrome (`Layout`) are declared once and pages render into `<Outlet />`. The guard sits outside the layout so chrome is never drawn for someone being sent to `/login`.
- `GuestRoute` wraps the sign-in pages: a signed-in user goes to `state.from`, else to the home page for their role.
- Admin pages render in `AdminLayout`. `/admin/advanced-crud/*` mounts the react-admin app (`src/admin`), which has its own QueryClient (`adminQueryClient.js`).
- `/dev-login` is registered only when `import.meta.env.DEV`.

## State

- `useAuthStore` (Zustand) holds the session: `user`, `isAuthenticated`, `isLoading`, `isServerOffline`.
  - `checkAuth()` is the session check (App on mount, the dev login, the server-offline page). It shows the full-page loader; on failure it signs the user out and flags the server offline (no response, or 502/503/504). `checkAuth(true)` skips the loader.
  - `refreshUser()` re-reads the user after something changed it (purchase, upload, test result). It never shows the loader and keeps the session when the request fails, so pages call it, never `checkAuth()`. A "not logged in" answer still signs the user out.
  - Effects that should run once per person depend on `user?.id`, not `user`: every refresh replaces the object.
- `SidebarContext` holds the nav open/closed state (mobile drawer).
- Server data lives in component state and hooks (`useFeedLogic`, `useProfile`, ...); the app's own code does not call TanStack Query hooks; the provider in `main.jsx` and the react-admin app use it.

## API client

`src/api/client.js` is the shared Axios instance.

- Base URL from `VITE_API_URL` (`utils/apiUrl.js`), `withCredentials: true` for the session cookie.
- Mutating calls send the `csrf_token_v2` cookie back as `X-CSRFToken`.
- Timeout 30 s. FormData uploads get none and blob downloads 300 s, unless the call site sets its own.
- A 401 outside the sign-in pages clears the session. A CSRF failure shows a "session expired" toast and calls `refreshUser()`. Both import `useAuthStore` dynamically to avoid a circular import.

## Real-time chat

- `hooks/useChatSocket.js` owns the socket. It connects only while a user is signed in (the server refuses anonymous handshakes and socket.io never retries a refusal) and is discarded on every sign-in and sign-out. `sendMessage` waits at most 5 s for the server acknowledgement.
- `constants/socketEvents.js` holds the event names; use them, not string literals.
- `useFeedLogic` loads the feed over HTTP (`/message/api/feed`, 20 per page) and, after a reconnect, fetches the newest page again so messages missed offline appear.

## Bundles and lazy loading

Page chunks come from the `React.lazy` routes. `vite.config.js` `codeSplitting` groups split vendors by package path. `vendor-react` is listed first so it takes the dependencies it shares with later groups, which keeps those out of the eager load:

| Chunk | Contents | Loaded |
|-|-|-|
| `vendor-react` | react, react-dom, react-router, scheduler, @tanstack | eagerly |
| `vendor-mui` | @mui, @emotion | with admin/MUI pages |
| `vendor-charts` | chart.js, react-chartjs-2 | with `AdminDashboard` and `ParentReportCard` |
| `vendor-react-admin` | react-admin, ra-* | with `/admin/advanced-crud` |
| `vendor-emoji` | emoji-picker-react | `React.lazy` in `Chat.jsx` |
| `vendor-three` | three | dynamic `import()` in `ModelViewer` (`modelViewerEngine.js`) |
| `vendor-hljs` | highlight.js | dynamic `import()` in `CodeView`, one grammar per language |

These dynamic imports look unused to static analysis but are intentional. Never import three or highlight.js statically.

## Design system

Tokens (colors, fonts Inter and Outfit, radii, shadows, spacing, transitions) are CSS variables in `assets/css/variables.css`; the shared classes (`glass-panel`, `card-premium`, `btn-premium`, `btn-secondary`) are in `index.css`. Rules for using them: [AESTHETIC_GUIDELINES.md](AESTHETIC_GUIDELINES.md). `SmartImage` renders profile pictures with fallbacks.

Homepage slideshow images must be close to 16:9 (e.g. 1024x576); square or tall images are cropped badly by `LandingSlideshow`.

## Testing

Vitest with React Testing Library (happy-dom); MSW (`src/test/mocks`) intercepts HTTP. Playwright specs are in `frontend/tests-e2e/`. Commands: [frontend/README.md](../frontend/README.md).
