"""The c5d7e2a41f86 migration adds store_items.perk_key, fills it from the perk
names, can run twice, and downgrades cleanly."""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

SCHEMA = """
CREATE TABLE store_items (
    id INTEGER NOT NULL,
    name VARCHAR(128) NOT NULL,
    description TEXT NOT NULL,
    base_price DOUBLE NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (name)
);
INSERT INTO store_items VALUES
  (1, 'Chat Font Color', 'd', 1.0),
  (2, 'Permanent Double Duck', 'd', 2.0),
  (3, 'Something Else', 'd', 3.0);
"""


@pytest.fixture
def migration():
    path = next(pathlib.Path(__file__).resolve().parents[1].glob("migrations/versions/c5d7e2a41f86_*.py"))
    spec = importlib.util.spec_from_file_location("mig_c5d7e2a41f86", path)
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


def _keys(conn):
    return conn.execute(sa.text("SELECT name, perk_key FROM store_items ORDER BY id")).all()


def test_it_follows_the_previous_head(migration):
    assert migration.down_revision == "a47c1e90b3d5"


def test_upgrade_fills_the_keys_and_can_run_twice(migration, conn):
    _run(conn, migration.upgrade)
    _run(conn, migration.upgrade)

    assert _keys(conn) == [
        ("Chat Font Color", "chat_font"),
        ("Permanent Double Duck", "double_duck"),
        ("Something Else", None),
    ]
    indexes = sa.inspect(conn).get_indexes("store_items")
    assert [(i["name"], bool(i["unique"])) for i in indexes] == [("ix_store_items_perk_key", True)]


def test_upgrade_keeps_a_key_already_set(migration, conn):
    _run(conn, migration.upgrade)
    conn.execute(sa.text("UPDATE store_items SET name = 'Renamed' WHERE id = 1"))
    _run(conn, migration.upgrade)

    assert _keys(conn)[0] == ("Renamed", "chat_font")


def test_downgrade_drops_the_column(migration, conn):
    _run(conn, migration.upgrade)
    _run(conn, migration.downgrade)
    _run(conn, migration.downgrade)

    assert conn.execute(sa.text("SELECT id, name FROM store_items ORDER BY id")).all() == [
        (1, "Chat Font Color"),
        (2, "Permanent Double Duck"),
        (3, "Something Else"),
    ]
    assert sa.inspect(conn).get_indexes("store_items") == []
