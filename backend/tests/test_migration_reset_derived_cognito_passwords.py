"""The reset_derived_cognito_passwords migration replaces only the sub-derived local passwords."""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from werkzeug.security import check_password_hash, generate_password_hash

SCHEMA = """
CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username VARCHAR(50) NOT NULL,
    cognito_sub VARCHAR(50),
    password_hash VARCHAR(256)
);
"""


@pytest.fixture
def migration():
    path = next(
        pathlib.Path(__file__).resolve().parents[1].glob(
            "migrations/versions/c8d41e7a2b96_*.py"
        )
    )
    spec = importlib.util.spec_from_file_location("mig_c8d41e7a2b96", path)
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


def _add(conn, user_id, sub, password):
    conn.execute(
        sa.text("INSERT INTO users VALUES (:id, :name, :sub, :hash)"),
        {"id": user_id, "name": f"u{user_id}", "sub": sub, "hash": generate_password_hash(password)},
    )


def _hash(conn, user_id):
    return conn.execute(sa.text("SELECT password_hash FROM users WHERE id = :id"), {"id": user_id}).scalar()


def test_replaces_the_derived_password_and_nothing_else(migration, conn):
    _add(conn, 1, "sub-1", "cognito_sub-1")
    _add(conn, 2, "sub-2", "chosen-by-parent")
    _add(conn, 3, None, "cognito_sub-3")
    before = {i: _hash(conn, i) for i in (2, 3)}

    migration.reset_derived_passwords(conn, sa.inspect(conn))

    assert not check_password_hash(_hash(conn, 1), "cognito_sub-1")
    assert _hash(conn, 2) == before[2]
    assert _hash(conn, 3) == before[3]


def test_skips_a_database_without_the_columns(migration):
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.connection.driver_connection.executescript("CREATE TABLE users (id INTEGER PRIMARY KEY);")
        migration.reset_derived_passwords(connection, sa.inspect(connection))
    engine.dispose()
