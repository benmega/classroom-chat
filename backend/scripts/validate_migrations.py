import argparse
import ast
import os
import sys
from collections import defaultdict


def extract_revisions(filepath):
    revision = None
    down_revision = None
    with open(filepath, "r", encoding="utf-8") as f:
        source = f.read()
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return None, None
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    if target.id == "revision":
                        if isinstance(node.value, ast.Constant):
                            revision = node.value.value
                    elif target.id == "down_revision":
                        if isinstance(node.value, ast.Constant):
                            down_revision = node.value.value
                        elif isinstance(node.value, ast.Tuple):
                            down_revision = tuple(
                                elt.value
                                for elt in node.value.elts
                                if isinstance(elt, ast.Constant)
                            )
    return revision, down_revision


def _string_arg(call):
    """The first positional argument of a call when it is a string literal, else None."""
    if call.args and isinstance(call.args[0], ast.Constant) and isinstance(call.args[0].value, str):
        return call.args[0].value
    return None


def _column_name(call):
    """The column named by batch_op.add_column(sa.Column("name", ...)) or drop_column("name")."""
    if call.func.attr == "drop_column":
        return _string_arg(call)
    if call.args and isinstance(call.args[0], ast.Call):
        return _string_arg(call.args[0])
    return None


def extract_operations(filepath):
    """(table, "add" | "drop", column) for each batch_op add_column / drop_column call.

    Parsed with ast from upgrade(), so single and double quotes, line breaks and the name
    given to the batch context manager make no difference. Guarded operations are skipped.
    """
    ops = set()
    with open(filepath, "r", encoding="utf-8") as f:
        source = f.read()
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return ops

    # Only upgrade() counts: downgrade() undoes a revision's own changes, so reading both
    # would report every add in one revision and its undo in another as a duplicate.
    upgrades = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "upgrade"]
    # An operation under an "if" is guarded (the migrations check for the column first), so
    # repeating it is harmless; only unguarded operations can fail when they run twice.
    guarded = {
        id(inner)
        for fn in upgrades
        for branch in ast.walk(fn)
        if isinstance(branch, ast.If)
        for inner in ast.walk(branch)
    }
    for node in (n for fn in upgrades for n in ast.walk(fn)):
        if not isinstance(node, (ast.With, ast.AsyncWith)):
            continue
        for item in node.items:
            expr = item.context_expr
            if not (
                isinstance(expr, ast.Call)
                and isinstance(expr.func, ast.Attribute)
                and expr.func.attr == "batch_alter_table"
                and isinstance(item.optional_vars, ast.Name)
            ):
                continue
            table = _string_arg(expr)
            if table is None:
                continue
            batch_name = item.optional_vars.id
            for call in (n for stmt in node.body for n in ast.walk(stmt)):
                if not (
                    isinstance(call, ast.Call)
                    and id(call) not in guarded
                    and isinstance(call.func, ast.Attribute)
                    and isinstance(call.func.value, ast.Name)
                    and call.func.value.id == batch_name
                    and call.func.attr in ("add_column", "drop_column")
                ):
                    continue
                column = _column_name(call)
                if column is not None:
                    ops.add((table, call.func.attr.split("_")[0], column))
    return ops


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--migrations-dir", default="migrations/versions")
    args = parser.parse_args()

    migrations_dir = args.migrations_dir
    if not os.path.exists(migrations_dir):
        if os.path.exists("migrations/versions"):
            migrations_dir = "migrations/versions"
        elif os.path.exists("backend/migrations/versions"):
            migrations_dir = "backend/migrations/versions"
        else:
            print(f"Error: {args.migrations_dir} does not exist.")
            sys.exit(1)

    ops_by_rev = {}
    for filename in os.listdir(migrations_dir):
        if filename.endswith(".py"):
            filepath = os.path.join(migrations_dir, filename)
            rev, _ = extract_revisions(filepath)
            if rev:
                ops_by_rev[rev] = extract_operations(filepath)

    op_to_revs = defaultdict(list)
    for rev, ops in ops_by_rev.items():
        for op in ops:
            op_to_revs[op].append(rev)

    errors = False
    for op, revs in op_to_revs.items():
        if len(revs) > 1:
            print(f"WARNING: Duplicate operation detected: {op} in revisions {revs}")
            errors = True

    if errors:
        sys.exit(1)
    else:
        print("No duplicate operations detected.")
        sys.exit(0)


if __name__ == "__main__":
    main()
