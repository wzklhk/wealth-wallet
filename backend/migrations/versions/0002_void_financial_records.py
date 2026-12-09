"""Keep voided financial records out of active reports while retaining history."""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("financial_records", sa.Column("voided_at", sa.DateTime(), nullable=True))


def downgrade():
    with op.batch_alter_table("financial_records") as batch:
        batch.drop_column("voided_at")
