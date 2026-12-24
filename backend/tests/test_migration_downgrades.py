"""
Downgrades that lost data or failed on a filled table (0e51e941e868, 4b8a6cfe12df),
and the inspector call every guarded migration uses.
"""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

VERSIONS = pathlib.Path(__file__).resolve().parents[1] / "migrations" / "versions"


def _migration(revision):
    path = next(VERSIONS.glob(f"{revision}_*.py"))
    spec = importlib.util.spec_from_file_location(f"mig_{revision}", path)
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
    with Operations.context(MigrationContext.configure(conn)):
        step()


def test_sync_prod_schema_downgrade_works_on_a_filled_store(conn):
    conn.exec_driver_sql("CREATE TABLE users (id INTEGER PRIMARY KEY, animated_border_speed VARCHAR(10))")
    conn.exec_driver_sql("CREATE TABLE messages (id INTEGER PRIMARY KEY, animated_border_speed VARCHAR(10))")
    conn.exec_driver_sql("CREATE TABLE store_items (id INTEGER PRIMARY KEY)")
    conn.exec_driver_sql("INSERT INTO store_items (id) VALUES (1)")

    _run(conn, _migration("0e51e941e868").downgrade)

    rows = conn.exec_driver_sql("SELECT is_crowdfunded, crowdfund_goal FROM store_items").all()
    assert [tuple(row) for row in rows] == [(0, None)]


def test_removing_is_admin_keeps_admins_both_ways(conn):
    migration = _migration("4b8a6cfe12df")
    conn.exec_driver_sql("CREATE TABLE users (id INTEGER PRIMARY KEY, role VARCHAR(20), is_admin BOOLEAN)")
    conn.exec_driver_sql("INSERT INTO users VALUES (1, 'student', 1), (2, 'student', 0)")

    _run(conn, migration.upgrade)
    _run(conn, migration.downgrade)

    rows = conn.exec_driver_sql("SELECT role, is_admin FROM users ORDER BY id").all()
    assert [tuple(row) for row in rows] == [("admin", 1), ("student", 0)]


def test_no_migration_uses_the_deprecated_inspector_constructor():
    assert [p.name for p in VERSIONS.glob("*.py") if "from_engine" in p.read_text(encoding="utf-8")] == []
