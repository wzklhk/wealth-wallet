"""Store the default currency for new account snapshots."""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade():
    currency_type = sa.String().with_variant(sa.String(3), "mysql")
    op.add_column("accounts", sa.Column("currency", currency_type, nullable=True))
    op.execute("""
        UPDATE accounts SET currency = COALESCE(
            (SELECT currency FROM account_snapshots WHERE account_id = accounts.id
             ORDER BY snapshot_date DESC LIMIT 1),
            (SELECT base_currency FROM ledgers WHERE id = accounts.ledger_id)
        )
    """)
    with op.batch_alter_table("accounts") as batch_op:
        batch_op.alter_column("currency", existing_type=currency_type, nullable=False)


def downgrade():
    op.drop_column("accounts", "currency")
