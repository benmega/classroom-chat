"""
create_app() builds the schema from the models everywhere but in production.

Production leaves the schema to Alembic (deploy.sh creates a new database and runs
`flask db upgrade`), development also compares the database with the models. Each
test starts real apps on its own empty SQLite file.
"""

import sys
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from application import create_app
from application.config import DevelopmentConfig, ProductionConfig, TestingConfig
from application.constants import GLOBAL_CLASSROOM_ID
from application.extensions import db, scheduler, socketio
from application.models.classroom import Classroom
from application.models.configuration import Configuration
from application.routes.server_info_routes import VERSION_TABLE, migration_heads


@pytest.fixture
def start_app(tmp_path):
    """Start an app with the given config class on this test's SQLite file."""
    uri = f"sqlite:///{(tmp_path / 'startup.db').as_posix()}"
    apps = []

    def start(config_class):
        config = type("StartupConfig", (config_class,), {"SQLALCHEMY_DATABASE_URI": uri})
        with patch.object(scheduler, "start"), patch.object(socketio, "init_app"):
            app = create_app(config)
        apps.append(app)
        return app

    yield start
    for app in apps:
        with app.app_context():
            db.session.remove()
            db.engine.dispose()  # release the file so the folder can be deleted


def _tables(app):
    with app.app_context():
        return set(sa.inspect(db.engine).get_table_names())


def test_production_start_leaves_an_empty_database_empty(start_app, caplog):
    with caplog.at_level("WARNING", logger="application"):
        app = start_app(ProductionConfig)

    assert _tables(app) == set()
    assert "The database has no schema yet" in caplog.text
    # Nothing to compare yet: the drift summary stays quiet
    assert "Database schema drift" not in caplog.text


def test_production_start_survives_a_schema_behind_the_models(start_app, caplog):
    """deploy.sh loads the app before 'flask db upgrade' adds a new column to a table."""
    start_app(TestingConfig)
    with start_app(TestingConfig).app_context():
        db.session.execute(sa.text("ALTER TABLE configuration DROP COLUMN comment_prompt"))
        db.session.commit()

    with caplog.at_level("WARNING", logger="application"):
        app = start_app(ProductionConfig)

    assert "The database schema is behind the models" in caplog.text
    assert app.test_client().get("/server/live").status_code == 200


def test_production_start_does_not_add_a_missing_table(start_app):
    start_app(TestingConfig)  # builds every table
    with start_app(TestingConfig).app_context():
        db.session.execute(sa.text("DROP TABLE skills"))
        db.session.commit()

    app = start_app(ProductionConfig)

    assert "skills" not in _tables(app)
    assert "users" in _tables(app)


def test_production_start_fills_in_the_defaults_once_the_schema_exists(start_app):
    # deploy.sh on a new database: load the app, build the schema, load the app again
    with start_app(ProductionConfig).app_context():
        db.create_all()

    app = start_app(ProductionConfig)

    with app.app_context():
        assert Configuration.query.count() == 1
        assert db.session.get(Classroom, GLOBAL_CLASSROOM_ID) is not None
        assert db.session.get(Classroom, "archive") is not None


def test_production_health_fails_until_deploy_sh_has_stamped_the_schema(start_app):
    """create_all built the tables but nothing stamped them: the deploy gate must not pass."""
    with start_app(ProductionConfig).app_context():
        db.create_all()
    app = start_app(ProductionConfig)

    unstamped = app.test_client().get("/server/health")

    assert unstamped.status_code == 503
    assert unstamped.get_json()["failed"] == ["migrations"]

    with app.app_context():
        db.session.execute(sa.text(f"CREATE TABLE {VERSION_TABLE} (version_num VARCHAR(32) NOT NULL PRIMARY KEY)"))
        for head in migration_heads():
            db.session.execute(sa.text(f"INSERT INTO {VERSION_TABLE} VALUES (:head)"), {"head": head})
        db.session.commit()

    assert app.test_client().get("/server/health").status_code == 200


@pytest.mark.parametrize("config_class", [DevelopmentConfig, TestingConfig])
def test_health_outside_production_accepts_a_database_without_a_stamp(start_app, config_class):
    app = start_app(config_class)

    response = app.test_client().get("/server/health")

    assert response.status_code == 200
    assert response.get_json()["checks"]["migrations"]["ok"] is True


@pytest.mark.parametrize("config_class", [DevelopmentConfig, TestingConfig])
def test_start_outside_production_builds_the_schema(start_app, config_class):
    app = start_app(config_class)

    assert set(db.metadata.tables) <= _tables(app)
    with app.app_context():
        assert Configuration.query.count() == 1


def test_a_flask_db_command_builds_nothing(start_app):
    with patch.object(sys, "argv", ["flask", "db", "upgrade"]):
        app = start_app(DevelopmentConfig)

    assert _tables(app) == set()


