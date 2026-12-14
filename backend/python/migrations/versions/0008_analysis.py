"""Versioned per-user analysis workspaces."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.mysql import LONGTEXT

revision = "0008"
down_revision = "0007"


def upgrade():
    if not any(c["name"] == "analysis_json" for c in sa.inspect(op.get_bind()).get_columns("users")):
        op.add_column("users", sa.Column("analysis_json", sa.Text().with_variant(LONGTEXT(), "mysql")))


def downgrade():
    raise RuntimeError("Downgrade would discard saved workspaces")
