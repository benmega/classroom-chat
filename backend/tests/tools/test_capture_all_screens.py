"""The screenshot script takes every capture it can and reports the ones that failed."""

import importlib.util
import os
import re
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "capture_all_screens.py"


class FakeElement:
    def __init__(self, page):
        self.first = self
        self.page = page

    async def click(self):
        pass


class FakePage:
    """Stands in for a Playwright page: records screenshots and times out on chosen URLs."""

    def __init__(self, run):
        self.run = run
        self.url = None

    async def goto(self, url, **kwargs):
        self.url = url
        if url in self.run.broken:
            raise TimeoutError(f"Timeout loading {url}")

    async def wait_for_timeout(self, milliseconds):
        pass

    async def screenshot(self, path):
        self.run.saved.append(os.path.basename(path))

    def get_by_role(self, role, name):
        # Playwright takes a string or a compiled pattern here, nothing else
        assert isinstance(name, (str, re.Pattern)), name
        return FakeElement(self)

    def get_by_test_id(self, test_id):
        return FakeElement(self)


class FakeBrowser:
    """The playwright object, browser and context in one."""

    def __init__(self):
        self.broken, self.saved = set(), []
        self.chromium = self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def launch(self, **kwargs):
        return self

    async def new_context(self, **kwargs):
        return self

    async def new_page(self):
        return FakePage(self)

    async def close(self):
        pass


@pytest.fixture
def screens(monkeypatch, tmp_path):
    browser = FakeBrowser()
    monkeypatch.setitem(sys.modules, "playwright", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "playwright.async_api", SimpleNamespace(async_playwright=lambda: browser))
    spec = importlib.util.spec_from_file_location("capture_all_screens_under_test", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.OUTPUT_DIR = str(tmp_path)
    module.MOBILE_OUTPUT_DIR = str(tmp_path / "mobile")
    return module, browser


def test_a_run_without_failures_takes_the_modals_too_and_succeeds(screens, capsys):
    module, browser = screens

    assert module.main() == 0

    modals = {"modal_create_user.png", "modal_adjust_ducks.png", "modal_create_class.png"}
    assert modals <= set(browser.saved)
    assert "captured successfully" in capsys.readouterr().out


def test_a_timeout_skips_only_that_page_and_fails_the_run(screens, capsys):
    module, browser = screens
    browser.broken = {"http://localhost:5173/parent/connect", "http://localhost:5173/login"}

    assert module.main() == 1

    out = capsys.readouterr().out
    assert "captured successfully" not in out
    assert "3 screenshot(s) failed: parent_connect_child.png, public_login.png, mobile_login.png" in out
    # The captures after the failed ones still ran, to the end of the mobile section
    assert {"public_signup.png", "mobile_signup.png", "mobile_admin_classes.png"} <= set(browser.saved)
