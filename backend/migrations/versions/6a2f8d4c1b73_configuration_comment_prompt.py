"""editable instructions for the "Generate comment" prompt

Revision ID: 6a2f8d4c1b73
Revises: 5e7a1c9d3b42
Create Date: 2026-12-08 12:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "6a2f8d4c1b73"
down_revision = "5e7a1c9d3b42"
branch_labels = None
depends_on = None

TABLE = "configuration"
COLUMN = "comment_prompt"


def _has_column(inspector):
    return COLUMN in [c["name"] for c in inspector.get_columns(TABLE)]


# Plain ADD/DROP COLUMN, not a batch rebuild: the table keeps its CHECK constraint.
def upgrade():
    inspector = sa.inspect(op.get_bind())
    if TABLE in inspector.get_table_names() and not _has_column(inspector):
        op.add_column(TABLE, sa.Column(COLUMN, sa.Text(), nullable=True))


def downgrade():
    inspector = sa.inspect(op.get_bind())
    if TABLE in inspector.get_table_names() and _has_column(inspector):
        op.drop_column(TABLE, COLUMN)
