import { sqlite } from './db.js'

import schemaVersion from '../../../shared/schemas/database.json' with { type: 'json' }
import { backup } from './maintenance.js'

export const version = schemaVersion.head

// The existing version table is also the cross-process write lock.
function schema(client) {
  const mysql = client === 'mysql2'
  const pk = mysql
    ? 'INTEGER PRIMARY KEY AUTO_INCREMENT'
    : client === 'pg'
      ? 'SERIAL PRIMARY KEY'
      : 'INTEGER PRIMARY KEY AUTOINCREMENT'
  const stamps = `created_at ${mysql ? 'DATETIME(6)' : 'TIMESTAMP'} NOT NULL, updated_at ${mysql ? 'DATETIME(6)' : 'TIMESTAMP'} NOT NULL`
  const timestamp = mysql ? 'DATETIME(6)' : 'TIMESTAMP'
  const archived = 'is_archived BOOLEAN NOT NULL, archived_at DATE'
  return {
    users: `id ${pk}, username VARCHAR(64) NOT NULL UNIQUE, password_hash TEXT NOT NULL,
 analysis_json ${mysql ? "LONGTEXT" : "TEXT"}, display_name TEXT NOT NULL, base_currency TEXT NOT NULL, language TEXT NOT NULL,
 is_active BOOLEAN NOT NULL, is_admin BOOLEAN NOT NULL, ${stamps}`,
    ledgers: `id ${pk}, name TEXT NOT NULL, type TEXT NOT NULL, description TEXT NOT NULL,
 base_currency TEXT NOT NULL, icon TEXT NOT NULL, color TEXT NOT NULL, ${archived}, ${stamps}`,
    user_ledgers: `user_id INTEGER NOT NULL, ledger_id INTEGER NOT NULL, role TEXT NOT NULL,
 include_in_total BOOLEAN NOT NULL, is_hidden BOOLEAN NOT NULL, sort_order INTEGER NOT NULL,
 created_at ${timestamp} NOT NULL, PRIMARY KEY(user_id,ledger_id), CHECK(role IN ('OWNER','EDITOR','VIEWER')),
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(ledger_id) REFERENCES ledgers(id)`,
    accounts: `id ${pk}, ledger_id INTEGER NOT NULL, name TEXT NOT NULL, currency VARCHAR(3) NOT NULL,
 type TEXT NOT NULL, institution TEXT NOT NULL, description TEXT NOT NULL, icon TEXT NOT NULL,
 color TEXT NOT NULL, sort_order INTEGER NOT NULL, is_investable BOOLEAN NOT NULL, ${archived}, opened_on DATE,
 ${stamps}, FOREIGN KEY(ledger_id) REFERENCES ledgers(id)`,
    account_snapshots: `id ${pk}, account_id INTEGER NOT NULL, snapshot_date DATE NOT NULL,
 balance BIGINT NOT NULL, currency TEXT NOT NULL, notes TEXT NOT NULL, created_by INTEGER NOT NULL,
 ${stamps}, UNIQUE(account_id,snapshot_date), FOREIGN KEY(account_id) REFERENCES accounts(id),
 FOREIGN KEY(created_by) REFERENCES users(id)`,
    exchange_rates: `id ${pk}, base_currency VARCHAR(3) NOT NULL, quote_currency VARCHAR(3) NOT NULL,
 rate TEXT NOT NULL, rate_date DATE NOT NULL, source TEXT NOT NULL, supersedes_id INTEGER UNIQUE,
 created_at ${timestamp} NOT NULL, CHECK(base_currency <> quote_currency),
 FOREIGN KEY(supersedes_id) REFERENCES exchange_rates(id)`,
    financial_records: `id ${pk}, ledger_id INTEGER NOT NULL, account_id INTEGER, record_date DATE NOT NULL,
 record_type TEXT NOT NULL, category TEXT NOT NULL, amount BIGINT NOT NULL, currency TEXT NOT NULL,
 granularity TEXT NOT NULL, period_start DATE, period_end DATE, description TEXT NOT NULL,
 created_by INTEGER NOT NULL, voided_at ${timestamp}, ${stamps},
 CHECK(granularity IN ('TRANSACTION','MONTHLY')),
 CHECK(record_type IN ('INCOME','EXPENSE','INVESTMENT_GAIN','INVESTMENT_LOSS','TRANSFER_IN','TRANSFER_OUT','ADJUSTMENT')),
 FOREIGN KEY(ledger_id) REFERENCES ledgers(id), FOREIGN KEY(account_id) REFERENCES accounts(id),
 FOREIGN KEY(created_by) REFERENCES users(id)`,
    sessions: `token_hash VARCHAR(64) PRIMARY KEY NOT NULL, user_id INTEGER NOT NULL,
 expires_at ${timestamp} NOT NULL, FOREIGN KEY(user_id) REFERENCES users(id)`,
    login_limits: `${mysql ? '\x60key\x60' : '"key"'} VARCHAR(255) PRIMARY KEY NOT NULL,
 attempts INTEGER NOT NULL, reset_at ${timestamp} NOT NULL`,
  }
}
const indexes = {
  ix_user_ledgers_ledger_id: 'user_ledgers(ledger_id)',
  ix_accounts_ledger_id: 'accounts(ledger_id)',
  ix_exchange_pair_date: 'exchange_rates(base_currency,quote_currency,rate_date)',
  ix_finance_ledger_date: 'financial_records(ledger_id,record_date)',
  ix_sessions_user_id: 'sessions(user_id)',
  ix_sessions_expires_at: 'sessions(expires_at)',
  ix_login_limits_reset_at: 'login_limits(reset_at)',
}

