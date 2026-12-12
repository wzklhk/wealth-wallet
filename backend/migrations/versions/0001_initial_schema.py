"""initial_schema

Revision ID: 0001
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.mysql import DATETIME


revision = '0001'
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    text_type = sa.String().with_variant(sa.Text(), "mysql")
    timestamp_type = sa.DateTime().with_variant(DATETIME(fsp=6), "mysql")
    currency_code = sa.String().with_variant(sa.String(3), "mysql")
    table_options = {
        "mysql_engine": "InnoDB",
        "mysql_charset": "utf8mb4",
        "mysql_collate": "utf8mb4_0900_bin",
    }
    mysql = op.get_context().dialect.name == "mysql"

    op.create_table('exchange_rates',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('base_currency', currency_code, nullable=False),
    sa.Column('quote_currency', currency_code, nullable=False),
    sa.Column('rate', text_type, nullable=False),
    sa.Column('rate_date', sa.Date(), nullable=False),
    sa.Column('source', text_type, nullable=False),
    sa.Column('supersedes_id', sa.Integer(), nullable=True),
    sa.Column('created_at', timestamp_type, nullable=False),
    sa.CheckConstraint('base_currency <> quote_currency'),
    sa.ForeignKeyConstraint(['supersedes_id'], ['exchange_rates.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('supersedes_id'),
    **table_options
    )
    with op.batch_alter_table('exchange_rates', schema=None) as batch_op:
        batch_op.create_index('ix_exchange_pair_date', ['base_currency', 'quote_currency', 'rate_date'], unique=False)

    op.create_table('ledgers',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('name', text_type, nullable=False),
    sa.Column('type', text_type, nullable=False),
    sa.Column('description', text_type, nullable=False),
    sa.Column('base_currency', text_type, nullable=False),
    sa.Column('icon', text_type, nullable=False),
    sa.Column('color', text_type, nullable=False),
    sa.Column('is_archived', sa.Boolean(), nullable=False),
    sa.Column('archived_at', sa.Date(), nullable=True),
    sa.Column('created_at', timestamp_type, nullable=False),
    sa.Column('updated_at', timestamp_type, nullable=False),
    sa.PrimaryKeyConstraint('id'),
    **table_options
    )
    op.create_table('login_limits',
    sa.Column('key', sa.String().with_variant(sa.String(255), "mysql"), nullable=False),
    sa.Column('attempts', sa.Integer(), nullable=False),
    sa.Column('reset_at', timestamp_type, nullable=False),
    sa.PrimaryKeyConstraint('key'),
    **table_options
    )
    with op.batch_alter_table('login_limits', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_login_limits_reset_at'), ['reset_at'], unique=False)

    op.create_table('users',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('username', sa.String().with_variant(sa.String(64), "mysql"), nullable=False),
    sa.Column('password_hash', text_type, nullable=False),
    sa.Column('display_name', text_type, nullable=False),
    sa.Column('base_currency', text_type, nullable=False),
    sa.Column('language', text_type, nullable=False),
    sa.Column('is_active', sa.Boolean(), nullable=False),
    sa.Column('is_admin', sa.Boolean(), nullable=False),
    sa.Column('created_at', timestamp_type, nullable=False),
    sa.Column('updated_at', timestamp_type, nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('username'),
    **table_options
    )
    op.create_table('accounts',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('ledger_id', sa.Integer(), nullable=False),
    sa.Column('name', text_type, nullable=False),
    sa.Column('type', text_type, nullable=False),
    sa.Column('balance_type', text_type, nullable=False),
    sa.Column('currency', text_type, nullable=False),
    sa.Column('institution', text_type, nullable=False),
    sa.Column('description', text_type, nullable=False),
    sa.Column('icon', text_type, nullable=False),
    sa.Column('color', text_type, nullable=False),
    sa.Column('sort_order', sa.Integer(), nullable=False),
    sa.Column('is_investable', sa.Boolean(), nullable=False),
    sa.Column('is_archived', sa.Boolean(), nullable=False),
    sa.Column('opened_on', sa.Date(), nullable=True),
    sa.Column('archived_at', sa.Date(), nullable=True),
    sa.Column('created_at', timestamp_type, nullable=False),
    sa.Column('updated_at', timestamp_type, nullable=False),
    sa.CheckConstraint("balance_type IN ('ASSET', 'LIABILITY')",
                       name="accounts_balance_type_check" if mysql else None),
    sa.ForeignKeyConstraint(['ledger_id'], ['ledgers.id'], ),
    sa.PrimaryKeyConstraint('id'),
    **table_options
    )
    with op.batch_alter_table('accounts', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_accounts_ledger_id'), ['ledger_id'], unique=False)

    op.create_table('sessions',
    sa.Column('token_hash', sa.String().with_variant(sa.String(64), "mysql"), nullable=False),
    sa.Column('user_id', sa.Integer(), nullable=False),
    sa.Column('expires_at', timestamp_type, nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('token_hash'),
    **table_options
    )
    with op.batch_alter_table('sessions', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_sessions_expires_at'), ['expires_at'], unique=False)
        batch_op.create_index(batch_op.f('ix_sessions_user_id'), ['user_id'], unique=False)

    op.create_table('user_ledgers',
    sa.Column('user_id', sa.Integer(), nullable=False),
    sa.Column('ledger_id', sa.Integer(), nullable=False),
    sa.Column('role', text_type, nullable=False),
    sa.Column('include_in_total', sa.Boolean(), nullable=False),
    sa.Column('is_hidden', sa.Boolean(), nullable=False),
    sa.Column('sort_order', sa.Integer(), nullable=False),
    sa.Column('created_at', timestamp_type, nullable=False),
    sa.CheckConstraint("role IN ('OWNER', 'EDITOR', 'VIEWER')"),
    sa.ForeignKeyConstraint(['ledger_id'], ['ledgers.id'], ),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('user_id', 'ledger_id'),
    **table_options
    )
    with op.batch_alter_table('user_ledgers', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_user_ledgers_ledger_id'), ['ledger_id'], unique=False)

    op.create_table('account_snapshots',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('account_id', sa.Integer(), nullable=False),
    sa.Column('snapshot_date', sa.Date(), nullable=False),
    sa.Column('balance', sa.BigInteger(), nullable=False),
    sa.Column('currency', text_type, nullable=False),
    sa.Column('notes', text_type, nullable=False),
    sa.Column('created_by', sa.Integer(), nullable=False),
    sa.Column('created_at', timestamp_type, nullable=False),
    sa.Column('updated_at', timestamp_type, nullable=False),
    sa.CheckConstraint('balance >= 0', name='account_snapshots_balance_check' if mysql else None),
    sa.ForeignKeyConstraint(['account_id'], ['accounts.id'], ),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('account_id', 'snapshot_date'),
    **table_options
    )
    op.create_table('financial_records',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('ledger_id', sa.Integer(), nullable=False),
    sa.Column('account_id', sa.Integer(), nullable=True),
    sa.Column('record_date', sa.Date(), nullable=False),
    sa.Column('record_type', text_type, nullable=False),
    sa.Column('category', text_type, nullable=False),
    sa.Column('amount', sa.BigInteger(), nullable=False),
    sa.Column('currency', text_type, nullable=False),
    sa.Column('granularity', text_type, nullable=False),
    sa.Column('period_start', sa.Date(), nullable=True),
    sa.Column('period_end', sa.Date(), nullable=True),
    sa.Column('description', text_type, nullable=False),
    sa.Column('created_by', sa.Integer(), nullable=False),
    sa.Column('created_at', timestamp_type, nullable=False),
    sa.Column('updated_at', timestamp_type, nullable=False),
    sa.CheckConstraint("granularity IN ('TRANSACTION', 'MONTHLY')"),
    sa.CheckConstraint("record_type IN ('INCOME', 'EXPENSE', 'INVESTMENT_GAIN', 'INVESTMENT_LOSS', 'TRANSFER_IN', 'TRANSFER_OUT', 'ADJUSTMENT')"),
    sa.ForeignKeyConstraint(['account_id'], ['accounts.id'], ),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['ledger_id'], ['ledgers.id'], ),
    sa.PrimaryKeyConstraint('id'),
    **table_options
    )
    with op.batch_alter_table('financial_records', schema=None) as batch_op:
        batch_op.create_index('ix_finance_ledger_date', ['ledger_id', 'record_date'], unique=False)

    # ### end Alembic commands ###


def downgrade():
    # ### commands auto generated by Alembic - please adjust! ###
    with op.batch_alter_table('financial_records', schema=None) as batch_op:
        batch_op.drop_index('ix_finance_ledger_date')

    op.drop_table('financial_records')
    op.drop_table('account_snapshots')
    with op.batch_alter_table('user_ledgers', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_user_ledgers_ledger_id'))

    op.drop_table('user_ledgers')
    with op.batch_alter_table('sessions', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_sessions_user_id'))
        batch_op.drop_index(batch_op.f('ix_sessions_expires_at'))

    op.drop_table('sessions')
    with op.batch_alter_table('accounts', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_accounts_ledger_id'))

    op.drop_table('accounts')
    op.drop_table('users')
    with op.batch_alter_table('login_limits', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_login_limits_reset_at'))

    op.drop_table('login_limits')
    op.drop_table('ledgers')
    with op.batch_alter_table('exchange_rates', schema=None) as batch_op:
        batch_op.drop_index('ix_exchange_pair_date')

    op.drop_table('exchange_rates')
    # ### end Alembic commands ###
