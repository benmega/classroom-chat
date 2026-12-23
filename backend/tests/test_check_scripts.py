"""The source checks CI runs: backend/scripts/check_admin_auth.py and lint_migrations.py."""

import importlib.util
import pathlib
import textwrap

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / "scripts"


def _script(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _file(tmp_path, source):
    path = tmp_path / "checked.py"
    path.write_text(textwrap.dedent(source), encoding="utf-8")
    return str(path)


def test_admin_check_fails_a_file_it_cannot_parse(tmp_path, capsys):
    path = _file(tmp_path, "def broken(:\n")

    assert _script("check_admin_auth").check_admin_security(path) is True
    assert "cannot be parsed" in capsys.readouterr().out


def test_admin_check_covers_every_blueprint(tmp_path):
    check = _script("check_admin_auth").check_admin_security
    route = """
        @crud_bp.route("/<resource>", methods=["GET"])
        {guard}
        def list_rows(resource):
            pass
    """

    assert check(_file(tmp_path, route.format(guard="@admin_only"))) is False
    assert check(_file(tmp_path, route.format(guard=""))) is True


def test_migration_lint_wants_the_if_to_enclose_the_operation(tmp_path):
    lint = _script("lint_migrations").lint_migration
    source = """
        def upgrade():
            if not has_table("x"):
                create()

            with op.batch_alter_table("x") as batch_op:
                batch_op.add_column(column)
    """

    assert lint(_file(tmp_path, source)) == [
        "Line 7: possibly unguarded operation: batch_op.add_column(column)"
    ]


def test_migration_lint_accepts_an_enclosing_if_however_far_up(tmp_path):
    source = (
        "def upgrade():\n"
        "    if missing:\n"
        "        with op.batch_alter_table('x') as batch_op:\n"
        + "            pass\n" * 20
        + "            batch_op.add_column(column)\n"
    )

    assert _script("lint_migrations").lint_migration(_file(tmp_path, source)) == []
