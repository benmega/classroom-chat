"""add pronouns to users

Revision ID: 8b2d6f4e1a97
Revises: 5e7a1c9d3b42
Create Date: 2026-12-12 12:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = '8b2d6f4e1a97'
down_revision = '5e7a1c9d3b42'
branch_labels = None
depends_on = None


def _has_column():
    columns = sa.inspect(op.get_bind()).get_columns('users')
    return 'pronouns' in [column['name'] for column in columns]


# Plain ADD/DROP COLUMN: a batch rebuild would drop and recreate the users table,
# which every other table references.
def upgrade():
    if not _has_column():
        op.add_column('users', sa.Column('pronouns', sa.String(length=20), nullable=True))


def downgrade():
    if _has_column():
        op.drop_column('users', 'pronouns')
