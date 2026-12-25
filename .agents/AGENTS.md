Do not replace dynamic React Router Link destinations with hardcoded strings unless explicitly instructed. Always review the router configuration in App.jsx before making routing changes to prevent route collisions.

## Docs

- Docs are not a journal. No changelogs, status diaries, merge logs, revert steps or test plans in the repo: open work is in GitHub issues and the PR list, what changed is in `git log`, and what is not done goes in the PR description.
- `README.md` is the five-minute entry point for someone new. It holds no status entries.
- Key architectural and design decisions are recorded, with a one-line reason, in the doc for their area (listed in `docs/README.md`): hosting, cookies and migrations in `docs/infrastructure_and_devops.md`, Bit Shift in `docs/EDUCATIONAL_DESIGN.md`, student tests in `docs/student_tests.md`, and so on. A changed decision is edited to say what holds now. Tweaks, wording, bug fixes and test fixes are not decisions: the commit is their record.
- A design doc (such as `docs/student_tests.md`) is for a new feature or a change in how something works. Edit it only when a change makes it wrong.
- One fact, one home: link, do not restate. A change that makes a doc wrong fixes it in the same PR, by rewriting the sentence that is wrong, not by adding a correction beside it.
- Write what stays true: absolute dates, no running counts; for live state, say where to look.
- `docs/infrastructure_and_devops.md` keeps its section numbers: code and tests cite "section 8" for database migrations.
