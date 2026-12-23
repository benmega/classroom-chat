"""scripts/autosave.py snapshots the working tree without touching it."""

import importlib.util
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "autosave.py"

pytestmark = pytest.mark.skipif(not SCRIPT.exists(), reason="repository scripts are not present")


@pytest.fixture(scope="module")
def autosave():
    spec = importlib.util.spec_from_file_location("autosave_under_test", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def repo(tmp_path, monkeypatch):
    for key, value in {
        "GIT_AUTHOR_NAME": "t",
        "GIT_AUTHOR_EMAIL": "t@example.invalid",
        "GIT_COMMITTER_NAME": "t",
        "GIT_COMMITTER_EMAIL": "t@example.invalid",
    }.items():
        monkeypatch.setenv(key, value)

    def run(*args):
        return subprocess.run(
            ["git", *args], cwd=tmp_path, check=True, capture_output=True, text=True
        ).stdout

    run("init", "-q", "-b", "work")
    (tmp_path / "tracked.txt").write_text("one\n")
    run("add", "tracked.txt")
    run("commit", "-q", "-m", "first")
    return tmp_path, run


def test_snapshot_keeps_the_working_tree_branch_and_stash_as_they_were(autosave, repo):
    path, run = repo
    (path / "tracked.txt").write_text("two\n")
    (path / "notes.txt").write_text("untracked\n")

    assert autosave.snapshot(cwd=path) == "autosave/work"

    assert run("branch", "--show-current").strip() == "work"
    assert (path / "tracked.txt").read_text() == "two\n"
    assert (path / "notes.txt").read_text() == "untracked\n"
    assert run("stash", "list") == ""
    assert run("status", "--porcelain").splitlines() == [" M tracked.txt", "?? notes.txt"]
    assert run("show", "autosave/work:notes.txt") == "untracked\n"
    assert run("show", "autosave/work:tracked.txt") == "two\n"


def test_each_snapshot_is_added_on_top_of_the_earlier_ones(autosave, repo):
    path, run = repo
    (path / "tracked.txt").write_text("two\n")
    autosave.snapshot(cwd=path)
    (path / "tracked.txt").write_text("three\n")
    autosave.snapshot(cwd=path)

    assert len(run("rev-list", "work..autosave/work").split()) == 2
    assert run("show", "autosave/work~1:tracked.txt") == "two\n"
    assert run("rev-parse", "work").strip() == run("rev-parse", "autosave/work~2").strip()


def test_nothing_is_committed_when_nothing_changed(autosave, repo):
    path, run = repo

    assert autosave.snapshot(cwd=path) is None
    (path / "tracked.txt").write_text("two\n")
    autosave.snapshot(cwd=path)
    assert autosave.snapshot(cwd=path) is None
    assert len(run("rev-list", "work..autosave/work").split()) == 1


def test_a_detached_head_is_reported(autosave, repo):
    path, run = repo
    run("checkout", "-q", "--detach")

    with pytest.raises(RuntimeError):
        autosave.snapshot(cwd=path)
