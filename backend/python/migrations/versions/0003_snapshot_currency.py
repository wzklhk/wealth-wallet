"""Store balance currency only on snapshots."""

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade():
    # Drop in place so SQLite keeps the foreign keys that reference accounts.
    op.drop_column("accounts", "currency")


def downgrade():
    raise RuntimeError("The previous schema cannot recover account currencies or represent mixed-currency snapshots")