def test_development_start_checks_the_schema_for_drift(start_app):
    with patch("application.check_for_schema_drift") as check:
        app = start_app(DevelopmentConfig)

    check.assert_called_once_with(app)


@pytest.mark.parametrize("config_class", [TestingConfig, ProductionConfig])
def test_only_development_checks_the_schema_for_drift(start_app, config_class):
    with patch("application.check_for_schema_drift") as check:
        start_app(config_class)

    check.assert_not_called()


def test_production_start_summarises_the_schema_drift(start_app):
    with patch("application.log_schema_drift_summary") as summary:
        app = start_app(ProductionConfig)

    summary.assert_called_once_with(app)


@pytest.mark.parametrize("config_class", [DevelopmentConfig, TestingConfig])
def test_only_production_logs_the_drift_summary(start_app, config_class):
    with patch("application.log_schema_drift_summary") as summary:
        start_app(config_class)

    summary.assert_not_called()


def test_production_start_reports_a_column_the_database_lacks(start_app, caplog):
    start_app(TestingConfig)
    with start_app(TestingConfig).app_context():
        db.session.execute(sa.text("ALTER TABLE skills DROP COLUMN proficiency"))
        db.session.commit()

    with caplog.at_level("INFO", logger="application"):
        app = start_app(ProductionConfig)

    assert "Database schema drift: 1 difference(s)" in caplog.text
    assert "proficiency" in caplog.text
    assert "flask db check" in caplog.text
    # The summary, not the developer's report: it must not tell anyone to delete the database
    assert "DATABASE SCHEMA DRIFT DETECTED" not in caplog.text
    assert "delete the database file" not in caplog.text
    # Read-only, and the app started
    assert "alembic_version" not in _tables(app)
    assert app.test_client().get("/server/live").status_code == 200


def test_production_start_says_when_the_schema_matches_the_models(start_app, caplog):
    start_app(TestingConfig)

    with caplog.at_level("INFO", logger="application"):
        start_app(ProductionConfig)

    assert "The database schema matches the models." in caplog.text
    assert "schema drift" not in caplog.text.lower()


def test_production_start_survives_a_schema_check_that_breaks(start_app, caplog):
    start_app(TestingConfig)

    with caplog.at_level("ERROR", logger="application"):
        with patch("application.utilities.schema_check.compare_metadata", side_effect=RuntimeError("boom")):
            app = start_app(ProductionConfig)

    assert "Failed to check for schema drift: boom" in caplog.text
    assert app.test_client().get("/server/live").status_code == 200


def test_development_start_reports_a_column_the_database_lacks(start_app, caplog):
    start_app(DevelopmentConfig)
    with start_app(DevelopmentConfig).app_context():
        db.session.execute(sa.text("ALTER TABLE skills DROP COLUMN proficiency"))
        db.session.commit()

    with caplog.at_level("ERROR", logger="application"):
        start_app(DevelopmentConfig)

    assert "DATABASE SCHEMA DRIFT DETECTED" in caplog.text
    assert "proficiency" in caplog.text


def test_drift_report_for_a_database_create_all_built_says_delete_or_stamp(
    start_app, caplog
):
    """'flask db upgrade' cannot be run on a database Alembic has no revision for."""
    start_app(DevelopmentConfig)
    with start_app(DevelopmentConfig).app_context():
        db.session.execute(sa.text("ALTER TABLE skills DROP COLUMN proficiency"))
        db.session.commit()

    with caplog.at_level("ERROR", logger="application"):
        app = start_app(DevelopmentConfig)

    assert "This database has no Alembic revision" in caplog.text
    assert "delete the database file" in caplog.text
    assert "flask db stamp <revision>" in caplog.text
    # Looking the revision up leaves the database as it was
    assert "alembic_version" not in _tables(app)


def test_drift_report_for_a_stamped_database_says_upgrade(start_app, caplog):
    start_app(DevelopmentConfig)
    with start_app(DevelopmentConfig).app_context():
        db.session.execute(sa.text("ALTER TABLE skills DROP COLUMN proficiency"))
        db.session.execute(
            sa.text(
                "CREATE TABLE alembic_version "
                "(version_num VARCHAR(32) NOT NULL PRIMARY KEY)"
            )
        )
        db.session.execute(
            sa.text("INSERT INTO alembic_version VALUES ('5c02b3fd911f')")
        )
        db.session.commit()

    with caplog.at_level("ERROR", logger="application"):
        start_app(DevelopmentConfig)

    assert "This database is at Alembic revision 5c02b3fd911f." in caplog.text
    assert "flask db upgrade" in caplog.text
    assert "flask db stamp" not in caplog.text
    assert "delete the database file" not in caplog.text


def test_development_start_reports_nothing_for_a_schema_built_from_the_models(
    start_app, caplog
):
    with caplog.at_level("WARNING", logger="application"):
        start_app(DevelopmentConfig)
        start_app(DevelopmentConfig)

    assert "SCHEMA DRIFT" not in caplog.text
    assert "schema drift" not in caplog.text
