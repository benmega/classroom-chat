# API Reference

Endpoints by blueprint; blueprints are registered in `backend/application/routes/__init__.py` (and `sandbox_bp` in `application/__init__.py`). Paths below include the blueprint prefix. For the live list, run from `backend/`:

```bash
FLASK_APP=main.py FLASK_ENV=testing flask routes --sort rule
```

`testing` uses an in-memory database. In PowerShell, set `$env:FLASK_APP` and `$env:FLASK_ENV` first.

Access column: `public` (no session needed), `login` (any signed-in user; signed out gets 401 unless noted), `not parent` or `not parent or observer` (signed in, but those roles get 403), `admin` (401 signed out, 403 for other roles), or the named role. Auth, CSRF, rate limits and body size limits are in [backend_design.md](backend_design.md). Frontend pages are in [route_map.md](route_map.md).

Timestamps in responses and socket payloads are ISO 8601 UTC with a trailing `Z`, from `to_utc_iso` in `backend/application/utilities/helper_functions.py`. The generic admin CRUD returns column values as stored. The frontend reads timestamps through `parseServerDate` in `frontend/src/utils/formatters.js`.

## Response format

Routes decorated with `@api_response` return `{"status": "success" | "error", "data": ..., "error": null | "text"}`; `status` is `error` from 400 up. `error` is then always a string: a dict body supplies it from its `error`, else its `message`, and its other keys sit beside it. Other routes are "plain": they return their own JSON shape or a file, so check the handler. The 401, 403 and 429 answers from the auth decorators and the rate limiter are not enveloped either.

- Enveloped: `/api/quizzes`, `/api/parents`, `/api/classroom`, `/api/me`, `/api/submissions`, `/api/project-templates`, and `/user` except login, the two-factor step, logout and the file routes.
- Mixed: `/api/admin` and `/api/achievements`, marked in their tables.
- Everything else is plain.

## Auth and session

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET`, `POST /user/login` | public | Starts a session; returns the user and any daily currency awarded. For an admin it starts no session and answers `two_factor: verify`, or `setup` with `secret` and a `qr` data URI. 403 until the account is approved. POST limited to 10/minute and 100/hour per address |
| `POST /user/login/two-factor` | public | An admin's code step: `{code}` from the authenticator; answers like a login. 401 `Wrong code.`, or `expired: true` when the password step must be redone (after 5 minutes). Limited per address and to 10 per 10 minutes and 30/hour per account |
| `POST /user/signup` | public | Creates an unapproved student (an admin approves first). Username 3-30 of `a-z`, `0-9`, `_` (409 when taken); password 8+ characters; 5/minute, 30/hour |
| `POST /user/logout` | public | Ends the session and disconnects the user's sockets. CSRF-checked unless the session already expired |
| `GET /user/api/auth/status` | public | Current user, or the signed-out answer |
| `POST /user/api/auth/tutorial/complete` | login | Marks the onboarding tutorial done |
| `POST /api/session/heartbeat` | login | Presence heartbeat; 401 without a session or when the account is gone. Plain |
| `POST /api/auth/cognito/register`, `/verify`, `/resend`, `/login`, `/forgot-password`, `/confirm-forgot-password` | public | Parent sign-in through AWS Cognito; 503 when Cognito is not configured or cannot be reached (`/resend` answers 500 when unreachable), 429 when Cognito throttles, 502 when it fails for a reason other than what was sent. `/login` answers 403 for an account that is not an approved parent or observer. All are rate limited per address. Plain |
| `GET /dev-login`; `GET`, `POST /api/dev-login` | local only | Log in as `admin`, `student` or `parent` without credentials. Registered only when `FLASK_ENV` is `development` or `testing`; also requires DEBUG and a localhost client |

## Profile, projects, uploads (`/user`)

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /user/profile`, `/user/profile/<slug>` | login, public | Own profile (401 when signed out); public profile by slug |
| `GET /user/profile/<slug>/course-progress` | public | Only what the learning-path pages read: course progress, projects, certificates, achievements |
| `GET`, `POST /user/edit_profile` | login | Profile fields and skills |
| `GET /user/api/parent-code` | login | The student's connect code for parents; 400 for parents and observers |
| `GET`, `POST /user/project/new`, `/user/project/edit/<id>` | login | Multipart project form, below. A `POST` to `new` is 403 for parents and observers. Edit: owner or admin |
| `POST /user/api/profile-picture`, `/user/api/profile-wallpaper` | login | Multipart image upload. The wallpaper needs the Custom Profile Wallpaper perk (403) |
| `GET /user/profile_pictures/<file>`, `/user/profile_wallpapers/<file>`, `/user/project_images/<file>` | public | Stored images; plain |
| `GET /user/project_files/<file_id>/<filename>` | public | A project file, below |
| `GET /user/api/users/search` | login | `q` of 2+ characters, at most 10 results; non-admins find only approved students; 60/minute |

