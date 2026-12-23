"""add perk_key to store_items

Revision ID: c5d7e2a41f86
Revises: a47c1e90b3d5
Create Date: 2026-12-23 12:00:00.000000

"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = 'c5d7e2a41f86'
down_revision = 'a47c1e90b3d5'
branch_labels = None
depends_on = None

PERK_KEYS = {
    'Chat Font Color': 'chat_font',
    'Animated Profile Border': 'animated_border',
    'Auto Bitshift': 'auto_bitshift',
    'Custom Profile Wallpaper': 'custom_wallpaper',
    'Auto Challenge Claimer': 'auto_claimer',
    'Permanent Double Duck': 'double_duck',
}


def _columns():
    return [c['name'] for c in sa.inspect(op.get_bind()).get_columns('store_items')]


# Plain ADD/DROP COLUMN: a batch rebuild would drop and recreate store_items,
# which user_item_purchases references.
def upgrade():
    if 'perk_key' not in _columns():
        op.add_column('store_items', sa.Column('perk_key', sa.String(length=32), nullable=True))
        op.create_index(op.f('ix_store_items_perk_key'), 'store_items', ['perk_key'], unique=True)

    store_items = sa.table(
        'store_items',
        sa.column('name', sa.String),
        sa.column('perk_key', sa.String),
    )
    for name, key in PERK_KEYS.items():
        op.execute(
            store_items.update()
            .where(store_items.c.name == name, store_items.c.perk_key.is_(None))
            .values(perk_key=key)
        )


def downgrade():
    if 'perk_key' in _columns():
        op.drop_index(op.f('ix_store_items_perk_key'), table_name='store_items')
        op.drop_column('store_items', 'perk_key')
