"""The files other checks read must be in the repository.

Those checks skip when their file is absent, for copies that hold only the backend. In a git
checkout an absent file means it was moved or renamed, and the checks would silently stop running.
"""

from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]

pytestmark = pytest.mark.skipif(
    not (REPO_ROOT / ".git").exists(), reason="not a checkout of the whole repository"
)


@pytest.mark.parametrize(
    "path",
    [
        ".github/scripts/agent_coder.py",
        ".github/scripts/analyze_issue.py",
        ".github/scripts/requirements.txt",
        ".github/workflows/ai-coder.yml",
        ".github/workflows/deploy.yml",
        ".github/workflows/pip-audit.yml",
        "deploy.sh",
        "frontend/src/admin/adminSchema.js",
        "infrastructure/ec2/gunicorn-benmega.service",
        "infrastructure/nginx/api-blossom.benmega.com.conf",
        "scripts/autosave.py",
    ],
)
def test_file_read_by_a_check_is_present(path):
    assert (REPO_ROOT / path).is_file(), f"{path} is missing: update the checks that read it"
