"""
The b8e4f1a29c57 migration indexes lower(helper), and the community count uses it.
"""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

INDEX = "ix_challenge_logs_helper_lower"


@pytest.fixture
def migration():
    path = next(
        pathlib.Path(__file__).resolve().parents[1].glob(
            "migrations/versions/b8e4f1a29c57_*.py"
        )
    )
    spec = importlib.util.spec_from_file_location("mig_b8e4f1a29c57", path)
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)
    return mig


@pytest.fixture
def conn():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE challenge_logs (id INTEGER PRIMARY KEY, user_id INTEGER, helper VARCHAR(100))"
        )
        yield connection
    engine.dispose()


def _plan(conn):
    rows = conn.exec_driver_sql(
        "EXPLAIN QUERY PLAN SELECT count(id) FROM challenge_logs "
        "WHERE lower(helper) = 'someone' AND user_id != 1"
    )
    return " ".join(str(row[-1]) for row in rows)


def test_upgrade_indexes_the_community_count_and_can_be_repeated(conn, migration):
    assert INDEX not in _plan(conn)

    with Operations.context(MigrationContext.configure(conn)):
        migration.upgrade()
        migration.upgrade()

    assert INDEX in _plan(conn)

    with Operations.context(MigrationContext.configure(conn)):
        migration.downgrade()

    # Not the plan again: the driver may hand back the one it has cached
    left = conn.exec_driver_sql("SELECT name FROM sqlite_master WHERE type = 'index'")
    assert [row[0] for row in left] == []
