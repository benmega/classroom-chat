"""The mail forwarder reports a message SES refuses instead of failing and being retried."""

import importlib.util
import io
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from botocore.exceptions import ClientError

FORWARDER = Path(__file__).resolve().parents[3] / "infrastructure" / "ses_forwarder" / "lambda_function.py"
EVENT = {"Records": [{"s3": {"bucket": {"name": "inbound"}, "object": {"key": "msg1"}}}]}


@pytest.fixture
def forwarder(monkeypatch):
    clients = {"ses": MagicMock(), "s3": MagicMock()}
    monkeypatch.setitem(sys.modules, "boto3", SimpleNamespace(client=lambda name: clients[name]))
    spec = importlib.util.spec_from_file_location("ses_forwarder_under_test", FORWARDER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module, clients["ses"], clients["s3"]


def _stored(s3, raw):
    s3.get_object.return_value = {"Body": io.BytesIO(raw)}


def test_a_small_message_is_forwarded(forwarder):
    module, ses, s3 = forwarder
    _stored(s3, b"From: a@example.test\r\nSubject: hi\r\n\r\nbody")

    module.lambda_handler(EVENT, None)

    ses.send_raw_email.assert_called_once()
    ses.send_email.assert_not_called()


def test_a_message_over_the_ses_limit_is_reported_not_sent(forwarder):
    module, ses, s3 = forwarder
    _stored(s3, b"Subject: big\r\n\r\n" + b"x" * module.SES_MAX_MESSAGE_BYTES)

    module.lambda_handler(EVENT, None)

    ses.send_raw_email.assert_not_called()
    ses.send_email.assert_called_once()
    assert "s3://inbound/msg1" in ses.send_email.call_args.kwargs["Message"]["Body"]["Text"]["Data"]


def _client_error(code):
    return ClientError({"Error": {"Code": code, "Message": "no"}}, "SendRawEmail")


def test_a_rejected_message_is_reported_not_retried(forwarder):
    module, ses, s3 = forwarder
    _stored(s3, b"Subject: hi\r\n\r\nbody")
    ses.send_raw_email.side_effect = _client_error("MessageRejected")

    module.lambda_handler(EVENT, None)

    ses.send_email.assert_called_once()


def test_any_other_ses_error_still_raises_for_the_retry(forwarder):
    module, ses, s3 = forwarder
    _stored(s3, b"Subject: hi\r\n\r\nbody")
    ses.send_raw_email.side_effect = _client_error("Throttling")

    with pytest.raises(ClientError):
        module.lambda_handler(EVENT, None)

    ses.send_email.assert_not_called()
