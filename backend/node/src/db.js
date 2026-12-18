import knex from 'knex'
import pg from 'pg'
import { resolve, dirname } from 'node:path'
import { mkdirSync, readFileSync } from 'node:fs'
import { initialPassword, root } from './config.js'

export const now = (ms = Date.now()) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '000')
export const sqlite = (db) => db.client.config.client === 'better-sqlite3'
export function sqliteFile(url) {
  if (!url.startsWith('sqlite:///')) return null
  const file = url.slice(10)
  return file === ':memory:' ? file : resolve(process.env.WEALTH_WALLET_STATE_ROOT || root, file)
}

export function configureSqlite(conn, password) {
  conn.pragma('busy_timeout=15000')
  if (password !== undefined) {
    if (!password?.trim() || password.includes('\0'))
      throw Error('Set SQLITE_PASSWORD before opening encrypted SQLite')
    conn.pragma("cipher='sqlcipher'")
    conn.pragma('legacy=4')
    conn.key(Buffer.from(password))
    conn.pragma('temp_store=MEMORY')
  }
  try {
    conn.prepare('select name from sqlite_schema limit 1').get()
  } catch (error) {
    if (error.code === 'SQLITE_NOTADB')
      throw Error(
        password
          ? 'Cannot open encrypted SQLite. Check SQLITE_PASSWORD or convert a plaintext database.'
          : 'Cannot open plaintext SQLite. Check SQLITE_ENCRYPTION.',
      )
    throw error
  }
  conn.pragma('foreign_keys=ON')
}

function normalize(row) {
  if (Array.isArray(row)) return row.map(normalize)
  if (row && typeof row === 'object') {
    for (const [key, value] of Object.entries(row)) {
      if (value == null) continue
      if (typeof value === 'bigint')
        row[key] = ['balance', 'amount'].includes(key) ? String(value) : Number(value)
      if (key.startsWith('is_') || key === 'include_in_total') row[key] = Boolean(row[key])
    }
  }
  return row
}

export async function database(cfg, url = cfg.url) {
  const filename = sqliteFile(url)
  const common = { postProcessResponse: normalize, pool: { min: 0, max: 10 } }
  if (filename) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true })
    const password = cfg.encrypted
      ? await initialPassword(cfg, 'SQLITE_PASSWORD', filename === ':memory:' ? null : filename)
      : undefined
    return knex({
      ...common,
      client: 'better-sqlite3',
      connection: { filename, options: { safeIntegers: true } },
      useNullAsDefault: true,
      pool: {
        min: 1,
        max: 1,
        afterCreate(conn, done) {
          try {
            configureSqlite(conn, password)
            done(null, conn)
          } catch (error) {
            conn.close()
            done(error)
          }
        },
      },
    })
  }
  const uri = url.replace(/^mysql\+pymysql:/, 'mysql:').replace(/^postgresql\+psycopg:/, 'postgresql:')
  if (uri.startsWith('postgresql:')) {
    // Keep DATE and TIMESTAMP WITHOUT TIME ZONE independent of the host timezone.
    const types = {
      getTypeParser: (oid, format) =>
        [1082, 1114].includes(oid) ? (v) => v : pg.types.getTypeParser(oid, format),
    }
    return knex({ ...common, client: 'pg', connection: { connectionString: uri, types } })
  }
  if (!uri.startsWith('mysql:')) throw Error('DATABASE_URL must select SQLite, MySQL or PostgreSQL')
  const target = new URL(uri)
  const params = Object.fromEntries(target.searchParams)
  const { connect_timeout, ...rest } = params
  if (cfg.mysqlPublicKey) rest.serverPublicKey = readFileSync(resolve(root, cfg.mysqlPublicKey), 'utf8')
  if (cfg.mysqlCA)
    rest.ssl = { ca: readFileSync(resolve(root, cfg.mysqlCA), 'utf8'), rejectUnauthorized: true }
  return knex({
    ...common,
    client: 'mysql2',
    connection: {
      charset: 'utf8mb4',
      ...rest,
      host: target.hostname,
      port: Number(target.port || 3306),
      user: decodeURIComponent(target.username),
      password: decodeURIComponent(target.password),
      database: decodeURIComponent(target.pathname.slice(1)),
      connectTimeout: Number(connect_timeout || 10) * 1000,
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
    },
  })
}

export async function transaction(db, write, handler) {
  const options = sqlite(db) ? {} : { isolationLevel: write ? 'read committed' : 'repeatable read' }
  return db.transaction(async (tx) => {
    if (write) {
      // Acquire SQLite's write lock before reading permissions, including across processes.
      if (sqlite(tx)) await tx.raw('UPDATE alembic_version SET version_num=version_num WHERE 0')
      else if ((await tx('alembic_version').forUpdate()).length !== 1) throw Error('Missing database version')
    }
    return handler(tx)
  }, options)
}

export async function insert(db, table, fields) {
  const created_at = now()
  const data =
    table === 'exchange_rates' ? { ...fields, created_at } : { ...fields, created_at, updated_at: created_at }
  const query = db(table).insert(data)
  const id = db.client.config.client === 'pg' ? (await query.returning('id'))[0].id : Number((await query)[0])
  return db(table).where({ id }).first()
}
export async function update(db, table, id, fields) {
  await db(table)
    .where({ id })
    .update({ ...fields, updated_at: now() })
  return db(table).where({ id }).first()
}
export const constraint = (error) =>
  /^(SQLITE_CONSTRAINT|23|ER_DUP_ENTRY|ER_ROW_IS_REFERENCED|ER_NO_REFERENCED_ROW)/.test(error.code)
