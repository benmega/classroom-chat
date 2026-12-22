"""
The 39f391ff7765 migration adds challenges.sequence and backfills it from id.
A re-run must not overwrite an order an admin has already set.
"""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

# classrooms as the revision expects to find it; challenges with sequence present
SCHEMA_WITH_SEQUENCE = """
CREATE TABLE "challenges" (
    id INTEGER NOT NULL,
    slug VARCHAR(255) NOT NULL,
    sequence INTEGER,
    PRIMARY KEY (id)
);
CREATE TABLE "classrooms" (
    id INTEGER NOT NULL,
    name VARCHAR(100) NOT NULL,
    course_id VARCHAR(64),
    url VARCHAR(255) NOT NULL DEFAULT '',
    PRIMARY KEY (id)
);
"""

# challenges as they were before the column existed
SCHEMA_WITHOUT_SEQUENCE = """
CREATE TABLE "challenges" (
    id INTEGER NOT NULL,
    slug VARCHAR(255) NOT NULL,
    PRIMARY KEY (id)
);
CREATE TABLE "classrooms" (
    id INTEGER NOT NULL,
    name VARCHAR(100) NOT NULL,
    course_id VARCHAR(64),
    url VARCHAR(255) NOT NULL DEFAULT '',
    PRIMARY KEY (id)
);
"""


@pytest.fixture
def migration():
    path = next(
        pathlib.Path(__file__).resolve().parents[1].glob(
            "migrations/versions/39f391ff7765_*.py"
        )
    )
    spec = importlib.util.spec_from_file_location("mig_39f391ff7765", path)
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)
    return mig


@pytest.fixture
def conn():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        yield connection
    engine.dispose()


def _run(conn, step):
    """Run a migration's upgrade the way Alembic does, with `op` bound."""
    with Operations.context(MigrationContext.configure(conn)):
        step()


def _sequences(conn):
    return sorted(
        tuple(r)
        for r in conn.execute(sa.text("SELECT id, sequence FROM challenges"))
    )


def test_upgrade_keeps_admin_set_sequence(conn, migration):
    # Column already present and admins have reordered the challenges.
    conn.connection.driver_connection.executescript(SCHEMA_WITH_SEQUENCE)
    conn.execute(
        sa.text(
            "INSERT INTO challenges (id, slug, sequence) VALUES "
            "(1, 'a', 30), (2, 'b', 10), (3, 'c', 20)"
        )
    )

    _run(conn, migration.upgrade)

    assert _sequences(conn) == [(1, 30), (2, 10), (3, 20)]


def test_upgrade_backfills_sequence_when_column_is_added(conn, migration):
    conn.connection.driver_connection.executescript(SCHEMA_WITHOUT_SEQUENCE)
    conn.execute(
        sa.text("INSERT INTO challenges (id, slug) VALUES (1, 'a'), (2, 'b')")
    )

    _run(conn, migration.upgrade)

    assert _sequences(conn) == [(1, 1), (2, 2)]
