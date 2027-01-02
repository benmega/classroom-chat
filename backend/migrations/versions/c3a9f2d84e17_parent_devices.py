"""Add parent_devices: the devices that can start a parent's session without the password

Revision ID: c3a9f2d84e17
Revises: fad687de73af
Create Date: 2026-12-29 00:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = 'c3a9f2d84e17'
down_revision = 'fad687de73af'
branch_labels = None
depends_on = None


def _tables():
    return set(sa.inspect(op.get_bind()).get_table_names())


def upgrade():
    if 'parent_devices' not in _tables():
        op.create_table(
            'parent_devices',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('parent_id', sa.Integer(), nullable=False),
            sa.Column('token_hash', sa.String(length=64), nullable=False),
            sa.Column('created_at', sa.DateTime(), nullable=False),
            sa.Column('last_used_at', sa.DateTime(), nullable=False),
            sa.Column('expires_at', sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(
                ['parent_id'], ['users.id'],
                name=op.f('fk_parent_devices_parent_id_users'), ondelete='CASCADE',
            ),
            sa.PrimaryKeyConstraint('id', name=op.f('pk_parent_devices')),
            sa.UniqueConstraint('token_hash', name=op.f('uq_parent_devices_token_hash')),
        )
        op.create_index(op.f('ix_parent_devices_parent_id'), 'parent_devices', ['parent_id'], unique=False)


def downgrade():
    if 'parent_devices' in _tables():
        op.drop_table('parent_devices')