async function upgrade(db) {
  const client = db.client.config.client
  const mysql = client === 'mysql2'
  const suffix = mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin' : ''
  const tables = schema(client)
  if (!(await db.schema.hasTable('alembic_version'))) {
    await db.raw('CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY)' + suffix)
  }
  const versions = await db('alembic_version').select()
  const old = versions[0]?.version_num
  if (versions.length > 1 || (old && !schemaVersion.revisions.includes(old))) throw Error('Unsupported database version')
  if (old === version) return
  if (!old) {
    for (const [name, definition] of Object.entries(tables))
      await db.raw(`CREATE TABLE ${name} (${definition})${suffix}`)
    for (const [name, target] of Object.entries(indexes)) await db.raw(`CREATE INDEX ${name} ON ${target}`)
    await db('alembic_version').insert({ version_num: version })
    return
  }
  if (old < '0002') await db.raw('ALTER TABLE financial_records ADD COLUMN voided_at TIMESTAMP NULL')
  if (old < '0005')
    await db.raw(
      `UPDATE users SET is_admin=TRUE, display_name=CASE WHEN display_name='Admin' THEN 'Administrator' ELSE display_name END WHERE username='admin'`,
    )
  const currency = `COALESCE((SELECT currency FROM account_snapshots WHERE account_id=accounts.id ORDER BY snapshot_date DESC LIMIT 1),
 (SELECT base_currency FROM ledgers WHERE id=accounts.ledger_id))`
  if (!(await db.schema.hasColumn("users", "analysis_json")))
    await db.raw("ALTER TABLE users ADD COLUMN analysis_json " + (mysql ? "LONGTEXT" : "TEXT"))
  if (sqlite(db) && old < "0007") {
    // Rebuild only legacy tables that need new CHECKs, columns or AUTOINCREMENT.
    async function rebuild(name, replacements = {}) {
      const dest = 'wallet_new_' + name
      await db.raw(`CREATE TABLE ${dest} (${tables[name]})`)
      const columns = (await db.raw(`PRAGMA table_info(${dest})`)).map((c) => c.name)
      await db.raw(
        `INSERT INTO ${dest} SELECT ${columns.map((c) => replacements[c] ?? c).join(',')} FROM ${name}`,
      )
      await db.raw(`DROP TABLE ${name}`)
      await db.raw(`ALTER TABLE ${dest} RENAME TO ${name}`)
    }
    if (old < '0005')
      await rebuild(
        'account_snapshots',
        old < '0004'
          ? {
              balance:
                "CASE WHEN account_id IN (SELECT id FROM accounts WHERE balance_type='LIABILITY') THEN -balance ELSE balance END",
            }
          : {},
      )
    await rebuild('accounts', old < '0006' ? { currency } : {})
    await rebuild('ledgers')
    await db.raw('CREATE INDEX ix_accounts_ledger_id ON accounts(ledger_id)')
    if ((await db.raw('PRAGMA foreign_key_check')).length) throw Error('Foreign key check failed')
  } else {
    if (old < '0004') {
      await db.raw(
        `ALTER TABLE account_snapshots DROP ${mysql ? 'CHECK' : 'CONSTRAINT'} account_snapshots_balance_check`,
      )
      await db.raw(
        "UPDATE account_snapshots SET balance=-balance WHERE account_id IN (SELECT id FROM accounts WHERE balance_type='LIABILITY')",
      )
      if (mysql) await db.raw('ALTER TABLE accounts DROP CHECK accounts_balance_type_check')
      await db.raw('ALTER TABLE accounts DROP COLUMN balance_type')
    }
    if (old < '0006') {
      if (old >= '0003') await db.raw('ALTER TABLE accounts ADD COLUMN currency VARCHAR(3)')
      await db.raw('UPDATE accounts SET currency=' + currency)
      await db.raw(
        mysql
          ? 'ALTER TABLE accounts MODIFY currency VARCHAR(3) NOT NULL'
          : 'ALTER TABLE accounts ALTER COLUMN currency SET NOT NULL',
      )
    }
  }
  await db('alembic_version').update({ version_num: version })
}

export async function migrate(db, cfg) {
  if (cfg && sqlite(db) && await db.schema.hasTable('alembic_version')) {
    const [row] = await db('alembic_version').select()
    if (row && row.version_num !== version && schemaVersion.revisions.includes(row.version_num))
      console.log('Pre-migration backup', backup({ ...cfg, url:cfg.migrationUrl || cfg.url }, 'before-upgrade'))
  }
  // SQLite requires foreign_keys to be changed outside the transaction (single-connection pool).
  if (sqlite(db)) await db.raw('PRAGMA foreign_keys=OFF')
  try {
    await db.transaction(async (tx) => {
      if (sqlite(tx)) {
        await tx.raw('CREATE TABLE IF NOT EXISTS alembic_version (version_num VARCHAR(32) PRIMARY KEY)')
        await tx.raw('UPDATE alembic_version SET version_num=version_num WHERE 0')
      }
      await upgrade(tx)
    })
  } catch (error) {
    if (error.errno === 1142)
      throw Error('CREATE command denied. Set MIGRATION_DATABASE_URL to a migration account.')
    throw error
  } finally {
    if (sqlite(db)) await db.raw('PRAGMA foreign_keys=ON')
  }
}
