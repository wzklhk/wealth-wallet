"""Store assets and debts as signed snapshot balances."""

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade():
    dialect = op.get_context().dialect.name
    if dialect == "sqlite":
        # These legacy SQLite tables each have a single unnamed CHECK.
        with op.batch_alter_table("account_snapshots", naming_convention={"ck": "ck_%(table_name)s"}) as batch_op:
            batch_op.drop_constraint("ck_account_snapshots", type_="check")
    else:
        op.drop_constraint("account_snapshots_balance_check", "account_snapshots", type_="check")

    op.execute(
        "UPDATE account_snapshots SET balance = -balance "
        "WHERE account_id IN (SELECT id FROM accounts WHERE balance_type = 'LIABILITY')"
    )

    if dialect == "sqlite":
        with op.batch_alter_table("accounts", naming_convention={"ck": "ck_%(table_name)s"}) as batch_op:
            batch_op.drop_constraint("ck_accounts", type_="check")
            batch_op.drop_column("balance_type")
    else:
        if dialect == "mysql":
            op.drop_constraint("accounts_balance_type_check", "accounts", type_="check")
        op.drop_column("accounts", "balance_type")


def downgrade():
    raise RuntimeError("An account can now have both positive and negative balances over time")
