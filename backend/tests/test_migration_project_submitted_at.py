"""
The f2b7c9d4a1e8 migration adds projects.submitted_at, can run twice, keeps the rows and
downgrades cleanly.
"""

import importlib.util
import pathlib

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


def _load_migration():
    path = next(
        pathlib.Path(__file__).resolve().parents[1].glob("migrations/versions/f2b7c9d4a1e8_*.py")
    )
    spec = importlib.util.spec_from_file_location("mig_f2b7c9d4a1e8", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_adds_and_drops_the_column():
    migration = _load_migration()
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE projects (id INTEGER PRIMARY KEY, name VARCHAR(100))"))
        conn.execute(sa.text("INSERT INTO projects VALUES (1, 'one')"))
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
            migration.upgrade()
            assert conn.execute(sa.text("SELECT id, submitted_at FROM projects")).all() == [(1, None)]
            migration.downgrade()
            migration.downgrade()
        assert conn.execute(sa.text("SELECT * FROM projects")).all() == [(1, "one")]
    engine.dispose()
