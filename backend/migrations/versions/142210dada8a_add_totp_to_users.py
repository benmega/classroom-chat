"""add admin two-factor (TOTP) columns to users

Revision ID: 142210dada8a
Revises: 6a2f8d4c1b73
Create Date: 2026-12-15 12:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "142210dada8a"
down_revision = "6a2f8d4c1b73"
branch_labels = None
depends_on = None

COLUMNS = (
    ("totp_secret", sa.String(length=32)),
    ("totp_last_step", sa.Integer()),
)


def _existing():
    return {column["name"] for column in sa.inspect(op.get_bind()).get_columns("users")}


# Plain ADD/DROP COLUMN: a batch rebuild would drop and recreate the users table,
# which every other table references.
def upgrade():
    existing = _existing()
    for name, type_ in COLUMNS:
        if name not in existing:
            op.add_column("users", sa.Column(name, type_, nullable=True))


def downgrade():
    existing = _existing()
    for name, _ in reversed(COLUMNS):
        if name in existing:
            op.drop_column("users", name)
