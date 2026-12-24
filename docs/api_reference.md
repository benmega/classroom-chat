# API Reference

Endpoints by blueprint; blueprints are registered in `backend/application/routes/__init__.py` (and `sandbox_bp` in `application/__init__.py`). Paths below include the blueprint prefix. For the live list, run from `backend/`:

```bash
python -c "from application import create_app; app = create_app(); [print(r.rule, sorted(r.methods)) for r in sorted(app.url_map.iter_rules(), key=lambda r: r.rule)]"
```

Access column: `public` (no session needed), `login` (any signed-in user; routes that check the session inline answer 401 the same way), `admin` (`role == admin`, 401 or 403 otherwise), or the named role. Auth, CSRF, rate limits and the response envelope are in [backend_design.md](backend_design.md#auth-and-access). Frontend pages are in [route_map.md](route_map.md).

Timestamps in responses and socket payloads are ISO 8601 UTC with a trailing `Z`, from `to_utc_iso` in `backend/application/utilities/helper_functions.py`. The generic admin CRUD returns column values as stored. The frontend reads timestamps through `parseServerDate` in `frontend/src/utils/formatters.js`.

## Response format

Routes decorated with `@api_response` return `{"status": "success" | "error", "data": ..., "error": null | "text"}`. For an error status `error` is always a string; a dict body with `error` or `message` supplies it and its other keys sit beside it (for example `{"conflict": true, "current_owner": "..."}`). Routes marked "plain" in the tables below return their own JSON shape or a file; check the handler before relying on the envelope. Most `/user`, `/api/achievements`, `/api/shop`, `/message`, `/api/course-requests` and `/api/admin` routes are plain.

## Auth and session

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET`, `POST /user/login` | public | Starts a session; returns the user and any daily currency awarded. For an admin it starts no session and answers `two_factor: verify`, or `setup` with `secret` and a `qr` data URI. POST limited to 10/minute and 100/hour per address |
| `POST /user/login/two-factor` | public | An admin's code step: `{code}` from the authenticator; answers like a login. 401 `Wrong code.`, or `expired: true` when the password step must be redone (after 5 minutes). Limited per address and to 10 per 10 minutes and 30/hour per account |
| `POST /user/signup` | public | Creates an unapproved student (an admin approves first); 5/minute, 30/hour |
| `POST /user/logout` | public | Ends the session and disconnects the user's sockets. CSRF-checked unless the session already expired |
| `GET /user/api/auth/status` | public | Current user, or the signed-out answer |
| `POST /user/api/auth/tutorial/complete` | login | Marks the onboarding tutorial done |
| `POST /api/session/heartbeat` | login | Presence heartbeat; 401 without a session or when the account is gone. Plain |
| `POST /api/auth/cognito/register`, `/verify`, `/login`, `/forgot-password`, `/confirm-forgot-password` | public | Parent sign-in through AWS Cognito; 503 when Cognito is not configured, 429 when Cognito throttles, 502 when it fails for a reason other than what was sent. Register, resend, login and forgot-password are rate limited per address. Plain |
| `GET`, `POST /dev-login`, `/api/dev-login` | local only | Log in as `admin`, `student` or `parent` without credentials. Registered only when `FLASK_ENV` is `development` or `testing`; also requires DEBUG and a localhost client |

## Profile, projects, uploads (`/user`)

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /user/profile`, `/user/profile/<slug>` | login, public | Own profile (401 when signed out); public profile by slug |
| `GET /user/profile/<slug>/course-progress` | public | Only what the learning-path pages read: course progress, projects, certificates, achievements |
| `GET`, `POST /user/edit_profile` | login | Profile fields and skills |
| `GET /user/api/parent-code` | login | The student's connect code for parents |
| `GET`, `POST /user/project/new`, `/user/project/edit/<id>` | login | Multipart project form, below. Edit: owner or admin |
| `POST /user/api/profile-picture`, `/user/api/profile-wallpaper` | login | Multipart image upload |
| `GET /user/profile_pictures/<file>`, `/user/profile_wallpapers/<file>`, `/user/project_images/<file>` | public | Stored images; plain |
| `GET /user/project_files/<file_id>/<filename>` | public | A project file, below |
| `GET /user/api/users/search` | login | User search |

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
| `GET /message/api/feed` | login | Global, classroom and direct messages for the user (admins see all unless `classroom_id` is given). `limit` clamped to 1-100 (default 50); page back with `before_id` |
| `GET /message/api/unread-count` | login | `{count, latest_id}` over the newest 50 visible messages; `count` is those newer than `last_read_id` |
| `GET /message/api/me/context` | login | The user's classrooms (with sandbox state); for admins also the messageable users |
| `DELETE /message/delete_message/<id>` | author or admin | Marks the message struck and emits `message_deleted` |

Chat runs over Socket.IO (`backend/application/socket_events.py`): the client emits `send_message`, the server emits `message_received` to the target rooms. Other server events: `user_status_change`, `classroom_enrolled`, `activity_resolved`, `achievement_unlocked`, `user_updated`, `message_deleted`, `sandbox_status_changed`. There is no HTTP send route and no typing event.

`send_message` takes an optional `reply_to_id`. The server then ignores the targeting sent with it and addresses the reply so that nobody who could not see the original receives it (`application/services/reply_service.py`), which is why `reply_to` (`{id, user_name, content, is_deleted}`) can be shown to every viewer of the reply.

## Economy

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `POST /duck_trade/submit_trade` | login | Bit Shift trade. JSON only: `digital_ducks`, `bit_ducks` and `byte_ducks` (each a list of 8 places holding 0 or 1; the bit places plus 128 times the byte places must equal `digital_ducks`); anything else is 400 |
| `GET /api/shop/items`, `POST /api/shop/purchase/<item_id>`, `PUT /api/shop/configure` | login | Store items, purchases, perk settings. A perk is owned while the user's `has_*` flag is set. An admin revoking it removes the purchase, and refunds the item's current price only if asked (the price paid is not recorded) |

## Classrooms, courses, challenges

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `POST /api/classroom/join` | login | Join with a classroom code |
| `GET /api/classroom/mine` | login | The user's classrooms |
| `POST /api/course-requests/submit` | login | Student request to change course track. Plain |
| `GET /api/course-requests/pending` | admin | Pending requests. Plain |
| `POST /api/course-requests/<id>/approve`, `/reject` | admin | Review a request. Plain |
| `GET`, `POST /challenge/submit` | login | Challenge claim (honor system); CSRF-exempt, CORS for codecombat.com and ozaria.com. Answers 401 when signed out. A `GET` with `url` is the bookmarklet and answers 403 without the Auto Challenge Claimer perk |
| `GET /api/me/activity` | login | The student's merged activity timeline: challenges, certificates, files, course requests |
| `POST /api/submissions` | login | Work upload (multipart `file`); 10/minute, 30/day; executable types are refused |
| `GET /api/project-templates` | login | Templates |
| `POST /api/project-templates`, `PUT`, `DELETE /api/project-templates/<id>`, `POST /api/project-templates/upload-image` | admin | Template CRUD and thumbnail upload. `project_type` is `code` (default) or `3d`, else 400; a `PUT` without it keeps the type |

## Sandbox and level games (`/api`)

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /api/classrooms/<id>/sandbox-status` | login | `{sandbox_active, activated_at}`; plain |
| `GET /api/student/classrooms/<id>/sandbox-games` | login | Games unlocked for the student; enrolled student, admin or observer; plain |
| `POST /api/admin/classrooms/<id>/sandbox/toggle` | admin | Toggle or set sandbox mode; emits `sandbox_status_changed` |
| `GET`, `DELETE /api/admin/level-games` | admin | List or clear level games |
| `POST /api/admin/level-games/upload-csv`, `GET /api/admin/level-games/sample-csv` | admin | Import from CSV; sample file |

## Achievements and certificates (`/api/achievements`)

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /all` | login | All achievements with the user's progress; evaluates new awards |
| `GET /check` | login | Evaluate awards and skills now |
| `POST /add`, `PUT /edit/<id>` | admin | Create or edit an achievement and its badge |
| `POST /submit_certificate` | login | Submit a certificate URL for review, with an optional PDF (`400` when it is not a readable one) |
| `GET /view_certificate/<id>`, `/download_certificate/<id>` | public | Certificate PDF. An approved one is public by design, so it can be shared; a pending or rejected one is only for its owner and admins. `404` when there is no file |
| `GET /admin/certificates` | admin | Review queue. Enveloped |
| `POST /admin/certificates/reviewed/<id>`, `/reject/<id>`, `/reviewed/all` | admin | Review actions |
| `GET /admin/certificates/download_all` | admin | Zip of the pending certificates; `missing.txt` in it lists those without a file, `404` when none has one |
| `GET /admin/certificate_templates`, `/admin/certificate_templates/<course_id>/view` | admin | Certificate templates per course |
| `POST /admin/certificate_templates/<course_id>/upload`, `/test_generate` | admin | Replace a template; render a test certificate |

## Notes

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `POST /notes/upload` | login | Note image (`note` or `note_image`); 200/day |
| `POST /notes/kiosk-upload` | admin | Upload a note for the student given in `student_id`; 500/day |
| `GET /notes/view/<filename>` | login | Owner, linked parent, admin or observer; a file with no note row is admin-only; 500/minute |
| `POST /notes/delete/<id>` | owner or admin | Delete a note |

## Parents and observers (`/api/parents`)

All enveloped.

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /children` | parent, observer | Linked students (observers get every student) |
| `GET /students` | observer, admin | Paginated student roster (`page`, `per_page` up to 100, `search`) |
| `GET /student/<id>/report`, `/student/<id>/history` | linked parent, observer | Report card and history |
| `POST /connect/code` | parent | Link a student by connect code |
| `POST /disconnect/<student_id>` | parent | Unlink |
| `POST /contact-teacher` | parent | Send a message to the admins |

## Student tests (`/api/quizzes`)

Enveloped; logic in `services/quiz_service.py`; behaviour in [student_tests.md](student_tests.md).

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `GET /api/quizzes` | login | Tests open to the caller with their attempts, `in_progress_attempt_id` and `can_start` |
| `POST /api/quizzes/<slug>/attempts` | student | Start, or resume the attempt in progress (201 new, 200 resumed). 403 for parents and observers, and after a submit when retakes are off; 404 for an unknown, inactive or unassigned test; 30/minute |
| `GET /api/quizzes/attempts/<id>` | owner, admin, observer, linked parent | State (owner, open), summary (others, open) or result (submitted). The review (key, explanations) goes to admins and linked parents, and to the owner only when the test has `reveal_answers` |
| `PATCH /api/quizzes/attempts/<id>` | owner | Save `answers`, `flagged`, `elapsed_seconds`; 409 when submitted or past the deadline (30 s grace); 240/minute |
| `POST /api/quizzes/attempts/<id>/submit` | owner | Grade server-side and pay first-attempt ducks; 409 when already submitted; 30/minute |
| `GET /api/quizzes/students/<student_id>/attempts` | admin, observer, linked parent | A student's attempt summaries |
| `GET`, `POST /api/quizzes/admin` | admin | All tests with counts; create a test |
| `PUT /api/quizzes/admin/<slug>/assignments` | admin | Replace assignments: `{classroom_ids, student_ids}`; both empty opens the test to everyone |
| `PATCH /api/quizzes/admin/<slug>` | admin | Change `is_active`, `reveal_answers`, `allow_retakes`, `time_limit_minutes` |
| `GET /api/quizzes/admin/results` | admin | Attempt summaries filtered by `quiz`, `status` (`submitted` or `in_progress`), `classroom_id`; newest 500, `truncated` is true when older ones were left out |
| `DELETE /api/quizzes/admin/attempts/<id>` | admin | Delete an attempt so the student can retake |

## Admin (`/api/admin`)

All `admin`. Modules are in `backend/application/routes/admin/`; routes are plain unless marked.

| Module | Endpoints |
| :--- | :--- |
| `dashboard_routes.py` | `GET /dashboard`, `/logs`, `/transactions`, `/export/transactions` (both take `currency`: `ducks` by default, `packets` or `all`; and the filters `type`, `search`, `date`), `/review_counts` (all but the export enveloped). Transaction dates and the chart's are read in the caller's zone, `tz` (IANA name), else at `tz_offset` minutes behind UTC |
| `user_mgmt.py` | Users: `GET /users`, `GET`, `PUT`, `POST /user/<id>` (`pronouns`: `she/her`, `he/him`, `they/them` or blank; only admin responses carry it), `POST /create_user`, `/remove_user`, `/reset_password`, `/adjust_ducks`, `/adjust_packets`, `/approve_user/<id>`, `/reject_user/<id>`, `/user/<id>/toggle-chat`, `GET /pending_users`, `/student_activity`. Connect codes: `GET /user/<id>/connection_card`, `/classrooms/<id>/connection_cards`. Classrooms: `GET /classrooms`, `GET`, `PUT`, `DELETE /classrooms/<id>`, `GET /classrooms/<id>/join-code`, `POST /classrooms/<id>/join-code/regenerate`, `POST /classrooms/<id>/enroll`, `/unenroll`. Parents: `GET /parents/<id>/children`, `POST /parents/<id>/link/<student_id>`, `/unlink/<student_id>`, `GET /students/<id>/parents`, `/parents/connections`. Progress: `POST /user/<id>/pass_chapter_preview`, `/pass_chapter`, `/generate_certificate` |
| `project_routes.py` | `GET /manage-projects`; `POST /handle-project-review/<id>`; `POST /generate-project-comment/<id>` (parent-facing comment drafted with OpenAI from the project's code, video transcript and the student's pronouns, they/them when none are on record; returns `data.comment`, saves nothing; 60/hour; 503 without `OPENAI_API_KEY`, 502 when OpenAI fails); `POST /assign-project` (optional `project_type`, else the matching template's type, else `code`; any other value is 400) |
| `challenge_mgmt.py` | `POST /challenges/bulk_add`, `/challenges/add`, `PUT /challenges/edit/<id>`, `/challenges/reorder`, `DELETE /challenges/<id>`, `GET /challenges/<course_id>`, `/challenges/all_grouped` (enveloped) |
| `submission_routes.py` | `GET /submissions`, `GET /submissions/<id>/download`, `POST /submissions/<id>/mark-reviewed`, `DELETE /submissions/<id>` |
| `parent_message_routes.py` | `GET /parent-messages`, `POST /parent-messages/<id>/resolve` (enveloped) |
| `trade_routes.py` | `GET /pending_trades`, `POST /trade_action` |
| `config_routes.py` | `POST /toggle-message-sending`, `/update_duck_multiplier`, `/add-banned-word`; `GET`, `PUT /comment-prompt` (the "Generate comment" instructions; saving the built-in text goes back to the default; enveloped) |
| `advanced_ops.py` | `POST /advanced/purge-history` (enveloped) |
| `crud_routes.py` | Generic resource CRUD under `/api/admin/crud`: `GET /schema/<resource>`, `GET`, `POST /<resource>`, `GET`, `PUT`, `DELETE /<resource>/<id>`. Backs the react-admin panel at `/admin/advanced-crud` |

The "Generate comment" prompt (`application/services/comment_generator.py`) is a part the server writes (the student's name, pronouns and the rule for using them, code and transcript) followed by the instructions an admin can edit, so that an edit cannot lose the student's data. In the instructions only `{subject}`, `{object}` and `{possessive}` are filled in, so that a wording change cannot break on other braces. The built-in instructions are not stored, so that later changes to them still apply.

## Webhooks and server

| Method and path | Access | Notes |
| :--- | :--- | :--- |
| `POST /api/webhooks/youtube`, `/api/webhooks/transcribe` | `X-API-KEY` header equal to `WEBHOOK_SECRET` | Callbacks from the Lambdas in `infrastructure/`; CSRF-exempt |
| `GET /server/health` | public | `SELECT 1` plus the `alembic_version` check against the migration head; 200 with the checks, or 503 naming the failing one (`database`, `migrations`). Used by `deploy.sh` and Route 53; see [infrastructure_and_devops.md](infrastructure_and_devops.md#7-route-53-health-check) |
| `GET /server/live` | public | Liveness only, no database access |
| `GET /static/sounds/<file>` | public | Development fallback for the sounds in `frontend/public/static/sounds` |
| `GET /`, `GET /<path>` | public | SPA catch-all: renders `frontend/dist/index.html` through `utilities/spa.py` when a build exists, else a JSON 404; `/api/*` paths that match no route get a JSON 404. The deployed SPA is served from S3 and CloudFront, not Flask; in development the Vite server proxies API paths to Flask |
