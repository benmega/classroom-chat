# Student Tests

Multiple-choice tests that students take in the app. Three ship with the code (Computer Science, grades 3-5, 6-8 and 9-11), loaded from JSON files by `flask seed`. Admins can also create tests in the app. Table columns are in [database_schema.md](database_schema.md); endpoints in [api_reference.md](api_reference.md).

## 1. Overview

| Role | Where | What |
|-|-|-|
| Student, admin | `/tests` | Tests open to the viewer, with question count, time limit and past scores; Start, Resume or Retake |
| Student, admin | `/tests/:slug` | Take the test |
| Student | `/tests/results/:attemptId` | Own result |
| Parent | `/parent/report/:studentId` | "Tests" section of the report card (hidden without attempts); result at `/parent/tests/results/:attemptId` |
| Admin | `/admin/tests`, `/admin/tests/new` | Settings, assignment, results table, CSV export, create |
| Admin | `/admin/users/:userId` | "Tests" table on a student's page; result at `/admin/tests/results/:attemptId` |

- Parents and observers cannot take tests (`403`). A parent who opens `/tests` is redirected to the parent dashboard.
- Results come only from the `/api/quizzes` endpoints: not the public profile, chat, activity feed, course progress or user objects.
- `QuizResultView` shows score, correct/wrong/skipped, a per-domain table, the duck reward and, when allowed, the question review with an All/Incorrect/Correct filter.

## 2. Taking a test

- Start: `POST /api/quizzes/<slug>/attempts` creates an attempt or returns the open one (one open attempt per student per test, enforced by a partial unique index). Reopening resumes with saved answers, flags and elapsed time, less those of a question or option removed since. An inactive test cannot be started, resumed, saved or submitted (`404`); taking a test off a student or classroom mid-attempt does not stop that attempt.
- Questions: one at a time with Prev/Next, a Flag toggle and a numbered palette. Options are radio buttons.
- Autosave: `PATCH /api/quizzes/attempts/<id>` with `answers`, `flagged` and `elapsed_seconds`, sent 800 ms after the last change, every 15 s, and on `visibilitychange`/`pagehide`. One save is in flight at a time; the header shows Saving / Saved / Not saved.
- Clock: without a limit it counts up from the server's elapsed time. With a limit it counts down the time the server says is left (`deadline` minus `server_now`, both in the attempt state), so a wrong device clock does not move it; it turns red in the last 60 s and submits itself at zero (one retry after 5 s on failure).
- Deadline: fixed at start as `started_at` plus the limit at that moment; a later change of the limit does not reach an open attempt. It is wall-clock time; `elapsed_seconds` counts only time on the page and never decreases (range 0 to 86400); the server caps it at the time since `started_at` plus the grace period, so a client cannot report more.
- Grace: a save or submit up to 30 s past the deadline (`GRACE_SECONDS`) counts. After that a save returns `409` with `expired: true`, and a submit grades the saved answers and ignores its body.
- Submit: confirmation ("N unanswered" / "All answered"), then `POST .../attempts/<id>/submit`. The page opens the result and refreshes the user for the duck balance.
- Retakes: with Retakes off, a student with a submitted attempt gets `403` on start. With it on, each start after a submit makes a new attempt and earlier results stay.

## 3. Grading

- Server-side only. While an attempt is open, questions are sent without `answer` or `explanation`; the key appears only in a Result.
- Submit is one conditional `UPDATE ... WHERE submitted_at IS NULL` that stores final answers, snapshot and score together. Of two racing submits one wins and the other gets `409`; a save racing a submit cannot change graded answers.
- Snapshot: `quiz_attempts.graded` holds `{"<number>": {answer, selected, domain}}` per question. Results read from it, so editing the key or adding or deleting questions later never changes an old score or domain breakdown. Question text is read live; a deleted question still counts but is missing from the review.
- Score: `correct_count`, `total_count`, `score_percent` (whole number, halves up). Unanswered counts as skipped and not correct.

## 4. Review visibility

| Viewer | Score and domains | Review (key, explanations, diagrams) |
|-|-|-|
| Owner | always | only when "Answers shown" is on |
| Admin, observer, linked parent | always | always |
| Anyone else | `403` | `403` |

The submit response follows the same rule (admins always get the review). While an attempt is open the owner gets its state; admins, observers and linked parents get a summary with no answers.

## 5. Duck reward

- A student's first submitted attempt at a test pays 1 duck per correct answer; retakes pay nothing. No perk multiplier applies. Admins, parents and observers are not paid.
- `quiz_rewards` (unique on `user_id, quiz_id`) is written in the same transaction as the first submit, even for 0 ducks. It outlives the attempt, so deleting an attempt for a retake never makes ducks payable again, and racing submits pay once.
- The credit is a `DuckTransaction` with reason `Test: <slug>`; `quiz_attempts.ducks_awarded` holds the amount.

