"""replies: the message a chat message answers

Revision ID: c4f9a2e7b813
Revises: 8b2d6f4e1a97
Create Date: 2026-12-12 14:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = 'c4f9a2e7b813'
down_revision = '8b2d6f4e1a97'
branch_labels = None
depends_on = None

INDEX = 'ix_messages_reply_to_id'
FOREIGN_KEY = 'fk_messages_reply_to_id_messages'


def _inspector():
    return sa.inspect(op.get_bind())


def _has_column():
    return 'reply_to_id' in [c['name'] for c in _inspector().get_columns('messages')]


def upgrade():
    if 'messages' not in _inspector().get_table_names():
        return
    # SQLite cannot add a foreign key in place, so the table is rebuilt once
    if not _has_column():
        with op.batch_alter_table('messages', schema=None) as batch_op:
            batch_op.add_column(sa.Column('reply_to_id', sa.Integer(), nullable=True))
            batch_op.create_foreign_key(
                op.f(FOREIGN_KEY), 'messages', ['reply_to_id'], ['id'], ondelete='SET NULL'
            )
    if INDEX not in [i['name'] for i in _inspector().get_indexes('messages')]:
        op.create_index(INDEX, 'messages', ['reply_to_id'])


def downgrade():
    if 'messages' not in _inspector().get_table_names() or not _has_column():
        return
    if INDEX in [i['name'] for i in _inspector().get_indexes('messages')]:
        op.drop_index(INDEX, table_name='messages')
    with op.batch_alter_table('messages', schema=None) as batch_op:
        batch_op.drop_column('reply_to_id')
