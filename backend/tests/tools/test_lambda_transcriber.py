"""The transcriber leaves no video in /tmp, which a warm Lambda container keeps."""

import importlib.util
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

TRANSCRIBER = Path(__file__).resolve().parents[3] / "infrastructure" / "lambda_transcriber" / "lambda_function.py"
EVENT = {"Records": [{"s3": {"bucket": {"name": "videos"}, "object": {"key": "uploads/lesson.mp4"}}}]}


@pytest.fixture
def transcriber(monkeypatch, tmp_path):
    s3, model, requests = MagicMock(), MagicMock(), MagicMock()
    s3.head_object.return_value = {"Metadata": {"project_id": "1"}, "ETag": "etag"}
    s3.download_file.side_effect = lambda bucket, key, path: Path(path).write_bytes(b"video")
    model.transcribe.return_value = {"text": "words"}
    monkeypatch.setitem(sys.modules, "boto3", SimpleNamespace(client=lambda name: s3))
    monkeypatch.setitem(sys.modules, "whisper", SimpleNamespace(load_model=lambda name: model))
    monkeypatch.setitem(sys.modules, "requests", requests)
    monkeypatch.setenv("WEBHOOK_URL", "https://app.example.test/hook")
    monkeypatch.setenv("WEBHOOK_SECRET", "test-secret")
    spec = importlib.util.spec_from_file_location("lambda_transcriber_under_test", TRANSCRIBER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.WORK_DIR = str(tmp_path / "work")
    return module, model


def test_the_downloaded_video_is_removed_after_transcription(transcriber, tmp_path):
    module, _ = transcriber

    module.lambda_handler(EVENT, None)

    assert list(tmp_path.iterdir()) == []


def test_the_downloaded_video_is_removed_when_transcription_fails(transcriber, tmp_path):
    module, model = transcriber
    model.transcribe.side_effect = RuntimeError("bad video")

    with pytest.raises(RuntimeError):
        module.lambda_handler(EVENT, None)

    assert list(tmp_path.iterdir()) == []


def test_a_video_left_by_a_timed_out_invocation_is_removed(transcriber, tmp_path):
    module, _ = transcriber
    (tmp_path / "work").mkdir()
    (tmp_path / "work" / "earlier.mp4").write_bytes(b"video")

    module.lambda_handler(EVENT, None)

    assert list(tmp_path.iterdir()) == []
