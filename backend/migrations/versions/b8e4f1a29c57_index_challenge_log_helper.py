"""index challenge log helper

Revision ID: b8e4f1a29c57
Revises: 9c4031c61471
Create Date: 2026-12-23 12:00:00.000000

"""
from alembic import op

# revision identifiers, used by Alembic.
revision = "b8e4f1a29c57"
down_revision = "9c4031c61471"
branch_labels = None
depends_on = None


def upgrade():
    # The community achievement counts logs by lower(helper) on every visit to the
    # achievements page. SQL because Alembic cannot reflect an expression index,
    # so only the database itself can say whether it is there already.
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_challenge_logs_helper_lower "
        "ON challenge_logs (lower(helper))"
    )


def downgrade():
    op.execute("DROP INDEX IF EXISTS ix_challenge_logs_helper_lower")
