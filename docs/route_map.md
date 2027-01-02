# Classroom Chat Route Map

Frontend routes and who can open them, from [`frontend/src/App.jsx`](../frontend/src/App.jsx) (`ProtectedRoute`,
`ProtectedLayout`, `GuestRoute` and the `adminOnly` and `parentOnly` props are the guards). Backend endpoints:
see [api_reference.md](./api_reference.md). Chat messages go over Socket.IO (`send_message`, see there), not
HTTP.

A signed-out visitor to a guarded route is sent to `/login` and returns after signing in. A non-admin who is signed in gets the access-denied screen on an admin route. Admins can open student pages.

| Access | Paths |
| :--- | :--- |
| Public | `/`, `/profile/:slug`, `/parent/connect`, `/delete-account` |
| Signed-out only (a signed-in user is redirected away) | `/login`, `/signup`, `/forgot-password`, `/reset-password` |
| Vite dev server only | `/dev-login` |
| Student (any signed-in user; a parent is redirected to `/parent/dashboard` except on `/profile`, `/settings` and `/join-class`) | `/chat`, `/profile`, `/settings`, `/course-progress/:slug`, `/course-progress/:slug/breakdown`, `/project-info/:projectId`, `/achievements`, `/bit-shift`, `/shop`, `/activity`, `/project/new`, `/project/edit/:projectId`, `/tests`, `/tests/:slug`, `/tests/results/:attemptId` |
| Student, outside the layout guard | `/join-class?code=...` does its own check: a signed-out visitor is sent to `/login` first, a parent is told parents cannot join |
| Parent or observer (others go to `/chat`) | `/observer/dashboard`, `/parent/dashboard`, `/parent/report/:studentId`, `/parent/tests/results/:attemptId`, `/parent/course-progress/:slug`, `/parent/course-progress/:slug/breakdown` |
| Admin | `/admin`, `/admin/dashboard`, `/admin/to-review`, `/admin/assign-project`, `/admin/library`, `/admin/users`, `/admin/users/:userId`, `/admin/classes`, `/admin/classes/:classId`, `/admin/classes/:classId/kiosk`, `/admin/submissions`, `/admin/advanced`, `/admin/advanced-crud/*`, `/admin/transactions`, `/admin/student-activity`, `/admin/tests`, `/admin/tests/new`, `/admin/tests/results/:attemptId` |

An observer is redirected to `/observer/dashboard` from every guarded route except `/observer/*`, `/parent/*` (not `/parent/dashboard`), `/profile`, `/settings`, `/project-info/:projectId` and the admin routes. A parent who opens `/observer/*` is sent to `/parent/dashboard`.

The three test-result routes (`/tests/results/:attemptId`, `/parent/tests/results/:attemptId`,
`/admin/tests/results/:attemptId`) render the same page; the prefix picks the viewer and the back link.

## Other redirects

The home page for a role is `/parent/dashboard`, `/observer/dashboard`, `/admin/dashboard` or, for a student, `/course-progress/:slug`. A student without a slug gets `/chat`, and so does an admin who has just signed in.

| From | To |
| :--- | :--- |
| A signed-out-only page, when signed in | the page that sent the visitor to sign in, else the home page |
| `/parent/connect?code=...`, when signed out | `/signup?role=parent` |
| `/parent/connect?code=...`, after linking | `/parent/dashboard` |
| `/join-class?code=...`, after joining | the student's `/course-progress/:slug`, else `/` |
| A test result whose owner has not finished it | `/tests/:slug` |
| `/admin/students` | `/admin/users?role=student` |
| `/admin/parents`, `/admin/connections` | `/admin/users?role=parent` |
| `/admin/analytics`, any unknown `/admin/*` | `/admin/dashboard` |
| `/admin/projects`, `/admin/certificates`, `/admin/pending-trades`, `/admin/pending-users`, `/admin/review` | `/admin/to-review` |
| `/admin/standard-projects`, `/admin/add-achievement`, `/admin/add-challenges`, `/admin/documents` | `/admin/library` |
| `/user/profile/:slug` | `/profile/:slug` |
| `/edit-profile` | `/settings` |
| `/submit-work`, `/challenges/submit` | `/` |

Other unknown paths show the not-found page.
