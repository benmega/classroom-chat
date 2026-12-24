"""
The d2a7c9f3b6e1 migration drops the unused courses.default_challenge_value and
keeps every course.
"""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


@pytest.fixture
def migration():
    path = next(
        pathlib.Path(__file__).resolve().parents[1].glob(
            "migrations/versions/d2a7c9f3b6e1_*.py"
        )
    )
    spec = importlib.util.spec_from_file_location("mig_d2a7c9f3b6e1", path)
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)
    return mig


@pytest.fixture
def conn():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE courses (id VARCHAR(64) PRIMARY KEY, name VARCHAR(255) NOT NULL, "
            "default_challenge_value INTEGER DEFAULT 0)"
        )
        connection.exec_driver_sql("INSERT INTO courses VALUES ('a', 'A', 1.5)")
        yield connection
    engine.dispose()


def _columns(conn):
    return [column["name"] for column in sa.inspect(conn).get_columns("courses")]


def _courses(conn):
    return [tuple(row) for row in conn.exec_driver_sql("SELECT id, name FROM courses")]


def test_the_column_is_dropped_once_and_the_courses_stay(conn, migration):
    with Operations.context(MigrationContext.configure(conn)):
        migration.upgrade()
        migration.upgrade()

    assert _columns(conn) == ["id", "name"]
    assert _courses(conn) == [("a", "A")]

    with Operations.context(MigrationContext.configure(conn)):
        migration.downgrade()

    assert _columns(conn) == ["id", "name", "default_challenge_value"]
