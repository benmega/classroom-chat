"""reset_derived_cognito_passwords

Parent accounts created through Cognito got a local password built from their
Cognito sub, which the local password login accepted. Give each such account a
random local password instead; accounts whose local password is anything else
are left alone.

Revision ID: c8d41e7a2b96
Revises: a47c1e90b3d5
Create Date: 2026-12-23 12:00:00.000000

"""
import secrets

import sqlalchemy as sa
from alembic import op
from werkzeug.security import check_password_hash, generate_password_hash

# revision identifiers, used by Alembic.
revision = 'c8d41e7a2b96'
down_revision = 'a47c1e90b3d5'
branch_labels = None
depends_on = None


def reset_derived_passwords(conn, inspector):
    """Replace every local password that equals the old sub-derived one."""
    if 'users' not in inspector.get_table_names():
        return
    columns = {c["name"] for c in inspector.get_columns('users')}
    if not {'cognito_sub', 'password_hash'} <= columns:
        return
    rows = conn.execute(
        sa.text("SELECT id, cognito_sub, password_hash FROM users WHERE cognito_sub IS NOT NULL")
    ).fetchall()
    for user_id, sub, password_hash in rows:
        if password_hash and check_password_hash(password_hash, f"cognito_{sub}"):
            conn.execute(
                sa.text("UPDATE users SET password_hash = :hash WHERE id = :id"),
                {"hash": generate_password_hash(secrets.token_urlsafe(32)), "id": user_id},
            )


def upgrade():
    conn = op.get_bind()
    reset_derived_passwords(conn, sa.inspect(conn))


def downgrade():
    # The old passwords were the flaw; there is nothing to restore.
    pass
