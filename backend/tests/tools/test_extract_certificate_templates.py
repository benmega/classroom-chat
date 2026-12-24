"""
Tests for tools/extract_certificate_templates.py: a template is committed to a public
repository, so it is only written when the sample student's name is gone from it.
"""

import importlib.util
from pathlib import Path

import pymupdf
import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "tools" / "extract_certificate_templates.py"

# Baselines: the name band is 195 < y < 245
TITLE_Y, NAME_Y, BELOW_BAND_Y, COURSE_Y = 100, 225, 300, 340


@pytest.fixture(scope="module")
def tool():
    spec = importlib.util.spec_from_file_location("extract_certificate_templates_under_test", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _sample(folder, *pages):
    """A sample certificate; each page is a list of (baseline, text)."""
    path = folder / "Zyxa_CS1.pdf"
    with pymupdf.open() as doc:
        for lines in pages:
            page = doc.new_page(width=842, height=595)
            for y, text in lines:
                page.insert_text((200, y), text, fontsize=30)
        doc.set_metadata({"title": "Certificate for Zyxa Quill"})
        doc.save(path)
    return path


def _page(name_y=NAME_Y, extra=()):
    return [(TITLE_Y, "CERTIFICATE"), (name_y, "Zyxa Quill"), (COURSE_Y, "Computer Science 1"), *extra]


def test_the_name_is_removed_from_the_template(tool, tmp_path):
    output = tmp_path / "out.pdf"

    assert tool.process_template(str(_sample(tmp_path, _page(), _page())), str(output))

    with pymupdf.open(output) as doc:
        assert doc.page_count == 1
        text = doc[0].get_text()
        assert "Zyxa" not in text and "Quill" not in text
        assert "CERTIFICATE" in text and "Computer Science 1" in text
        assert not doc.metadata["title"]


@pytest.mark.parametrize(
    "lines",
    [
        # The layout moved: nothing is in the band
        _page(name_y=BELOW_BAND_Y),
        # Another line sits in the band while the name is elsewhere
        _page(name_y=BELOW_BAND_Y, extra=[(NAME_Y, "Awarded to")]),
        # The name is repeated outside the band
        _page(extra=[(BELOW_BAND_Y, "Well done, Zyxa Quill")]),
    ],
)
def test_nothing_is_saved_when_the_name_would_stay(tool, tmp_path, capsys, lines):
    output = tmp_path / "out.pdf"
    output.write_bytes(b"the previous template")

    assert not tool.process_template(str(_sample(tmp_path, lines)), str(output))

    assert output.read_bytes() == b"the previous template"
    assert "FAIL" in capsys.readouterr().out


def test_the_run_fails_when_a_template_was_not_saved(tool, tmp_path, monkeypatch):
    samples = tmp_path / "mockups"
    samples.mkdir()
    _sample(samples, _page(name_y=BELOW_BAND_Y))
    monkeypatch.setattr(tool, "LOCAL_MOCKUPS_DIR", str(samples))
    monkeypatch.setattr(tool, "ONEDRIVE_CC_DIR", str(tmp_path / "none"))
    monkeypatch.setattr(tool, "OUTPUT_DIR", str(tmp_path / "templates"))
    monkeypatch.setattr(tool, "CC_FILES", {"Zyxa_CS1.pdf": "cs-1"})
    monkeypatch.setattr(tool, "OZARIA_FILES", {})

    with pytest.raises(SystemExit, match="cs-1"):
        tool.main()

    assert not (tmp_path / "templates" / "cs-1.pdf").exists()