## 6. Admin

`/admin/tests` has one row per test, inactive ones included. Each change saves at once and reverts on failure.

| Setting | Column | Effect |
|-|-|-|
| Active | `is_active` | Off: hidden from students, cannot be started or resumed; results stay readable |
| Answers shown | `reveal_answers` | Off: the owner sees score and domains but no review |
| Retakes | `allow_retakes` | Off: one submitted attempt per student |
| Time limit (min) | `time_limit_minutes` | Empty or 1-600; read when an attempt starts |
| Assigned | `quiz_assignments` | See below |

`PATCH /api/quizzes/admin/<slug>` accepts only the four settings and rejects wrong types with `400`. The seed never overwrites them (section 9).

Assignment: a test with no assignment rows is open to every student. With rows, it is open only to the students and classrooms named (`PUT /api/quizzes/admin/<slug>/assignments`; students only; empty lists reopen it to all). Parents see tests open to any of their children. A test that stops being open to a student still lists their earlier attempts, and an attempt already open can be resumed; starting a new one gives `404`.

Creating a test: `/admin/tests/new` (`POST /api/quizzes/admin`) takes a title, description and questions with 2-8 lettered options, an answer, an optional topic (default "General") and explanation, up to 200 questions. A JSON or CSV file can be imported into the form (`testImportParser.js`). The slug is made from the title (`-2`, `-3` if taken). A new test is inactive, so assign it and switch it on. It has no diagrams.

Results table: student, test, score, %, time, submitted date or "In progress", delete. Filters: test and status. The API returns the 500 newest attempts (`RESULTS_LIMIT`) with a `truncated` flag, which the page shows as a last row, and also takes `classroom_id`, which the page does not use.

CSV: exports the rows shown (filters apply) as `test_results.csv` with Student, Username, Test, Correct, Total, Percent, Seconds, Submitted. Papa Parse `escapeFormulae: true` prefixes cells starting with `=`, `+`, `-` or `@`.

Delete: removes an attempt after confirmation. The student can start again even with retakes off, since no submitted attempt is left; the reward is not paid again.

## 7. Data model

Models in `backend/application/models/quiz.py`; migrations `4c9a7e2b51d3_student_tests.py` (tables) and `7d3e1f9a2c64_quiz_assignments.py`.

- `quizzes`: `slug` unique, the settings columns, `sort_order`, `source_url`.
- `quiz_questions`: `number` unique per quiz; `options` JSON `{"A": "text"}`; `answer` one letter; `diagram_html`.
- `quiz_attempts`: `answers` `{"<number>": "<letter>"}`, `flagged` list of numbers, `deadline`, `submitted_at` (null while open), score columns, `graded`, `ducks_awarded`; partial unique index `uq_quiz_attempts_one_open_per_user_quiz`.
- `quiz_rewards`: unique `(user_id, quiz_id)`.
- `quiz_assignments`: one row per quiz and student or classroom (a check constraint requires exactly one of the two).

Deleting a quiz, user or classroom deletes the dependent rows.

## 8. API

Blueprint `quiz_bp` (`routes/quiz_routes.py`) at `/api/quizzes`, login required; logic in `services/quiz_service.py`; client in `frontend/src/api/quizzes.js`.

| Endpoint | Role | Notes |
|-|-|-|
| `GET /` | any | Active tests open to the caller, with their attempts, `in_progress_attempt_id`, `can_start` |
| `POST /<slug>/attempts` | student, admin | `201` new, `200` resumed; `403` parent/observer or retakes off; `404` unknown, inactive or not open to the caller. 30/min |
| `GET /attempts/<id>` | owner, admin, observer, linked parent | State, summary or Result (section 4); `404` for anyone else, as for an unknown id |
| `PATCH /attempts/<id>` | owner | `answers` merged (empty or null letter clears), `flagged` replaced, `elapsed_seconds`. `400` bad payload; `404` test now inactive; `409` submitted or expired. 240/min |
| `POST /attempts/<id>/submit` | owner | Optional final progress; returns the Result; `404` test now inactive; `409` if already submitted. 30/min |
| `GET /students/<id>/attempts` | admin, observer, linked parent | A student's attempt summaries, newest first |
| `GET /admin`, `POST /admin` | admin | List with settings and counts; create |
| `PATCH /admin/<slug>`, `PUT /admin/<slug>/assignments` | admin | Settings; assignment |
| `GET /admin/results` | admin | Query `quiz`, `status`, `classroom_id`; 500 newest, `truncated` flag |
| `DELETE /admin/attempts/<id>` | admin | Delete an attempt |

## 9. Seed data

