import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { config, initialPassword } from '../src/config.js'
import { database, sqliteFile, transaction } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { initialize } from '../src/auth.js'
import { backup, restore, convert } from '../src/maintenance.js'
import { major, minor } from '../src/common.js'

function environment(t, encrypted = false) {
  const dir = mkdtempSync(join(tmpdir(), 'wallet-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return {
    WEALTH_WALLET_ENV_FILE: join(dir, '.env'),
    DATABASE_URL: 'sqlite:///' + join(dir, 'wallet.db'),
    BACKUP_DIR: join(dir, 'backups'),
    SQLITE_ENCRYPTION: String(encrypted),
  }
}
async function open(cfg, fn) {
  const db = await database(cfg)
  try {
    return await fn(db)
  } finally {
    await db.destroy()
  }
}
test('migrations preserve legacy debt, currency, ownership and foreign keys', async (t) => {
  const cfg = config(environment(t))
  await open(cfg, async (db) => {
    await migrate(db)
    await initialize(db, cfg)
    const stamps = { created_at: '2025-01-01', updated_at: '2025-01-01' }
    await db('users').where({ id: 1 }).update({ display_name: 'Admin', is_admin: false })
    await db('ledgers').insert({
      id: 7,
      name: 'L',
      type: '',
      description: '',
      base_currency: 'EUR',
      icon: '',
      color: '',
      is_archived: false,
      ...stamps,
    })
    await db('user_ledgers').insert({
      ledger_id: 7,
      user_id: 1,
      role: 'OWNER',
      include_in_total: true,
      is_hidden: false,
      sort_order: 0,
      created_at: stamps.created_at,
    })
    await db.raw(
      "ALTER TABLE accounts ADD COLUMN balance_type TEXT CHECK(balance_type IN ('ASSET','LIABILITY'))",
    )
    const account = {
      ledger_id: 7,
      name: 'Card',
      type: '',
      currency: 'CNY',
      institution: '',
      description: '',
      color: '',
      icon: '',
      sort_order: 0,
      is_investable: false,
      is_archived: false,
      ...stamps,
    }
    await db('accounts').insert([
      { ...account, id: 2, balance_type: 'LIABILITY' },
      { ...account, id: 3, balance_type: 'ASSET' },
    ])
    await db('account_snapshots').insert({
      account_id: 2,
      currency: 'JPY',
      balance: '100',
      snapshot_date: '2025-01-01',
      notes: '',
      created_by: 1,
      ...stamps,
    })
    await db('alembic_version').update({ version_num: '0002' })
    await migrate(db)
    await migrate(db)
    assert.equal((await db('alembic_version').first()).version_num, '0008')
    assert.equal((await db('users').first()).display_name, 'Administrator')
    assert.deepEqual(await db('accounts').orderBy('id').select('currency'), [
      { currency: 'JPY' },
      { currency: 'EUR' },
    ])
    assert.equal((await db('account_snapshots').first()).balance, '-100')
    assert.equal((await db('user_ledgers').first()).role, 'OWNER')
    assert.equal(await db.schema.hasColumn('accounts', 'balance_type'), false)
    assert.deepEqual(await db.raw('PRAGMA foreign_key_check'), [])
    assert.deepEqual(await db.raw('PRAGMA foreign_keys'), [{ foreign_keys: 1 }])
    await db('alembic_version').update({ version_num: '9999' })
    await assert.rejects(migrate(db), /Unsupported/)
  })
})
test('temporary settings never persist generated passwords', async (t) => {
  const env = { ...environment(t), WEALTH_WALLET_ENV_READONLY: '1' }
  writeFileSync(env.WEALTH_WALLET_ENV_FILE, 'APP_NAME=Test\n')
  await assert.rejects(initialPassword(config(env), 'ADMIN_PASSWORD'), /Set ADMIN_PASSWORD/)
  env.ADMIN_PASSWORD = 'temporary-test'
  assert.equal(await initialPassword(config(env), 'ADMIN_PASSWORD'), env.ADMIN_PASSWORD)
  assert.equal(readFileSync(env.WEALTH_WALLET_ENV_FILE, 'utf8'), 'APP_NAME=Test\n')
})
test('first start creates credentials once and refuses to replace missing secrets', async (t) => {
  const env = environment(t, true)
  writeFileSync(env.WEALTH_WALLET_ENV_FILE, 'APP_NAME=Test\nSQLITE_PASSWORD=\n')
  const cfg = config(env)
  await open(cfg, async (db) => {
    await migrate(db)
    await initialize(db, cfg)
  })
  const password = cfg.secret('ADMIN_PASSWORD')
  assert.ok(password.length > 8)
  assert.ok(cfg.secret('SQLITE_PASSWORD'))
  assert.equal(config(env).name, 'Test')
  await open(cfg, async (db) => {
    await initialize(db, cfg)
    assert.equal((await db('users')).length, 1)
    assert.equal(cfg.secret('ADMIN_PASSWORD'), password)
    writeFileSync(cfg.file, '')
    await assert.rejects(initialize(db, cfg), /original ADMIN_PASSWORD/)
  })
  const original = readFileSync(sqliteFile(cfg.url))
  await assert.rejects(database(cfg), /original SQLITE_PASSWORD/)
  await assert.rejects(open(config({ ...env, SQLITE_PASSWORD: 'wrong' }), migrate))
  assert.deepEqual(readFileSync(sqliteFile(cfg.url)), original)
})
test('configured admin password length checked only on initialization', async (t) => {
  const env = environment(t)
  const cfg = config({ ...env, ADMIN_PASSWORD: 'short' })
  await open(cfg, async (db) => {
    await migrate(db)
    await assert.rejects(initialize(db, cfg), /ADMIN_PASSWORD/)
    assert.deepEqual(await db('users'), [])
    await initialize(db, config({ ...env, ADMIN_PASSWORD: '12345678' }))
    await initialize(db, cfg)
    assert.equal((await db('users')).length, 1)
  })
})
for (const encrypted of [true, false])
  test('backup and offline restore revoke sessions, encrypted=' + encrypted, async (t) => {
    const cfg = config({
      ...environment(t, encrypted),
      SQLITE_PASSWORD: "a quoted '口令'",
      ADMIN_PASSWORD: 'test-password',
    })
    await open(cfg, async (db) => {
      await migrate(db)
      await initialize(db, cfg)
      await db('sessions').insert({ token_hash: 'test', user_id: 1, expires_at: '2030-01-01' })
    })
    const saved = backup(cfg)
    assert.equal(readFileSync(saved).subarray(0, 16).toString() === 'SQLite format 3\0', !encrypted)
    await open(cfg, (db) => db('users').where({ id: 1 }).update({ display_name: 'After' }))
    const before = restore(cfg, saved)
    assert.ok(existsSync(before))
    await open(cfg, async (db) => {
      assert.deepEqual(await db('sessions'), [])
      assert.equal((await db('users').first()).display_name, 'Administrator')
    })
    await open({ ...cfg, url: 'sqlite:///' + before }, async (db) =>
      assert.equal((await db('users').first()).display_name, 'After'),
    )
  })
test('encryption conversion preserves original, schema and metadata', async (t) => {
  const cfg = config({ ...environment(t), SQLITE_PASSWORD: 'example-test' })
  const source = sqliteFile(cfg.url)
  await open(cfg, async (db) => {
    await migrate(db)
    await db.raw('PRAGMA user_version=7')
    await db.raw('PRAGMA application_id=12345')
  })
  const original = readFileSync(source)
  const encrypted = convert(cfg, source + '.enc', true)
  const decrypted = convert({ ...cfg, url: 'sqlite:///' + encrypted }, source + '.plain', false)
  assert.throws(() => convert(cfg, encrypted, true), /EEXIST/)
  assert.deepEqual(readFileSync(source), original)
  await open({ ...cfg, url: 'sqlite:///' + decrypted }, async (db) => {
    assert.equal((await db.raw('PRAGMA user_version'))[0].user_version, 7)
    assert.equal((await db.raw('PRAGMA application_id'))[0].application_id, 12345)
  })
})
test('minor units do not round through JS Number and transaction errors roll back', async (t) => {
  const cfg = config(environment(t))
  await open(cfg, async (db) => {
    await migrate(db)
    const input = '9007199254740.993'
    await db.raw('CREATE TABLE test_money(amount BIGINT)')
    await db('test_money').insert({ amount: minor(input, 'KWD') })
    const row = await db('test_money').first()
    assert.equal(major(row.amount, 'KWD'), input)
    await assert.rejects(
      transaction(db, true, async (tx) => {
        await tx('test_money').delete()
        minor('0.01', 'JPY')
      }),
      /precision/,
    )
    assert.deepEqual(await db('test_money'), [row])
  })
})
test('CLI migration selects its own URL and demo is explicit and empty-database only', async (t) => {
  const env = { ...environment(t), DEMO_PASSWORD: 'example-demo' }
  const migrationUrl = env.DATABASE_URL + '.other'
  const cli = (command, extra = {}) =>
    spawnSync(process.execPath, ['--experimental-strip-types', resolve(import.meta.dirname, '../src/cli.js'), command], {
      env: { ...process.env, ...env, MIGRATION_DATABASE_URL: '', ...extra },
      encoding: 'utf8',
    })
  assert.equal(cli('migrate', { MIGRATION_DATABASE_URL: migrationUrl }).status, 0)
  assert.ok(existsSync(sqliteFile(migrationUrl)))
  assert.ok(!existsSync(sqliteFile(env.DATABASE_URL)))
  assert.equal(cli('migrate').status, 0)
  await open(config(env), async (db) => assert.deepEqual(await db('users'), []))
  assert.equal(cli('demo').status, 0)
  assert.notEqual(cli('demo').status, 0)
  await open(config(env), async (db) => {
    assert.equal((await db('users').first()).username, 'demo')
    assert.equal((await db('accounts')).length, 5)
  })
})
