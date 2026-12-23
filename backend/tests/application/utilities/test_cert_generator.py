from unittest.mock import MagicMock, patch

import pytest
from application.utilities.cert_generator import generate_certificate


def test_generate_certificate_default():
    # Test generating a certificate without a valid template path, returning bytes
    pdf_bytes = generate_certificate(None, None, "John Doe")
    assert isinstance(pdf_bytes, bytes)
    assert len(pdf_bytes) > 0

@patch('application.utilities.cert_generator.os.path.exists')
@patch('application.utilities.cert_generator.pymupdf.open')
def test_generate_certificate_with_template(mock_pymupdf_open, mock_exists):
    mock_exists.return_value = True

    mock_doc = MagicMock()
    mock_page = MagicMock()
    mock_page.rect.width = 842
    mock_doc.__getitem__.return_value = mock_page
    mock_pymupdf_open.return_value = mock_doc

    # Test generating a certificate with a template, saving to output path
    generate_certificate("dummy_template.pdf", "output.pdf", "Jane Doe")

    mock_doc.save.assert_called_once_with("output.pdf")
    mock_doc.close.assert_called_once()

    mock_page.insert_text.assert_called_once()
    assert mock_page.insert_text.call_args.args[1] == "Jane Doe"

@patch('application.utilities.cert_generator.os.path.exists')
@patch('application.utilities.db_helpers.get_canonical_course_slug')
@patch('application.utilities.db_helpers.resolve_course_id')
@patch('application.utilities.cert_generator.pymupdf.open')
def test_generate_certificate_course_id_fallback(mock_pymupdf_open, mock_resolve, mock_slug, mock_exists):
    # First exists call is for template_path_or_course_id (returns False)
    # Second exists call is for possible_path (returns True)
    mock_exists.side_effect = [False, True, True]

    mock_slug.return_value = "canonical-slug"
    mock_resolve.return_value = "mongo-id"

    mock_doc = MagicMock()
    mock_page = MagicMock()
    mock_page.rect.width = 842
    mock_doc.__getitem__.return_value = mock_page
    mock_pymupdf_open.return_value = mock_doc

    generate_certificate("invalid_path", None, "Alice")

    assert mock_page.insert_text.call_args.args[1] == "Alice"
    mock_doc.write.assert_called_once()
    mock_doc.close.assert_called_once()


@pytest.mark.parametrize("to_file", [False, True])
def test_generate_certificate_writes_the_name_onto_the_template(tmp_path, to_file):
    import pymupdf

    template = tmp_path / "template.pdf"
    src = pymupdf.open()
    src.new_page(width=842, height=595).insert_text((50, 50), "Course template marker")
    src.save(str(template))
    src.close()
    out = tmp_path / "out.pdf"

    result = generate_certificate(str(template), str(out) if to_file else None, "Jane Doe")

    with pymupdf.open(str(out)) if to_file else pymupdf.open(stream=result, filetype="pdf") as doc:
        text = doc[0].get_text()
    assert "Course template marker" in text  # the template was used, not the default page
    assert "Jane Doe" in text


def test_generate_certificate_corrupt_template_falls_back_to_default(tmp_path, caplog):
    bad = tmp_path / "bad.pdf"
    bad.write_bytes(b"fake pdf content")

    with caplog.at_level("WARNING"):
        pdf_bytes = generate_certificate(str(bad), None, "John Doe")

    assert pdf_bytes.startswith(b"%PDF")
    assert "could not be used as a PDF" in caplog.text


def test_generate_certificate_corrupt_template_saves_default_to_output(tmp_path):
    import pymupdf

    bad = tmp_path / "bad.pdf"
    bad.write_bytes(b"fake pdf content")
    out = tmp_path / "out.pdf"

    assert generate_certificate(str(bad), str(out), "John Doe") is None
    with pymupdf.open(str(out)) as doc:
        assert "John Doe" in doc[0].get_text()


def test_generate_certificate_resolves_course_id_from_configured_dir(test_app, tmp_path):
    import pymupdf

    templates_dir = tmp_path / "tpl"
    templates_dir.mkdir()
    src = pymupdf.open()
    src.new_page(width=500, height=400)
    src.save(str(templates_dir / "zz-9.pdf"))
    src.close()

    with test_app.app_context():
        test_app.config["CERTIFICATE_TEMPLATES_DIR"] = str(templates_dir)
        try:
            pdf_bytes = generate_certificate("zz-9", None, "Jane")
        finally:
            test_app.config.pop("CERTIFICATE_TEMPLATES_DIR", None)

    with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
        assert doc[0].rect.width == 500


def test_a_long_name_is_shrunk_to_stay_on_the_page():
    import pymupdf

    name = "Bartholomew Maximilian Featherstonehaugh-Cholmondeley Montgomery"
    page = pymupdf.open(stream=generate_certificate(None, None, name), filetype="pdf")[0]

    words = page.get_text("words")
    name_words = [w for w in words if w[3] > 150]
    assert name_words
    assert min(w[0] for w in name_words) >= 0
    assert max(w[2] for w in name_words) <= page.rect.width