Project form fields, next to the project's other fields:

- `project_type`: `code` or `3d`, else 400. Without it a new project takes its template's type (`code` with no template) and an edit keeps the type.
- `model_files`, `source_files`, `asset_files`: any number of parts each. A source or asset file name may carry a folder path (`src/main.py`), which becomes the file's `path`; a model keeps only its name. A file whose path the project already has replaces it under a new id.
- `remove_file_ids`: ids of the project's files to delete, repeated and/or comma-separated; an id that is not the project's is a 400.
- Allowed types and caps are `PROJECT_*` in `backend/application/config.py` (mirrored in `frontend/src/utils/projectFiles.js`): 50 MB per model, 1 MB per source file, 10 MB per asset, 40 files and 150 MB per project. Source files are UTF-8 text; image assets go through the image pipeline.
- Everything is checked against the project's file set as it will be after the removals and additions before anything is written. A rejected upload is 400 (413 for a size cap) with a displayable message and keeps nothing.
- Project JSON (`to_dict()`) carries `project_type` and `files`: `[{id, kind, name, path, size, content_type, url, download_url, created_at}]`, models first, then source files, then assets, each by path. `url` and `download_url` start with `/`; the frontend prefixes the API base.

`GET /user/project_files/<file_id>/<filename>`: 100 requests a minute; `filename` must be the file's own name (404 otherwise or for an unknown id). Source files are always `text/plain; charset=utf-8`; models are `model/*` types (`application/octet-stream` for ply); assets keep their verified image, `audio/*` or `application/pdf` type. `?download=1` sends `Content-Disposition: attachment`, otherwise `inline`. Always `X-Content-Type-Options: nosniff` and `Cache-Control: public, max-age=86400`; range requests work.

## Messaging

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /message/api/feed` | not parent | Global, classroom and direct messages for the user (admins see all unless `classroom_id` is given; anyone else gets 403 for a classroom they are not in). `limit` clamped to 1-100 (default 50); page back with `before_id` |
| `GET /message/api/unread-count` | not parent | `{count, latest_id}` over the newest 50 visible messages; `count` is those newer than `last_read_id` |
| `GET /message/api/me/context` | login | The user's classrooms (with sandbox state); for admins also the messageable users |
| `DELETE /message/delete_message/<id>` | author or admin | Marks the message struck and emits `message_deleted` |

Chat runs over Socket.IO (`backend/application/socket_events.py`): the client emits `send_message`, the server emits `message_received` to the target rooms. The other server events are listed under [Sockets](backend_design.md#sockets).

`send_message` takes `content`, `is_global`, `target_live`, `target_classrooms`, `target_users`, `client_request_id` and `reply_to_id`. Parents and observers are refused. Non-admins are limited to 500 characters (admins 4000) and one message per 30 seconds, and their `is_global` and `target_users` are ignored.

With `reply_to_id`, the server ignores the targeting sent with it and addresses the reply so that nobody who could not see the original receives it (`application/services/reply_service.py`), which is why `reply_to` (`{id, user_name, content, is_deleted}`) can be shown to every viewer of the reply.

## Economy

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `POST /duck_trade/submit_trade` | login | Bit Shift trade. JSON only: `digital_ducks` (1 up to the balance), `bit_ducks` and `byte_ducks` (each a list of 8 places holding 0 or 1; the bit places plus 128 times the byte places must equal `digital_ducks`); anything else is 400. One pending trade per user |
| `GET /api/shop/items`, `POST /api/shop/purchase/<item_id>`, `PUT /api/shop/configure` | login | Store items, purchases, perk settings. A perk is owned while the user's `has_*` flag is set. An admin revoking it (`PUT /api/admin/user/<id>`) removes the purchase, and refunds the item's current price only with `refund_packets: true` (the price paid is not recorded) |

## Classrooms, courses, challenges

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `POST /api/classroom/join` | not parent or observer | Join with `{code}`; 10 attempts an hour and 50 a day, then 429 |
| `GET /api/classroom/mine` | login | The user's classrooms |
| `POST /api/course-requests/submit` | not parent or observer | Student request to change course track |
| `GET /api/course-requests/pending` | admin | Pending requests |
| `POST /api/course-requests/<id>/approve`, `/reject` | admin | Review a request |
| `GET`, `POST /challenge/submit` | not parent or observer | Challenge claim (honor system); CSRF-exempt, CORS for codecombat.com and ozaria.com. Answers 401 when signed out. A `GET` with `url` is the bookmarklet and answers 403 without the Auto Challenge Claimer perk |
| `GET /api/me/activity` | login | The student's merged activity timeline: challenges, certificates, files, course requests |
| `POST /api/submissions` | not parent or observer | Work upload (multipart `file`, up to 20 MB, or 2 GB for video); 10/minute, 30/day; executable types are refused |
| `GET /api/project-templates` | login | Templates |
| `POST /api/project-templates`, `PUT`, `DELETE /api/project-templates/<id>`, `POST /api/project-templates/upload-image` | admin | Template CRUD and thumbnail upload. `project_type` is `code` (default) or `3d`, else 400; a `PUT` without it keeps the type |

## Sandbox and level games (`/api`)

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /api/classrooms/<id>/sandbox-status` | login | `{sandbox_active, activated_at}` |
| `GET /api/student/classrooms/<id>/sandbox-games` | login | Games unlocked for the student; enrolled student, admin or observer |
| `POST /api/admin/classrooms/<id>/sandbox/toggle` | admin | Toggles sandbox mode, or sets it from `{sandbox_active}`; emits `sandbox_status_changed` |
| `GET`, `DELETE /api/admin/level-games` | admin | List or clear level games |
| `POST /api/admin/level-games/upload-csv`, `GET /api/admin/level-games/sample-csv` | admin | Import from CSV (multipart `file`), which replaces every level game unless `replace_all=false`; sample file |

