"""merge multiple heads

Revision ID: 9c4031c61471
Revises: c3e8a5d71f24, c5d7e2a41f86, c8d41e7a2b96
Create Date: 2026-12-23 01:11:01.410808

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '9c4031c61471'
down_revision = ('c3e8a5d71f24', 'c5d7e2a41f86', 'c8d41e7a2b96')
branch_labels = None
depends_on = None


def upgrade():
    pass


def downgrade():
    pass
