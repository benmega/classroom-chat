"""Add users.news_at and parent_devices.push_address, for push messages to parents' phones

Revision ID: d7e2b94a1c58
Revises: c3a9f2d84e17
Create Date: 2026-12-30 00:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = 'd7e2b94a1c58'
down_revision = 'c3a9f2d84e17'
branch_labels = None
depends_on = None


def _columns(table):
    return {column['name'] for column in sa.inspect(op.get_bind()).get_columns(table)}


def _indexes(table):
    return {index['name'] for index in sa.inspect(op.get_bind()).get_indexes(table)}


# Plain ADD/DROP COLUMN: a batch rebuild would drop and recreate the users table,
# which every other table references.
def upgrade():
    if 'news_at' not in _columns('users'):
        op.add_column('users', sa.Column('news_at', sa.DateTime(), nullable=True))
    if op.f('ix_users_news_at') not in _indexes('users'):
        op.create_index(op.f('ix_users_news_at'), 'users', ['news_at'], unique=False)
    if 'push_address' not in _columns('parent_devices'):
        op.add_column('parent_devices', sa.Column('push_address', sa.String(length=255), nullable=True))


def downgrade():
    if 'push_address' in _columns('parent_devices'):
        op.drop_column('parent_devices', 'push_address')
    if op.f('ix_users_news_at') in _indexes('users'):
        op.drop_index(op.f('ix_users_news_at'), table_name='users')
    if 'news_at' in _columns('users'):
        op.drop_column('users', 'news_at')
