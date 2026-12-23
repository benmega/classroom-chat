"""keep the children's names on a parent message as they were when it was sent

Revision ID: a7d3e9b15c42
Revises: 9c4031c61471
Create Date: 2026-12-23 12:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = 'a7d3e9b15c42'
down_revision = '9c4031c61471'
branch_labels = None
depends_on = None


def _has_column():
    columns = sa.inspect(op.get_bind()).get_columns('parent_messages')
    return 'student_names' in [column['name'] for column in columns]


def upgrade():
    # Older rows stay NULL and keep showing the parent's current children
    if not _has_column():
        op.add_column('parent_messages', sa.Column('student_names', sa.JSON(), nullable=True))


def downgrade():
    if _has_column():
        op.drop_column('parent_messages', 'student_names')
