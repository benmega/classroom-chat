"""
The 39f391ff7765 migration numbers the challenges only when it adds the sequence
column: a replay (stamp base, then upgrade) keeps the order an admin chose.
"""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

SCHEMA = """
CREATE TABLE challenges (id INTEGER PRIMARY KEY, name VARCHAR(100) NOT NULL{extra});
CREATE TABLE classrooms (id VARCHAR(64) PRIMARY KEY, name VARCHAR(100) NOT NULL);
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


def _create(conn, extra=""):
    for statement in SCHEMA.format(extra=extra).strip().split(";"):
        if statement.strip():
            conn.exec_driver_sql(statement)


def _upgrade(conn, migration):
    with Operations.context(MigrationContext.configure(conn)):
        migration.upgrade()


def _sequences(conn):
    rows = conn.exec_driver_sql("SELECT id, sequence FROM challenges ORDER BY id")
    return [tuple(row) for row in rows]


def test_a_new_sequence_column_is_numbered_by_id(conn, migration):
    _create(conn)
    conn.exec_driver_sql("INSERT INTO challenges (id, name) VALUES (1, 'a'), (2, 'b')")

    _upgrade(conn, migration)

    assert _sequences(conn) == [(1, 1), (2, 2)]


def test_an_existing_order_survives_a_replay(conn, migration):
    _create(conn, extra=", sequence INTEGER")
    conn.exec_driver_sql(
        "INSERT INTO challenges (id, name, sequence) VALUES (1, 'a', 9), (2, 'b', NULL)"
    )

    _upgrade(conn, migration)

    assert _sequences(conn) == [(1, 9), (2, None)]
