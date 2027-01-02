# UI Screens

Every page of the app by route, with a screenshot where one exists. Who may open each page, and every redirect, is in [route_map.md](route_map.md).

`scripts/capture_all_screens.py` takes the screenshots, desktop at 1440x900 and mobile at 390x844. It needs both dev servers: Flask on port 8000 and Vite on port 5173. No script captures the two mobile parent pages or the connection-cards modal. The current set dates from 2026-08-02, so details can differ from the app.

| Route | Who | What it is | Screenshots |
|-|-|-|-|
| `/` | Anyone | Landing page: what the app does, with sign-up and sign-in links | [desktop](screenshots/public_landing.png) · [mobile](screenshots/mobile/mobile_landing.png) |
| `/login` | Signed out | Sign in with username or email; admins also enter an authenticator code | [desktop](screenshots/public_login.png) · [mobile](screenshots/mobile/mobile_login.png) |
| `/signup` | Signed out | Register as a student or a parent (`?role=parent` preselects parent) | [desktop](screenshots/public_signup.png) · [mobile](screenshots/mobile/mobile_signup.png) |
| `/forgot-password` | Signed out | Parents ask for a reset code by email; students are told to ask their teacher | [desktop](screenshots/public_forgot_password.png) · [mobile](screenshots/mobile/mobile_forgot_password.png) |
| `/reset-password` | Signed out | Enter the emailed code and a new password | |
| `/delete-account` | Anyone | A parent deletes their account with their sign-in and password | |
| `/join-class` | Student | Join a classroom from a link (`?code=`); signed-out visitors log in first, parents are refused | |
| `/chat` | Student | Real-time message feed with replies; an attached file goes to the admin Inbox | [desktop](screenshots/student_chat.png) · [mobile](screenshots/mobile/mobile_chat.png) |
| `/profile`, `/profile/:slug` | Signed in; the `:slug` form is public | Profile showcase: About Me, levels, projects, course progress, certificates, badges, skills, activity graph and notebook | [desktop](screenshots/student_profile.png) · [mobile](screenshots/mobile/mobile_profile.png) |
| `/course-progress/:slug` | Student | A student's learning path through the course units, with certificate badges (`:slug` is the student's profile slug) | |
| `/course-progress/:slug/breakdown` | Student | One course: next level or project, level list, summary and certificate | |
| `/project/new`, `/project/edit/:projectId` | Student | Create or edit a project | [desktop](screenshots/student_create_project.png) · [mobile](screenshots/mobile/mobile_create_project.png) |
| `/project-info/:projectId` | Student, observer | A standard project's details, with a way for students to assign it to themselves | |
| `/achievements` | Student | Badges earned and progress toward the rest | [desktop](screenshots/student_achievements.png) · [mobile](screenshots/mobile/mobile_achievements.png) |
| `/bit-shift` | Student | The binary Duck-exchange game (see [EDUCATIONAL_DESIGN.md](EDUCATIONAL_DESIGN.md)) | [desktop](screenshots/student_bit_shift.png) · [mobile](screenshots/mobile/mobile_bit_shift.png) |
| `/shop` | Student | Reward shop: Packets buy perks such as chat colour, profile border and double Ducks | [desktop](screenshots/student_shop.png) · [mobile](screenshots/mobile/mobile_shop.png) |
| `/activity` | Student | Your submissions awaiting review, and their history | |
| `/tests`, `/tests/:slug`, `/tests/results/:attemptId` | Student | Test list, taking a test, and a result (see [student_tests.md](student_tests.md)) | |
| `/settings` | Signed in | Avatar, About Me, password and nickname, which students cannot change; pairing code and connection card except for parents and observers | [desktop](screenshots/student_settings.png) · [mobile](screenshots/mobile/mobile_settings.png) |
| `/observer/dashboard` | Observer | Read-only student directory: search, filter by track, open a student's report card or learning path | |
| `/parent/dashboard` | Parent | Linked children, their last 30 days of activity, and linking another child | [desktop](screenshots/parent_dashboard.png) · [mobile](screenshots/mobile/mobile_parent_dashboard.png) |
| `/parent/connect` | Parent | Link to a child with a connection code (`?code=`) | [desktop](screenshots/parent_connect_child.png) · [mobile](screenshots/mobile/mobile_parent_connect.png) |
| `/parent/report/:studentId` | Parent, observer | A child's report card, including their tests | |
| `/parent/course-progress/:slug`, `/parent/course-progress/:slug/breakdown` | Parent, observer | The parent versions of the two course-progress pages | |
| `/parent/tests/results/:attemptId` | Parent, observer | A child's test result | |
| `/admin/dashboard` (`/admin`) | Admin | Metrics and charts, public-messaging switch, banned words, Duck multiplier, transactions export | [desktop](screenshots/admin_dashboard.png) · [mobile](screenshots/mobile/mobile_admin_dashboard.png) |
| `/admin/to-review` | Admin | Review queue: projects, certificates, Duck trades, course requests, parent messages and account signups | [desktop](screenshots/admin_to_review.png) · [mobile](screenshots/mobile/mobile_admin_to_review.png) |
| `/admin/submissions` | Admin | "Inbox": files and notes students sent in, pending or all | |
| `/admin/users` | Admin | User directory: accounts, roles, ducks, password resets | [desktop](screenshots/admin_users.png) |
| `/admin/users/:userId` | Admin | One user's page: profile with pronouns, perks, role, password, and a student's tests | |
| `/admin/classes` | Admin | Classroom directory | [desktop](screenshots/admin_classes.png) · [mobile](screenshots/mobile/mobile_admin_classes.png) |
| `/admin/classes/:classId` | Admin | One classroom: join code, roster, courses, class chat, connection cards, sandbox mode | |
| `/admin/classes/:classId/kiosk` | Admin | Full-screen class kiosk (no link in the app, open it by URL): each student picks their name and uploads a photo of their notes | |
| `/admin/library` | Admin | Content library: standard projects, achievements, courses, game catalog | |
| `/admin/assign-project` | Admin | Assign a project to a student (no link in the app, open it by URL) | [desktop](screenshots/admin_assign_project.png) |
| `/admin/tests`, `/admin/tests/new`, `/admin/tests/results/:attemptId` | Admin | Test settings, assignment and results; build or import a test; one result | |
| `/admin/transactions` | Admin | Audit log of Duck and Packet transactions (`?currency=ducks\|packets\|all`) | [desktop](screenshots/admin_duck_transactions.png) |
| `/admin/student-activity` | Admin | Student activity and who is online (no link in the app, open it by URL) | [desktop](screenshots/admin_student_activity.png) |
| `/admin/advanced` | Admin | Database tools: system logs, the "Generate comment" prompt, purge history, link to the CRUD view | |
| `/admin/advanced-crud` | Admin | Headless database CRUD (React-Admin) | [desktop](screenshots/admin_crud.png) |

## Modals and drawers

| Screen | How to open it | Screenshot |
|-|-|-|
| Mobile navigation drawer | Hamburger icon on a narrow screen; the desktop nav rail's destinations, plus Submit Work for students, Message Teacher for parents, and Settings for parents and observers | [drawer](screenshots/drawer_mobile_sidebar.png) |
| Create user | "Add Student", "Add Parent", or "Add User" on `/admin/users` | [modal](screenshots/modal_create_user.png) |
| Print Cohort Connection Cards | "Print Connection Cards" on `/admin/classes/:classId` | [modal](screenshots/modal_bulk_connection_cards.png) |
