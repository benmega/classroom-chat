"""client request ids on messages and submissions

Revision ID: 5e7a1c9d3b42
Revises: e3b0c44298fc
Create Date: 2026-12-01 18:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = '5e7a1c9d3b42'
down_revision = 'e3b0c44298fc'
branch_labels = None
depends_on = None

TABLES = {
    'messages': 'uq_messages_user_id_client_request_id',
    'submissions': 'uq_submissions_user_id_client_request_id',
}


def upgrade():
    inspector = sa.inspect(op.get_bind())
    tables = inspector.get_table_names()
    for table, index in TABLES.items():
        if table not in tables:
            continue
        if 'client_request_id' not in [c['name'] for c in inspector.get_columns(table)]:
            with op.batch_alter_table(table, schema=None) as batch_op:
                batch_op.add_column(sa.Column('client_request_id', sa.String(length=64), nullable=True))
        if index not in [i['name'] for i in inspector.get_indexes(table)]:
            op.create_index(index, table, ['user_id', 'client_request_id'], unique=True)


def downgrade():
    inspector = sa.inspect(op.get_bind())
    tables = inspector.get_table_names()
    for table, index in TABLES.items():
        if table not in tables:
            continue
        if index in [i['name'] for i in inspector.get_indexes(table)]:
            op.drop_index(index, table_name=table)
        if 'client_request_id' in [c['name'] for c in inspector.get_columns(table)]:
            with op.batch_alter_table(table, schema=None) as batch_op:
                batch_op.drop_column('client_request_id')
