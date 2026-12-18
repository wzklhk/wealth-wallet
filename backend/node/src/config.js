import { readFileSync, existsSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { parse } from 'dotenv'
import lockfile from 'proper-lockfile'

export const root = resolve(import.meta.dirname, '../../..')
function readEnv(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}
export function config(env = process.env) {
  const file = resolve(env.WEALTH_WALLET_ENV_FILE || resolve(root, '.env'))
  const saved = parse(readEnv(file))
  const options = { ...saved, ...env }
  const flag = (options.SQLITE_ENCRYPTION ?? 'true').trim().toLowerCase()
  if (!['true', 'false'].includes(flag)) throw Error('SQLITE_ENCRYPTION must be true or false')
  return {
    file,
    readOnlyEnv: env.WEALTH_WALLET_ENV_READONLY === '1',
    encrypted: flag === 'true',
    url: options.DATABASE_URL || 'sqlite:///./data/wealth_wallet.db',
    migrationUrl: options.MIGRATION_DATABASE_URL,
    backups: resolve(env.WEALTH_WALLET_STATE_ROOT || root, options.BACKUP_DIR || 'backups'),
    mysqlPublicKey: options.MYSQL_SERVER_PUBLIC_KEY,
    mysqlCA: options.MYSQL_SSL_CA,
    server: options.APP_ENV === 'server',
    host: options.BACKEND_HOST || '127.0.0.1',
    port: Number(options.BACKEND_PORT || 8000),
    name: options.APP_NAME || 'Wealth Wallet',
    currency: (options.DEFAULT_CURRENCY || 'CNY').toUpperCase(),
    language: options.DEFAULT_LANGUAGE || 'zh-CN',
    secret(key) {
      const value = env[key]?.trim() ? env[key] : parse(readEnv(file))[key]
      return value?.trim() ? value : undefined
    },
  }
}

export async function initialPassword(cfg, key, database) {
  const configured = cfg.secret(key)
  if (configured) return configured
  if (cfg.readOnlyEnv) throw Error(`Set ${key} before starting. Temporary overrides do not write to .env.`)
  const release = await lockfile.lock(cfg.file, {
    realpath: false,
    lockfilePath: cfg.file + '.node-lock',
    retries: { retries: 25, minTimeout: 100, maxTimeout: 400 },
  })
  try {
    if (cfg.secret(key)) return cfg.secret(key)
    if (database && ['', '-wal', '-journal'].some((ext) => existsSync(database + ext)))
      throw Error(
        'Existing SQLite database requires its original SQLITE_PASSWORD or SQLITE_ENCRYPTION=false for plaintext',
      )
    const password = randomBytes(32).toString('base64url')
    const original = readEnv(cfg.file)
    const content = original.replace(new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=.*$`, 'gm'), '')
    const stage = cfg.file + '.' + randomBytes(8).toString('hex')
    writeFileSync(stage, content.trimEnd() + '\n' + key + '=' + password + '\n', { mode: 0o600, flag: 'wx' })
    try {
      renameSync(stage, cfg.file)
    } catch (error) {
      unlinkSync(stage)
      throw error
    }
    console.log(`Generated ${key} in ${cfg.file}`)
    return password
  } finally {
    await release()
  }
}
