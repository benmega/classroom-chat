---
name: Login Automation
description: Authenticate agents in the application. Holds the /dev-login role map and the login form selectors.
---
# Login Automation Skill

> [!IMPORTANT]
> The login procedure (the default `/dev-login` path, the rules against guessing or inventing credentials, and when the standard `/login` form is allowed) lives in the [`login` skill](../login/SKILL.md). This skill only holds the reference data that skill points to.

## `/dev-login` Roles

| Role | Maps to Username |
| :--- | :--- |
| `admin` | `ben` |
| `student` | `blossomstudent01` |
| `parent` | `test_parent` |

---

## Standard `/login` Form (For Login/Signup Feature Testing Only)

Use **only** when the task goal is to verify that the login or signup UI works correctly (Path B of the `login` skill).

| Field | Value |
| :--- | :--- |
| **URL** | `http://localhost:5173/login` |
| **Username Field** | `#usernameOrEmail` |
| **Password Field** | `#password` |
| **Submit Button** | `#login-submit-btn` |

Ask the user for the username and password. Never write credentials in this file.

> [!NOTE]
> If the login field selectors change, update this skill accordingly.
