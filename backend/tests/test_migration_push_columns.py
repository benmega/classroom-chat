"""
The d7e2b94a1c58 migration adds users.news_at and parent_devices.push_address, can run
twice, keeps the rows and downgrades cleanly.
"""

import importlib.util
import pathlib

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


def _load_migration():
    path = next(
        pathlib.Path(__file__).resolve().parents[1].glob("migrations/versions/d7e2b94a1c58_*.py")
    )
    spec = importlib.util.spec_from_file_location("mig_d7e2b94a1c58", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_adds_and_drops_the_columns():
    migration = _load_migration()
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE users (id INTEGER PRIMARY KEY)"))
        conn.execute(sa.text("CREATE TABLE parent_devices (id INTEGER PRIMARY KEY)"))
        conn.execute(sa.text("INSERT INTO users VALUES (1)"))
        conn.execute(sa.text("INSERT INTO parent_devices VALUES (2)"))
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
            migration.upgrade()
            assert conn.execute(sa.text("SELECT id, news_at FROM users")).all() == [(1, None)]
            devices = conn.execute(sa.text("SELECT id, push_address FROM parent_devices")).all()
            assert devices == [(2, None)]
            [index] = sa.inspect(conn).get_indexes("users")
            assert (index["name"], index["column_names"]) == ("ix_users_news_at", ["news_at"])
            migration.downgrade()
            migration.downgrade()
        assert conn.execute(sa.text("SELECT * FROM users")).all() == [(1,)]
        assert conn.execute(sa.text("SELECT * FROM parent_devices")).all() == [(2,)]
    engine.dispose()
