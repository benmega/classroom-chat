"""The committed certificate templates must match their course and carry no student name."""
import os
import re

import pymupdf
import pytest
from application.utilities.cert_generator import DEFAULT_TEMPLATES_DIR

HEADINGS = {
    "cs-1": "INTRODUCTION TO COMPUTER SCIENCE",
    "cs-2": "COMPUTER SCIENCE 2",
    "cs-3": "COMPUTER SCIENCE 3",
    "cs-4": "COMPUTER SCIENCE 4",
    "gd-1": "GAME DEVELOPMENT 1",
    "gd-2": "GAME DEVELOPMENT 2",
    "wd-1": "WEB DEVELOPMENT 1",
    "oz-1": "CHAPTER 1:",
    "oz-2": "CHAPTER 2:",
    "oz-3": "CHAPTER 3:",
}


def _lines(slug):
    with pymupdf.open(os.path.join(DEFAULT_TEMPLATES_DIR, f"{slug}.pdf")) as doc:
        text = doc[0].get_text()
    # Headings are letter-spaced, and PyMuPDF versions space them differently:
    # compare with all whitespace removed.
    return [re.sub(r"\s+", "", line) for line in text.splitlines()]


def test_every_committed_template_is_checked():
    on_disk = {f[:-4] for f in os.listdir(DEFAULT_TEMPLATES_DIR) if f.endswith(".pdf")}
    assert on_disk == set(HEADINGS)


@pytest.mark.parametrize("slug,heading", HEADINGS.items())
def test_template_heading_matches_course(slug, heading):
    lines = _lines(slug)
    assert any(line.startswith("FOR" + heading.replace(" ", "")) for line in lines), lines[:4]


@pytest.mark.parametrize("slug", HEADINGS)
def test_template_has_no_sample_student_name(slug):
    lines = _lines(slug)
    assert lines[0] == "CERTIFICATEOFCOMPLETION"
    assert lines[1].startswith("FOR"), f"leftover text under the title: {lines[1]!r}"
