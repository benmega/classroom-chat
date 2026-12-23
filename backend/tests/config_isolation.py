"""Undo app config changes: the test app lives for the whole session."""

import contextlib


@contextlib.contextmanager
def restoring_config(app):
    saved = dict(app.config)
    try:
        yield
    finally:
        for key in set(app.config) - set(saved):
            del app.config[key]
        app.config.update(saved)