## Achievements and certificates (`/api/achievements`)

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /all` | login | All achievements with the user's progress; evaluates new awards. 404, not 401, when signed out |
| `GET /check` | login | Evaluate awards and skills now |
| `POST /add`, `PUT /edit/<id>` | admin | Create or edit an achievement and its badge |
| `POST /submit_certificate` | login | Submit `certificate_url` for review, with an optional PDF `certificate_file` (`400` when it is not a readable one, and when signed out); `422` when no achievement matches the course |
| `GET /view_certificate/<id>`, `/download_certificate/<id>` | public | Certificate PDF. An approved one is public by design, so it can be shared; a pending or rejected one is only for its owner and admins. An approved one without a file gets one generated; otherwise `404` when there is no file |
| `GET /admin/certificates` | admin | Review queue. Enveloped |
| `POST /admin/certificates/reviewed/<id>`, `/reject/<id>`, `/reviewed/all` | admin | Review actions |
| `GET /admin/certificates/download_all` | admin | Zip of the pending certificates; `missing.txt` in it lists those without a file, `404` when none has one |
| `GET /admin/certificate_templates`, `/admin/certificate_templates/<course_id>/view` | admin | Certificate templates per course. The list is enveloped |
| `POST /admin/certificate_templates/<course_id>/upload`, `/test_generate` | admin | Replace a template; render a test certificate |

## Notes

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `POST /notes/upload` | login | Note image (`note` or `note_image`); 200/day |
| `POST /notes/kiosk-upload` | admin | Upload a note for the student given in `student_id`; 500/day |
| `GET /notes/view/<filename>` | login | Owner, linked parent, admin or observer; a file with no note row is admin-only; 500/minute |
| `POST /notes/delete/<id>` | owner or admin | Delete a note |

## Parents and observers (`/api/parents`)

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /children` | parent, observer | Linked students (observers get every student) |
| `GET /students` | observer, admin | Paginated student roster (`page`, `per_page` up to 100, `search`, `track`) |
| `GET /student/<id>/report`, `/student/<id>/history` | linked parent, observer | Report card and history |
| `POST /connect/code` | parent | Link a student by `{code}`; 5 attempts in 15 minutes, 20 a day and 100 ever, then 429 |
| `POST /disconnect/<student_id>` | parent | Unlink |
| `POST /contact-teacher` | parent | Send `{subject, body, client_request_id}` to the admins; subject up to 255 characters, body 2000; 5/hour, 20/day |
| `POST /account/delete` | public | `{login, password}` in JSON, email or username, [deletes the parent account](backend_design.md#deleting-an-account) they prove and answers `{deleted: true}`; needs no session, and ends one only if it is that account's. 400 `Enter your sign-in and password.`; 401 `Wrong sign-in or password.`, also for an unknown, unconfirmed or reset-required sign-in; 403 `Not a parent account.`, only after a right password; 409 `Use your email to delete this account.` for the username of a Cognito account; 503 `Not finished. Try again.` when Cognito cannot finish; 5/minute and 20/hour per address, 10/hour per sign-in |
| `POST /devices` | parent | Register a device: answers 201 `{token}`, the only time the token is shown; 403 until approved; 10/hour |
| `POST /devices/session` | public, device token | `{token}` in JSON starts a session and answers `{role: "parent"}`; 400 without a token, 401 `Sign in again.` for one that does not work; CSRF-exempt; 30/minute per address, 20/hour per token |
| `POST /devices/drop` | public, device token | `{token}` in JSON forgets that device and answers `{}`, known or not; 400, CSRF and limits as for `/devices/session` |
| `PUT /devices/push` | public, device token | `{token, push_address}` in JSON sets where this device's news is pushed, a Firebase installation ID of 1 to 255 characters, or clears it with `null`, and answers `{}`; 400 for a missing token or any other address, 401 `Sign in again.` as for `/devices/session`; starts no session and does not renew the token; CSRF and limits as for `/devices/session` |

A device token lets a parent's phone start a session without the password and say where it is told of news ([Push messages](backend_design.md#push-messages)). Only its SHA-256 hash is stored (`models/parent_device.py`). It works until 90 days after its last use, and a parent holds at most 10: registering another drops the least recently used. All of a parent's tokens end when their password, role or approval changes, when a Cognito password reset names their account's email address, when an admin unlinks one of their children and when the account is deleted. A phone's session ends with its device (`services/parent_devices.py`); web sessions name no device and go on.

## Student tests (`/api/quizzes`)

Behaviour, models and code: [student_tests.md](student_tests.md).

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /api/quizzes` | login | Active tests open to the caller, and active ones they have attempts at, with their attempts, `in_progress_attempt_id` and `can_start` |
| `POST /api/quizzes/<slug>/attempts` | student, admin | Start, or resume the attempt in progress (201 new, 200 resumed). 403 for parents and observers, and after a submit when retakes are off; 404 for an unknown or inactive test, or one not open to the caller with no attempt in progress; 30/minute |
| `GET /api/quizzes/attempts/<id>` | owner, admin, observer, linked parent | State (owner, open), summary (others, open) or result (submitted); 404 for anyone else, as for an unknown id. The review (key, explanations) goes to admins, observers and linked parents, and to the owner only when the test has `reveal_answers` |
| `PATCH /api/quizzes/attempts/<id>` | owner | `answers` merged (an empty or null letter clears), `flagged` replaced, `elapsed_seconds`. 400 bad payload; 404 test now inactive; 409 when submitted or past the deadline (30 s grace). A non-owner who may read it gets 403, others 404; 240/minute |
| `POST /api/quizzes/attempts/<id>/submit` | owner | Optional final progress, ignored past the deadline; grades server-side, pays a student's first-attempt ducks and returns the result. 400 bad payload; 404 test now inactive; 409 when already submitted; non-owners as for `PATCH`; 30/minute |
| `GET /api/quizzes/students/<student_id>/attempts` | admin, observer, linked parent | A student's attempt summaries, newest first |
| `GET`, `POST /api/quizzes/admin` | admin | All tests with settings and counts; create an inactive test from `{title, description?, questions: [{prompt, options: {letter: text}, answer, domain?, explanation?}]}`, at most 200 questions |
| `PUT /api/quizzes/admin/<slug>/assignments` | admin | Replace assignments: `{classroom_ids, student_ids}`; both empty opens the test to everyone |
| `PATCH /api/quizzes/admin/<slug>` | admin | Change `is_active`, `reveal_answers`, `allow_retakes`, `time_limit_minutes` |
| `GET /api/quizzes/admin/results` | admin | Attempt summaries filtered by `quiz`, `status` (`submitted` or `in_progress`), `classroom_id`; newest 500, `truncated` is true when older ones were left out |
| `DELETE /api/quizzes/admin/attempts/<id>` | admin | Delete an attempt so the student can retake |

## Admin (`/api/admin`)

All `admin`. Modules are in `backend/application/routes/admin/`; routes are plain unless marked. `per_page` on `/users` and `/transactions` is capped at 1000.

| Module | Endpoints |
| :--- | :--- |
| `dashboard_routes.py` | `GET /dashboard`, `/logs`, `/transactions`, `/export/transactions` (both take `currency`: `ducks` by default, `packets` or `all`; and the filters `type`, `search`, `date`), `/review_counts` (all but the export enveloped). Transaction dates and the chart's are read in the caller's zone, `tz` (IANA name), else at `tz_offset` minutes behind UTC |
| `user_mgmt.py` | Users: `GET /users`, `GET`, `PUT`, `POST /user/<id>` (`pronouns`: `she/her`, `he/him`, `they/them` or blank; only admin responses carry it), `POST /create_user`, `/remove_user`, `/reset_password`, `/adjust_ducks`, `/adjust_packets`, `/approve_user/<id>`, `/reject_user/<id>`, `/user/<id>/toggle-chat`, `GET /pending_users`, `/student_activity`. Connect codes: `GET /user/<id>/connection_card`, `/classrooms/<id>/connection_cards`. Classrooms: `GET /classrooms`, `GET`, `PUT`, `DELETE /classrooms/<id>`, `GET /classrooms/<id>/join-code`, `POST /classrooms/<id>/join-code/regenerate`, `POST /classrooms/<id>/enroll`, `/unenroll`. Parents: `GET /parents/<id>/children`, `POST /parents/<id>/link/<student_id>`, `/unlink/<student_id>`, `GET /students/<id>/parents`, `/parents/connections`. Progress: `POST /user/<id>/pass_chapter_preview`, `/pass_chapter`, `/generate_certificate`. Enveloped here: `PUT` and `POST /user/<id>`, approve, reject, toggle-chat, pending users, student activity, connection cards, the classroom list, join codes and both pass-chapter routes |
| `project_routes.py` | `GET /manage-projects`; `POST /handle-project-review/<id>`; `POST /generate-project-comment/<id>` (parent-facing comment drafted with OpenAI from the project's code, video transcript and the student's pronouns, they/them when none are on record; returns `data.comment`, saves nothing; 60/hour; 503 without `OPENAI_API_KEY`, 502 when OpenAI fails); `POST /assign-project` (optional `project_type`, else the matching template's type, else `code`; any other value is 400) |
| `challenge_mgmt.py` | `POST /challenges/bulk_add`, `/challenges/add`, `PUT /challenges/edit/<id>`, `/challenges/reorder`, `DELETE /challenges/<id>`, `GET /challenges/<course_id>`, `/challenges/all_grouped` (all enveloped) |
| `submission_routes.py` | `GET /submissions`, `GET /submissions/<id>/download`, `POST /submissions/<id>/mark-reviewed`, `DELETE /submissions/<id>` (all but the download enveloped) |
| `parent_message_routes.py` | `GET /parent-messages`, `POST /parent-messages/<id>/resolve` (enveloped) |
| `trade_routes.py` | `GET /pending_trades` (enveloped), `POST /trade_action` |
| `config_routes.py` | `POST /toggle-message-sending`, `/update_duck_multiplier`, `/add-banned-word`; `GET`, `PUT /comment-prompt` (the "Generate comment" instructions, up to 8000 characters; saving the built-in text goes back to the default; enveloped) |
| `advanced_ops.py` | `POST /advanced/purge-history` (enveloped) |
| `crud_routes.py` | Generic resource CRUD under `/api/admin/crud`: `GET /schema/<resource>`, `GET`, `POST /<resource>`, `GET`, `PUT`, `DELETE /<resource>/<id>`. Backs the react-admin panel at `/admin/advanced-crud` |

## Webhooks and server

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `POST /api/webhooks/youtube`, `/api/webhooks/transcribe` | `X-API-KEY` header equal to `WEBHOOK_SECRET` | Callbacks from the Lambdas in `infrastructure/`: `{project_id, video_id}` and `{project_id, transcript}`; CSRF-exempt |
| `GET /server/health` | public | `SELECT 1` plus the `alembic_version` check against the migration head; 200 with the checks, or 503 naming the failing one (`database`, `migrations`). Used by `deploy.sh` and Route 53; see [infrastructure_and_devops.md](infrastructure_and_devops.md#7-route-53-health-check) |
| `GET /server/live` | public | Liveness only, no database access |
| `GET /static/<file>` | public | Flask's static route over `STATIC_FOLDER` in `config.py` |
| `GET /static/sounds/<file>` | public | Development fallback for the sounds in `frontend/public/static/sounds` |
| `GET /`, `GET /<path>` | public | SPA catch-all: renders `frontend/dist/index.html` through `utilities/spa.py` when a build exists, else a JSON 404; `/api/*` paths that match no route get a JSON 404. The deployed SPA is served from S3 and CloudFront, not Flask; in development the Vite server proxies API paths to Flask |
