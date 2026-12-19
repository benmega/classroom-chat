"""add packet_transactions

Revision ID: a47c1e90b3d5
Revises: 142210dada8a
Create Date: 2026-12-19 12:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = 'a47c1e90b3d5'
down_revision = '142210dada8a'
branch_labels = None
depends_on = None


def upgrade():
    if 'packet_transactions' in sa.inspect(op.get_bind()).get_table_names():
        return

    packet_transactions = op.create_table(
        'packet_transactions',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('amount', sa.Double(), nullable=False),
        sa.Column('reason', sa.String(length=200), nullable=True),
        sa.Column('timestamp', sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(
        op.f('ix_packet_transactions_user_id'), 'packet_transactions', ['user_id']
    )
    op.create_index(
        op.f('ix_packet_transactions_timestamp'), 'packet_transactions', ['timestamp']
    )

    # Packets were never logged. Project awards are the one earning still on record,
    # so they seed the history, dated by the project's creation.
    projects = sa.table(
        'projects',
        sa.column('name', sa.String),
        sa.column('user_id', sa.Integer),
        sa.column('packets_awarded', sa.Double),
        sa.column('status', sa.String),
        sa.column('created_at', sa.DateTime),
    )
    award_reason = sa.literal('Project approved: ') + sa.func.substr(projects.c.name, 1, 100)
    op.execute(
        packet_transactions.insert().from_select(
            ['user_id', 'amount', 'reason', 'timestamp'],
            sa.select(
                projects.c.user_id,
                projects.c.packets_awarded,
                award_reason,
                projects.c.created_at,
            ).where(projects.c.status == 'approved', projects.c.packets_awarded > 0),
        )
    )


def downgrade():
    if 'packet_transactions' in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table('packet_transactions')
