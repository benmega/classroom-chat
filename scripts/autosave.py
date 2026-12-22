"""Snapshot the working tree to autosave/<branch> every ten minutes.

A snapshot is built with git plumbing from a temporary index and added as a new commit on
top of the previous snapshot, so the checked-out branch, the real index, the stash and the
working tree (untracked files included) are never touched, and earlier snapshots stay on
the autosave branch.
"""

import os
import subprocess
import tempfile
import time

INTERVAL_SECONDS = 600


def git(*args, env=None, cwd=None):
    """Run git, raise on a non-zero exit and return stdout without the trailing newline."""
    result = subprocess.run(
        ["git", *args],
        check=True,
        capture_output=True,
        text=True,
        env=env,
        cwd=cwd,
    )
    return result.stdout.rstrip("\n")


def git_ok(*args, cwd=None):
    return subprocess.run(["git", *args], capture_output=True, cwd=cwd).returncode == 0


def snapshot(cwd=None):
    """Commit the working tree to autosave/<branch>; return the branch, or None when nothing changed."""
    branch = git("branch", "--show-current", cwd=cwd)
    if not branch:
        raise RuntimeError("detached HEAD: no branch to name the autosave branch after")
    autosave_ref = f"refs/heads/autosave/{branch}"

    with tempfile.TemporaryDirectory() as scratch:
        env = {**os.environ, "GIT_INDEX_FILE": os.path.join(scratch, "index")}
        git("add", "-A", env=env, cwd=cwd)
        tree = git("write-tree", env=env, cwd=cwd)

    has_autosave = git_ok("rev-parse", "--verify", "--quiet", autosave_ref, cwd=cwd)
    parent = git("rev-parse", autosave_ref if has_autosave else "HEAD", cwd=cwd)
    if git("rev-parse", f"{parent}^{{tree}}", cwd=cwd) == tree:
        return None

    commit = git("commit-tree", tree, "-p", parent, "-m", f"Autosave {time.time()}", cwd=cwd)
    git("update-ref", autosave_ref, commit, cwd=cwd)
    return f"autosave/{branch}"


def autosave():
    print("Autosave daemon started...")
    while True:
        time.sleep(INTERVAL_SECONDS)
        try:
            saved = snapshot()
        except (subprocess.CalledProcessError, RuntimeError) as e:
            detail = (getattr(e, "stderr", "") or "").strip()
            print(f"Autosave error: {e} {detail}".strip())
            continue
        if saved:
            print(f"Saved to {saved}")


if __name__ == "__main__":
    autosave()
