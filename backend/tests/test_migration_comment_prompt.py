"""The 6a2f8d4c1b73 migration adds configuration.comment_prompt, keeps the row and its
CHECK constraint, can run twice and downgrades cleanly."""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


def _load_migration():
    path = next(
        pathlib.Path(__file__).resolve().parents[1].glob("migrations/versions/6a2f8d4c1b73_*.py")
    )
    spec = importlib.util.spec_from_file_location("mig_6a2f8d4c1b73", path)
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)
    return mig


def _columns(conn):
    return [c["name"] for c in sa.inspect(conn).get_columns("configuration")]


def test_upgrade_and_downgrade():
    migration = _load_migration()
    engine = sa.create_engine("sqlite://")
    with engine.connect() as conn, Operations.context(MigrationContext.configure(conn)):
        migration.upgrade()  # no table yet: nothing to do
        conn.execute(
            sa.text(
                "CREATE TABLE configuration (id INTEGER NOT NULL PRIMARY KEY, duck_multiplier FLOAT, "
                "CONSTRAINT ck_configuration_singleton CHECK (id = 1))"
            )
        )
        conn.execute(sa.text("INSERT INTO configuration VALUES (1, 2.5)"))

        migration.upgrade()
        migration.upgrade()
        row = conn.execute(sa.text("SELECT duck_multiplier, comment_prompt FROM configuration")).one()
        assert tuple(row) == (2.5, None)

        migration.downgrade()
        migration.downgrade()
        assert _columns(conn) == ["id", "duck_multiplier"]
        with pytest.raises(sa.exc.IntegrityError):
            conn.execute(sa.text("INSERT INTO configuration VALUES (2, 1)"))
    engine.dispose()
