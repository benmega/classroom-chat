"""
The 142210dada8a migration adds users.totp_secret and users.totp_last_step, can
run twice, keeps the rows and downgrades cleanly.
"""

import importlib.util
import pathlib

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


def _load_migration():
    path = next(
        pathlib.Path(__file__).resolve().parents[1].glob("migrations/versions/142210dada8a_*.py")
    )
    spec = importlib.util.spec_from_file_location("mig_142210dada8a", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_adds_and_drops_the_columns():
    migration = _load_migration()
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE users (id INTEGER PRIMARY KEY, username VARCHAR(50))"))
        conn.execute(sa.text("INSERT INTO users VALUES (1, 'one')"))
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
            migration.upgrade()
            rows = conn.execute(sa.text("SELECT id, totp_secret, totp_last_step FROM users")).all()
            assert rows == [(1, None, None)]
            migration.downgrade()
            migration.downgrade()
        assert conn.execute(sa.text("SELECT * FROM users")).all() == [(1, "one")]
    engine.dispose()
