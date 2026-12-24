"""drop course default challenge value

Revision ID: d2a7c9f3b6e1
Revises: b8e4f1a29c57
Create Date: 2026-12-23 12:30:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "d2a7c9f3b6e1"
down_revision = "b8e4f1a29c57"
branch_labels = None
depends_on = None


def _has_column():
    columns = sa.inspect(op.get_bind()).get_columns("courses")
    return "default_challenge_value" in {column["name"] for column in columns}


def upgrade():
    # Nothing read it: a level's reward is challenges.value
    if _has_column():
        with op.batch_alter_table("courses", schema=None) as batch_op:
            batch_op.drop_column("default_challenge_value")


def downgrade():
    # The column comes back empty
    if not _has_column():
        with op.batch_alter_table("courses", schema=None) as batch_op:
            batch_op.add_column(sa.Column("default_challenge_value", sa.Integer(), nullable=True))
