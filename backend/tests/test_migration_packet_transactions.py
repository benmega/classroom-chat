"""The a47c1e90b3d5 migration adds packet_transactions, seeds it from approved
project awards, can run twice, and downgrades cleanly."""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

SCHEMA = """
CREATE TABLE users (id INTEGER NOT NULL, username VARCHAR(50) NOT NULL, PRIMARY KEY (id));
CREATE TABLE projects (
    id INTEGER NOT NULL,
    name VARCHAR(100) NOT NULL,
    user_id INTEGER NOT NULL,
    packets_awarded DOUBLE DEFAULT '0.0' NOT NULL,
    status VARCHAR(20) DEFAULT 'pending' NOT NULL,
    created_at DATETIME,
    PRIMARY KEY (id)
);
INSERT INTO users VALUES (1, 'one');
INSERT INTO projects VALUES
  (1, 'Approved', 1, 0.5, 'approved', '2026-11-01 10:00:00'),
  (2, 'Pending', 1, 0.0, 'pending', '2026-11-02 10:00:00'),
  (3, 'Zero award', 1, 0.0, 'approved', '2026-11-03 10:00:00'),
  (4, 'Sent back', 1, 0.0, 'rejected', '2026-11-04 10:00:00');
"""


@pytest.fixture
def migration():
    path = next(pathlib.Path(__file__).resolve().parents[1].glob("migrations/versions/a47c1e90b3d5_*.py"))
    spec = importlib.util.spec_from_file_location("mig_a47c1e90b3d5", path)
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)
    return mig


@pytest.fixture
def conn():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.connection.driver_connection.executescript(SCHEMA)
        yield connection
    engine.dispose()


def _run(conn, step):
    with Operations.context(MigrationContext.configure(conn)):
        step()


def _rows(conn):
    return conn.execute(
        sa.text("SELECT user_id, amount, reason, timestamp FROM packet_transactions ORDER BY id")
    ).all()


def test_it_follows_the_previous_head(migration):
    assert migration.down_revision == "142210dada8a"


def test_upgrade_creates_the_table_with_its_indexes(migration, conn):
    _run(conn, migration.upgrade)

    inspector = sa.inspect(conn)
    assert {c["name"] for c in inspector.get_columns("packet_transactions")} == {
        "id", "user_id", "amount", "reason", "timestamp"
    }
    assert {i["name"] for i in inspector.get_indexes("packet_transactions")} == {
        "ix_packet_transactions_user_id", "ix_packet_transactions_timestamp"
    }


def test_upgrade_seeds_the_approved_awards(migration, conn):
    _run(conn, migration.upgrade)

    assert _rows(conn) == [(1, 0.5, "Project approved: Approved", "2026-11-01 10:00:00")]


def test_upgrade_twice_seeds_once(migration, conn):
    _run(conn, migration.upgrade)
    _run(conn, migration.upgrade)

    assert len(_rows(conn)) == 1


def test_downgrade_drops_the_table(migration, conn):
    _run(conn, migration.upgrade)
    _run(conn, migration.downgrade)
    _run(conn, migration.downgrade)

    assert "packet_transactions" not in sa.inspect(conn).get_table_names()
