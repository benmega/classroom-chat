"""scripts/validate_migrations.py reads add/drop column operations out of the migration files."""

import importlib.util
import sys
import textwrap
from pathlib import Path

import pytest

_SPEC = importlib.util.spec_from_file_location(
    "validate_migrations_under_test",
    Path(__file__).resolve().parents[1] / "scripts" / "validate_migrations.py",
)
assert _SPEC is not None and _SPEC.loader is not None
validate_migrations = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(validate_migrations)

REVISION_HEADER = 'revision = "{rev}"\ndown_revision = None\n'


def _migration(tmp_path, rev, body):
    path = tmp_path / f"{rev}.py"
    path.write_text(REVISION_HEADER.format(rev=rev) + textwrap.dedent(body), encoding="utf-8")
    return path


@pytest.mark.parametrize("quote", ["'", '"'])
def test_both_quote_styles_are_read(tmp_path, quote):
    path = _migration(
        tmp_path,
        "a1",
        f"""
        def upgrade():
            with op.batch_alter_table({quote}users{quote}, schema=None) as batch_op:
                batch_op.add_column(sa.Column({quote}nickname{quote}, sa.String(), nullable=True))
                batch_op.drop_column({quote}legacy{quote})
        """,
    )

    assert validate_migrations.extract_operations(path) == {
        ("users", "add", "nickname"),
        ("users", "drop", "legacy"),
    }


def test_operations_are_attributed_to_their_own_table(tmp_path):
    path = _migration(
        tmp_path,
        "a2",
        """
        def upgrade():
            with op.batch_alter_table('users') as batch_op:
                batch_op.add_column(sa.Column('a', sa.Integer()))
            with op.batch_alter_table("classrooms") as batch_op:
                batch_op.add_column(
                    sa.Column(
                        "b",
                        sa.Integer(),
                    )
                )
        """,
    )

    assert validate_migrations.extract_operations(path) == {
        ("users", "add", "a"),
        ("classrooms", "add", "b"),
    }


def test_downgrade_and_guarded_operations_are_ignored(tmp_path):
    path = _migration(
        tmp_path,
        "a3",
        """
        def upgrade():
            if "x" not in _existing_columns("users"):
                with op.batch_alter_table("users") as batch_op:
                    batch_op.add_column(sa.Column("x", sa.Integer()))
            with op.batch_alter_table("users") as batch_op:
                if "y" not in _existing_columns("users"):
                    batch_op.add_column(sa.Column("y", sa.Integer()))
                batch_op.add_column(sa.Column("z", sa.Integer()))

        def downgrade():
            with op.batch_alter_table("users") as batch_op:
                batch_op.drop_column("z")
        """,
    )

    assert validate_migrations.extract_operations(path) == {("users", "add", "z")}


def test_a_duplicate_in_double_quoted_migrations_fails_the_check(tmp_path, monkeypatch, capsys):
    body = """
        def upgrade():
            with op.batch_alter_table("users") as batch_op:
                batch_op.add_column(sa.Column("nickname", sa.String()))
        """
    _migration(tmp_path, "b1", body)
    _migration(tmp_path, "b2", body)
    monkeypatch.setattr(sys, "argv", ["validate_migrations", "--migrations-dir", str(tmp_path)])

    with pytest.raises(SystemExit) as exit_info:
        validate_migrations.main()

    assert exit_info.value.code == 1
    assert "Duplicate operation detected" in capsys.readouterr().out


def test_the_repository_migrations_have_no_duplicate_operations(monkeypatch, capsys):
    versions = Path(__file__).resolve().parents[1] / "migrations" / "versions"
    monkeypatch.setattr(sys, "argv", ["validate_migrations", "--migrations-dir", str(versions)])

    with pytest.raises(SystemExit) as exit_info:
        validate_migrations.main()

    assert exit_info.value.code == 0, capsys.readouterr().out
