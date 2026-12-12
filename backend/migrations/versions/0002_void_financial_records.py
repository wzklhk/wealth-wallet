"""Keep voided financial records out of active reports while retaining history."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.mysql import DATETIME

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade():
    timestamp_type = sa.DateTime().with_variant(DATETIME(fsp=6), "mysql")
    op.add_column("financial_records", sa.Column("voided_at", timestamp_type, nullable=True))


def downgrade():
    with op.batch_alter_table("financial_records") as batch:
        batch.drop_column("voided_at")
