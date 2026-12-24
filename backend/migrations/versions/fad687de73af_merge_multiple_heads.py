"""merge multiple heads

Revision ID: fad687de73af
Revises: a7d3e9b15c42, d2a7c9f3b6e1, f2b7c9d4a1e8
Create Date: 2026-12-24 12:33:34.965687

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'fad687de73af'
down_revision = ('a7d3e9b15c42', 'd2a7c9f3b6e1', 'f2b7c9d4a1e8')
branch_labels = None
depends_on = None


def upgrade():
    pass


def downgrade():
    pass
