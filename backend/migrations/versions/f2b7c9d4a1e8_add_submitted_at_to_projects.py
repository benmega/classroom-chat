"""add submitted_at to projects

Revision ID: f2b7c9d4a1e8
Revises: 9c4031c61471
Create Date: 2026-12-23 23:30:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = 'f2b7c9d4a1e8'
down_revision = '9c4031c61471'
branch_labels = None
depends_on = None


def _has_column():
    columns = sa.inspect(op.get_bind()).get_columns('projects')
    return 'submitted_at' in [column['name'] for column in columns]


# Plain ADD/DROP COLUMN: a batch rebuild would drop and recreate the projects
# table, which other tables reference. Existing rows stay empty: when they were
# last submitted is not known, and readers fall back to created_at.
def upgrade():
    if not _has_column():
        op.add_column('projects', sa.Column('submitted_at', sa.DateTime(), nullable=True))


def downgrade():
    if _has_column():
        op.drop_column('projects', 'submitted_at')
