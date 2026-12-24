import argparse
import ast
import os
import sys

# The batch operations that fail when the migration is replayed
GUARDED_OPERATIONS = {
    "drop_column",
    "add_column",
    "create_index",
    "drop_index",
    "create_unique_constraint",
    "drop_constraint",
    "create_foreign_key",
    "drop_foreign_key",
}


def lint_migration(filepath):
    with open(filepath, "r", encoding="utf-8") as f:
        source = f.read()

    if "# lint: skip" in source:
        return []

    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        return [f"SyntaxError: {e}"]

    issues = []
    lines = source.splitlines()

    upgrade_node = None
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == "upgrade":
            upgrade_node = node
            break

    if not upgrade_node:
        return []

    for call in _unguarded_batch_calls(upgrade_node):
        line = lines[call.lineno - 1]
        # Either marker: the line is guarded in a way an 'if' does not show (a loop over found names)
        if "# lint: guarded" not in line and "# noqa" not in line:
            issues.append(
                f"Line {call.lineno}: possibly unguarded operation: {line.strip()[:80]}"
            )

    return issues


def _unguarded_batch_calls(node):
    """The guarded batch operations under ``node`` that no ``if`` encloses, in file order."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, ast.If):
            continue
        if (
            isinstance(child, ast.Call)
            and isinstance(child.func, ast.Attribute)
            and child.func.attr in GUARDED_OPERATIONS
            and isinstance(child.func.value, ast.Name)
            and child.func.value.id.endswith("batch_op")
        ):
            yield child
        yield from _unguarded_batch_calls(child)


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

    errors = False
    for filename in sorted(os.listdir(migrations_dir)):
        if filename.endswith(".py"):
            filepath = os.path.join(migrations_dir, filename)
            issues = lint_migration(filepath)
            if issues:
                print(f"FAIL: {filename}")
                for issue in issues:
                    print(f"  {issue}")
                errors = True

    if errors:
        sys.exit(1)
    else:
        print("All migrations pass idempotency checks.")
        sys.exit(0)


if __name__ == "__main__":
    main()
