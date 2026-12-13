"""Keep ledger and account IDs stable after deletion."""

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    if op.get_context().dialect.name == "sqlite":
        for table in ("ledgers", "accounts"):
            with op.batch_alter_table(table, recreate="always", table_kwargs={"sqlite_autoincrement": True}):
                pass


def downgrade():
    raise RuntimeError("Downgrade would discard the ledger and account ID sequences")
