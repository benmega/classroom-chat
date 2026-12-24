# Issue workflow and agent skills

Issues live in GitHub Issues for `benmega/classroom-chat` and are driven with the `gh` CLI. Each agent skill is one `.agents/skills/<name>/SKILL.md`.

## Labels

Use `bug`, `enhancement`, `documentation`, plus optional `priority:critical|high|medium|low` and `type:*` (`gh label list` shows what exists). Never add `ai-plan` or `ai-draft`: they start the automated AI run in `.github/workflows/ai-coder.yml` (scripts in `.github/scripts/`).

## Skills

| Skill | Use |
| --- | --- |
| `test-ui-desktop`, `test-ui-mobile` | Audit the UI at one viewport class, file each bug as an issue |
| `extract-issues` | Turn a review transcript into issues |
| `solve-issue` | Locate, fix and close one open issue |
| `solve-all-issues` | Run `solve-issue` across the open issues, listing those that need an owner decision |
| `login`, `login_automation` | Sign in as admin, student or parent (dev-login); the second holds the role map and form selectors |
| `cleanup-code`, `cleanup-comments`, `remove-dead-code` | Tech debt, stale comments, unreferenced code |
| `git-review` | Post-mortem analysis of recently merged branches |
| `polish-ui` | Critique and redesign one UI element against the aesthetic guidelines |
| `preflight-check` | Run the preflight script (tests, lint, build) and fix what fails |
| `request-assets` | Build a wishlist (CSV) of missing images, icons and sounds for a human to supply |

## Discovery

1. Explore the routes at desktop and mobile viewports in a browser, signed in through `login`.
2. Check for duplicates: `gh issue list --state open --search "<keywords>"`.
3. File each bug: `gh issue create --title "Short description" --label bug --body-file issue.md`. The body has Description, Requirements, Repro Steps and Verification Results.

## Resolution

1. Pick an issue with `gh issue list --state open` (oldest or highest priority); read it with `gh issue view <number>`.
2. Fix it in `frontend` or `backend` and verify (pytest, vitest, UI check).
3. Open a PR whose body contains `Fixes #<number>`; the issue closes when the change reaches `main`, the default branch. Comment the root cause and changed files (`gh issue comment <number> --body-file notes.md`).
4. File a new issue for any remaining work and link it from the original.