`backend/application/commands/quiz_data/*.json`, one test per file, loaded by `commands/quiz_seed.py`. `flask seed` runs it as "Seeding student tests", on every deploy (see [infrastructure_and_devops.md](infrastructure_and_devops.md#8-database-migrations)).

```json
{
  "slug": "cs-olympiad-grades-3-5",
  "title": "Computer Science (Grades 3-5)",
  "description": "Hardware, apps, block coding, Python.",
  "sort_order": 1,
  "source_url": "https://codingolympiad.org/documents/CS_3-4-5.pdf",
  "questions": [
    {
      "number": 1,
      "domain": "Hardware & OS",
      "prompt": "What is typically considered to be the most important hardware component in the computer?",
      "options": { "A": "Central Processing Unit (CPU)", "B": "Monitor", "C": "Speaker", "D": "External Hard Drive" },
      "answer": "A",
      "explanation": "The Central Processing Unit (CPU) is the 'brain' of the computer.",
      "diagram_html": null
    }
  ]
}
```

- Tests match by `slug`, questions by `number`. Every question field plus `title`, `description`, `source_url` and `sort_order` are overwritten from the file.
- `is_active`, `reveal_answers`, `allow_retakes`, `time_limit_minutes` and assignments are never touched on an existing test. A new test gets the model defaults: active, answers shown, retakes on, no limit.
- A question whose number left the file is deleted; submitted attempts keep their snapshot. Attempts are never touched, and answers are keyed by number, so renumbering changes what open attempts are graded against.
- Tests made in the admin UI have no file and are never touched.
- Validation runs on all files before anything is written. A problem raises `QuizDataError` naming the file, nothing loads, and `flask seed` prints `Error seeding student tests: ...` and exits non-zero.
    - `slug`, `title`: non-empty text; slugs unique across files. `description`, `source_url`: text or null. `sort_order`: whole number.
    - `questions`: non-empty; `number` a whole number 1-10000, unique in the file; `domain`, `prompt` non-empty; `options` a non-empty object with one-character keys and non-empty text; `answer` one of the keys; `explanation`, `diagram_html` text or null.

## 10. Diagrams

- `diagram_html` is an HTML/SVG fragment per question, rendered by `frontend/src/components/quiz/DiagramFrame.jsx` in `<iframe sandbox="allow-same-origin" srcDoc=...>`. Without `allow-scripts` no script or handler runs; `allow-same-origin` only lets the page measure the content (a `ResizeObserver` sizes the frame). The iframe holds `quizDiagramStyles.js`, so diagram styles never reach the app and app styles never reach the diagram.
- Diagrams cannot use scripts. Inline SVG, inline `style` and Tailwind classes work.
- `quizDiagramStyles.js` is a Tailwind 3.4.17 build (preflight plus utilities) over the class names in the JSON files. A class not in it has no effect, so regenerate after a diagram uses a new one. The app does not use Tailwind and has no build step for this.

Regenerate from the repository root, with these two files in a scratch folder outside the repo:

`in.css`
```css
@tailwind base;
@tailwind components;
@tailwind utilities;
```

`tailwind.config.cjs`
```js
module.exports = {
  content: ['backend/application/commands/quiz_data/*.json'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
    },
  },
};
```

```bash
npx tailwindcss@3.4.17 -c <scratch>/tailwind.config.cjs -i <scratch>/in.css --minify -o <scratch>/out.css
node -e "const fs=require('fs');const f='frontend/src/components/quiz/quizDiagramStyles.js';const head=fs.readFileSync(f,'utf8').split('\n').filter(l=>l.startsWith('//')).join('\n');fs.writeFileSync(f,head+'\nexport default '+JSON.stringify(fs.readFileSync('<scratch>/out.css','utf8').trim())+';\n')"
```

The JSON also holds prose, so a few stray utilities (`block`, `contents`) can appear; they are harmless. Check with `DiagramFrame.test.jsx` and by opening a test with diagrams.

## 11. Adding a test

1. Add `backend/application/commands/quiz_data/<slug>.json` in the format above, with a `sort_order`.
2. For a diagram, put the fragment in `diagram_html`; regenerate the styles if it uses new Tailwind classes (section 10).
3. Run `flask seed` from `backend/` and check the printed counts.
4. Set Active, Answers shown, Retakes, Time limit and Assigned in `/admin/tests`.
5. Update `test_the_shipped_files_are_three_tests_of_thirty_questions` in `backend/tests/app/test_quiz_seed.py`, which pins the shipped files.

To change an existing test, edit its file and run `flask seed`; deploys do this themselves. Content changes need no migration.

Tests: `backend/tests/app/routes/test_quiz_routes.py`, `backend/tests/app/test_quiz_seed.py`, `backend/tests/test_migration_student_tests.py`, `backend/tests/test_migration_quiz_assignments.py`, `frontend/src/pages/Tests/`, `frontend/src/components/quiz/`, `frontend/src/pages/Admin/AdminTests.test.jsx` and `frontend/tests-e2e/student_tests.spec.js`. The e2e spec signs in through `/api/dev-login`, so it needs a development backend with the tests seeded.
