"""add video_status to projects

Revision ID: c3e8a5d71f24
Revises: a47c1e90b3d5
Create Date: 2026-12-23 12:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = 'c3e8a5d71f24'
down_revision = 'a47c1e90b3d5'
branch_labels = None
depends_on = None


def _has_column():
    columns = sa.inspect(op.get_bind()).get_columns('projects')
    return 'video_status' in [column['name'] for column in columns]


# Plain ADD/DROP COLUMN: a batch rebuild would drop and recreate the projects
# table, which other tables reference.
def upgrade():
    if not _has_column():
        op.add_column('projects', sa.Column('video_status', sa.String(length=20), nullable=True))


def downgrade():
    if _has_column():
        op.drop_column('projects', 'video_status')
