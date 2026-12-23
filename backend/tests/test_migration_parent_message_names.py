"""
The a7d3e9b15c42 migration adds parent_messages.student_names, can run twice, keeps
the rows and downgrades cleanly.
"""

import importlib.util
import pathlib

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


def _load_migration():
    path = next(
        pathlib.Path(__file__).resolve().parents[1].glob("migrations/versions/a7d3e9b15c42_*.py")
    )
    spec = importlib.util.spec_from_file_location("mig_a7d3e9b15c42", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_adds_and_drops_the_column():
    migration = _load_migration()
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE parent_messages (id INTEGER PRIMARY KEY, body TEXT)"))
        conn.execute(sa.text("INSERT INTO parent_messages VALUES (1, 'one')"))
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
            migration.upgrade()
            rows = conn.execute(sa.text("SELECT id, student_names FROM parent_messages")).all()
            assert rows == [(1, None)]
            migration.downgrade()
            migration.downgrade()
        assert conn.execute(sa.text("SELECT * FROM parent_messages")).all() == [(1, "one")]
    engine.dispose()
