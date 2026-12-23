import logging
import os
import pathlib
import re

from openai import OpenAI

logger = logging.getLogger(__name__)

EXCLUDED_DIRS = {".git", "__pycache__", ".github", "node_modules", "venv"}


def get_directory_summary(root_dir=".", exclude=None):
    """Provides the full file tree so the architect knows where files live."""
    exclude = exclude or EXCLUDED_DIRS
    summary = []
    for path in sorted(pathlib.Path(root_dir).rglob("*")):
        if any(part in exclude for part in path.parts):
            continue
        depth = len(path.parts) - 1
        summary.append(f"{'  ' * depth}- {path.name}{'/' if path.is_dir() else ''}")
    return "\n".join(summary)


def _relevance(path, issue_text, issue_words):
    """How strongly the issue text points at ``path``: named by path, by file name, or by word."""
    if path.as_posix().lower() in issue_text:
        return (2, 0)
    stem = path.stem.lower()
    if re.search(rf"(?<![\w-]){re.escape(path.name.lower())}(?![\w-])", issue_text):
        return (1, 0)
    words = re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])", path.stem)
    return (0, len(issue_words.intersection({stem, *(w.lower() for w in words)})))


def get_file_headers(root_dir=".", limit=50, issue_text=""):
    """Reads the first 10 lines of the files the issue most likely means.

    Files the issue names come first, then files sharing words with it, then the
    rest by path, so the choice never depends on filesystem order.
    """
    extensions = {".js", ".jsx", ".py", ".html", ".css"}
    root = pathlib.Path(root_dir)
    issue_text = issue_text.lower()
    issue_words = set(re.findall(r"[a-z]{4,}", issue_text))
    candidates = []
    for path in root.rglob("*"):
        relative = path.relative_to(root)
        if path.suffix in extensions and not any(
            part.startswith(".") or part in EXCLUDED_DIRS for part in relative.parts
        ):
            candidates.append((path, _relevance(relative, issue_text, issue_words)))
    candidates.sort(key=lambda c: (-c[1][0], -c[1][1], c[0].as_posix()))

    context = []
    for path, _ in candidates:
        if len(context) >= limit:
            break
        try:
            with open(path, "r", encoding="utf-8") as f:
                header = "".join([f.readline() for _ in range(10)])
                context.append(f"FILE: {path}\nCONTENT SUMMARY:\n{header}\n---")
        except (UnicodeDecodeError, PermissionError, OSError) as exc:
            logger.debug("Skipped file %s: %s", path, exc)
    return "\n".join(context)


def main():
    client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))

    issue_title = os.getenv("ISSUE_TITLE", "No Title")
    issue_body = os.getenv("ISSUE_BODY", "No Description")

    # Context Gathering
    repo_structure = get_directory_summary()
    file_metadata = get_file_headers(issue_text=f"{issue_title}\n{issue_body}")

    system_prompt = """You are a Senior System Architect. Your goal is to triage GitHub issues with surgical precision.

    RULES:
    1. PRIORITIZE CLUES: If an Admin or User mentions a specific file, start your investigation there.
    2. DETECT DYNAMIC UI: If the issue involves elements that appear after a page loads (like chat messages), assume the issue is with JS Event Delegation or re-initialization.
    3. MINIMIZE SCOPE: Do not suggest backend changes unless the frontend logic is proven correct.
    4. CLASSIFY SIZE: Identify if the issue is 'XS' (one line fix), 'S' (one file), 'M' (multiple files), or 'L' (architectural)."""

    user_prompt = f"""
    Analyze the following issue and provide a Targeted Implementation Plan.

    ### ISSUE:
    Title: {issue_title}
    Description: {issue_body}

    ### REPO STRUCTURE:
    {repo_structure}

    ### FILE CONTEXT (First 10 lines):
    {file_metadata}

    ### OUTPUT FORMAT:
    1. **Size Estimate**: [XS/S/M/L] and why.
    2. **Root Cause Analysis**: Hypothesize exactly why it's failing.

    ---PLAN---
    (Provide a numbered list of steps for the coding agent)

    ---FILES TO EXAMINE---
    (List the exact file paths to be modified)
    """

    response = client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    )
    print(response.choices[0].message.content)


if __name__ == "__main__":
    main()
