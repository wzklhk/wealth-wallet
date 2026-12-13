"""Keep snapshot IDs stable after deletion and name the built-in administrator."""

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade():
    if op.get_context().dialect.name == "sqlite":
        with op.batch_alter_table("account_snapshots", recreate="always",
                                  table_kwargs={"sqlite_autoincrement": True}):
            pass
    op.execute(
        "UPDATE users SET is_admin = TRUE, "
        "display_name = CASE WHEN display_name = 'Admin' THEN 'Administrator' ELSE display_name END "
        "WHERE username = 'admin'"
    )


def downgrade():
    raise RuntimeError("Downgrade would discard the snapshot ID sequence and administrator migration")
