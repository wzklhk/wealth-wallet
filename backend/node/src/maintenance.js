import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { mkdirSync, writeFileSync, renameSync, existsSync, rmSync } from 'node:fs'
import Database from 'better-sqlite3'
import { configureSqlite, sqliteFile } from './db.js'

function file(cfg) {
  const path = sqliteFile(cfg.url)
  if (!path || path === ':memory:' || !existsSync(path))
    throw Error('SQLite backup requires an existing file database')
  return path
}
function password(cfg) {
  const key = cfg.secret('SQLITE_PASSWORD')
  if (!key || key.includes('\0'))
    throw Error('Set SQLITE_PASSWORD before converting or opening an encrypted database')
  return key
}
function using(path, key, action, readonly = true) {
  const db = new Database(path, { readonly, fileMustExist: true })
  try {
    configureSqlite(db, key)
    db.pragma('trusted_schema=OFF')
    return action(db)
  } finally {
    db.close()
  }
}
function validate(db) {
  const result = db.pragma('integrity_check')
  if (result.length !== 1 || result[0].integrity_check !== 'ok' || db.pragma('foreign_key_check').length)
    throw Error('SQLite integrity check failed')
  const rows = db.prepare('SELECT version_num FROM alembic_version').all()
  if (rows.length !== 1) throw Error('Invalid database version')
  return rows[0].version_num
}
function copy(source, destination, from, to) {
  writeFileSync(destination, '', { flag: 'wx', mode: 0o600 })
  try {
    const version = using(source, from, (db) => {
      const version = validate(db)
      db.prepare('VACUUM INTO ?').run(destination)
      return version
    })
    if (from !== to)
      using(
        destination,
        from,
        (db) => {
          db.pragma("cipher='sqlcipher'")
          db.pragma('legacy=4')
          db.rekey(Buffer.from(to ?? ''))
        },
        false,
      )
    if (using(destination, to, validate) !== version) throw Error('Inconsistent database version')
    return destination
  } catch (error) {
    rmSync(destination, { force: true })
    throw error
  }
}
export function backup(cfg, prefix = 'wealth-wallet') {
  const source = file(cfg)
  const key = cfg.encrypted ? password(cfg) : undefined
  mkdirSync(cfg.backups, { recursive: true, mode: 0o700 })
  return copy(
    source,
    resolve(cfg.backups, `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}.sqlite3`),
    key,
    key,
  )
}
export function convert(cfg, destination, encrypt) {
  const key = password(cfg)
  return copy(file(cfg), resolve(destination), encrypt ? undefined : key, encrypt ? key : undefined)
}
export function restore(cfg, source) {
  const dest = file(cfg)
  if (resolve(source) === dest) throw Error('Select a separate backup file')
  const key = cfg.encrypted ? password(cfg) : undefined
  const stage = copy(source, dest + '.' + randomUUID() + '.sqlite3', key, key)
  try {
    const installed = using(dest, key, validate)
    using(
      stage,
      key,
      (db) => {
        if (validate(db) !== installed)
          throw Error('Backup schema version differs from the installed database')
        db.exec('BEGIN; DELETE FROM sessions; DELETE FROM login_limits; COMMIT')
        validate(db)
      },
      false,
    )
    const before = backup(cfg, 'before-restore')
    if (['-wal', '-journal', '-shm'].some((ext) => existsSync(dest + ext)))
      throw Error('Close all SQLite connections before restoring')
    renameSync(stage, dest)
    return before
  } finally {
    rmSync(stage, { force: true })
  }
}
