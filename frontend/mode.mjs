import { existsSync, readFileSync, lstatSync } from 'node:fs'
import { resolve, relative, isAbsolute } from 'node:path'
import { parseEnv } from 'node:util'

export const root = resolve(import.meta.dirname, '..')
const envPath = resolve(root, '.env')
export function runtime(overrides = process.env, { dev = false } = {}) {
  const env = { ...(existsSync(envPath) && parseEnv(readFileSync(envPath, 'utf8'))), ...overrides }
  const choose = (name, fallback, values) => {
    const value = env[name] ?? fallback
    if (!values.includes(value)) throw Error(name + ' must be ' + values.join(' | '))
    return value
  }
  const flag = (key, fallback = 'false') => {
    const raw = env[key] ?? fallback
    if (!/^(true|false)$/i.test(raw)) throw Error(key + ' must be true | false')
    return raw.toLowerCase() === 'true'
  }
  const legacy = env.APP_MODE === undefined && flag('VITE_EXCEL_MODE')
  const local = choose('APP_MODE', legacy ? 'standalone' : 'server', ['server', 'standalone','android']) === 'standalone'
  const open = flag('AUTO_OPEN_BROWSER')
  const host = (key, fallback) => {
    const h = env[key] ?? fallback
    if (!/^[a-z0-9][a-z0-9.-]*$/i.test(h)) throw Error('Invalid ' + key)
    return h
  }
  const port = (key, fallback) => {
    const p = env[key] ?? fallback
    if (!/^\d+$/.test(p) || +p < 1 || +p > 65535) throw Error('Invalid ' + key)
    return +p
  }
  const address = (h, p) => 'http://' + (h === '0.0.0.0' ? '127.0.0.1' : h) + ':' + p
  function frontendAddress() {
    const frontHost = host('FRONTEND_HOST', env.APP_HOST ?? '127.0.0.1')
    const frontPort = port('FRONTEND_PORT', env.APP_PORT ?? 8888)
    return { frontHost, frontPort, web: address(frontHost, frontPort) }
  }
  if (env.APP_MODE === 'android') {
    const buildType = choose('ANDROID_BUILD_TYPE','debug',['debug','release'])
    const output = choose('ANDROID_OUTPUT','apk',['apk','aab','both'])
    const source = choose('ANDROID_DEFAULT_DATA_MODE','local',['local','remote'])
    const server = env.ANDROID_DEFAULT_SERVER_URL || ''
    if (buildType==='debug' && output!=='apk') throw Error('Debug supports APK only')
    if ((server || source==='remote') && (!URL.canParse(server) || !/^https:\/\/[^@/?#]+\/?$/.test(server)))
      throw Error('ANDROID_DEFAULT_SERVER_URL must be an HTTPS origin')
    return {android:true,local:false,buildType,output,source,server,outDir:resolve(root,'frontend/dist-android')}
  }
  if (local) {
    const storage = choose('STANDALONE_STORAGE', 'file', ['file', 'indexeddb'])
    const outDir = resolve(root, env.STANDALONE_OUTPUT_DIR ?? 'dist/standalone')
    const rel = relative(root, outDir)
    if (!rel || isAbsolute(rel) || rel.startsWith('..') || /^(?:\.|backend|frontend|shared|scripts|data|backups|docs|deploy|colab|release|dist[\\/](?:\.tmp|server|android|runtime-node|runtime-python))(?:[\\/]|$)/i.test(rel) || rel === 'dist')
      throw Error('STANDALONE_OUTPUT_DIR must be a dedicated output folder inside the project')
    let directory = root
    for (const part of rel.split(/[\\/]/).concat('index.html')) {
      directory = resolve(directory, part)
      if (lstatSync(directory, {throwIfNoEntry:false})?.isSymbolicLink())
        throw Error('STANDALONE_OUTPUT_DIR must not follow symlinks')
    }
    const page = resolve(outDir, 'index.html')
    if (existsSync(page) && !readFileSync(page, 'utf8').includes('data-wallet-standalone') &&
        !readFileSync(page, 'utf8').includes('<title>财富钱包</title>'))
      throw Error('STANDALONE_OUTPUT_DIR already contains a different index.html')
    return { local, storage, outDir, open, ...(dev && frontendAddress()) }
  }
  const backend = choose('BACKEND_TYPE', env.APP_MODE === undefined && env.VITE_EXCEL_MODE === 'false' ? 'node' : 'python', ['python', 'node'])
  const environment = choose('APP_ENV', 'production', ['development', 'production', 'local', 'server'])
  const { frontHost, frontPort, web } = frontendAddress()
  const backHost = dev ? host('BACKEND_HOST', '127.0.0.1') : frontHost
  const backPort = dev ? port('BACKEND_PORT', 8000) : frontPort
  if (dev && frontPort === backPort) throw Error('FRONTEND_PORT and BACKEND_PORT must differ')
  const api = dev ? env.API_BASE_URL ?? address(backHost, backPort) + '/api' : web + '/api'
  if (!URL.canParse(api) || !/^https?:\/\/[^@/?#]+\/api\/?$/.test(api)) throw Error('Invalid API_BASE_URL (expected http[s]://host[:port]/api)')
  flag('SQLITE_ENCRYPTION', 'true')
  choose('DEFAULT_LANGUAGE', 'zh-CN', ['zh-CN', 'en'])
  const codes = JSON.parse(readFileSync(resolve(root, 'shared/domain/currencies.json'), 'utf8'))
  if (!Object.hasOwn(codes, (env.DEFAULT_CURRENCY ?? 'CNY').toUpperCase())) throw Error('Invalid DEFAULT_CURRENCY')
  if (env.ADMIN_PASSWORD && !/^.{8,128}$/u.test(env.ADMIN_PASSWORD)) throw Error('Invalid ADMIN_PASSWORD length')
  for (const key of ['APP_NAME', 'BACKUP_DIR']) if (env[key]?.trim() === '') throw Error('Invalid ' + key)
  function target(value) {
    if (/^sqlite:\/\/\/.+/.test(value) && !value.endsWith(':memory:')) return resolve(root, value.slice(10))
    if (URL.canParse(value) && /^(mysql(\+pymysql)?|postgresql(\+psycopg)?):\/\//.test(value)) {
      const u = new URL(value)
      if (u.hostname && u.pathname.length > 1) return u.protocol.split('+')[0].replace(':','') + u.host + u.pathname
    }
    throw Error('Invalid database URL. Use a SQLite file, MySQL or PostgreSQL.')
  }
  const db = target(env.DATABASE_URL ?? 'sqlite:///./data/wealth_wallet.db')
  if (env.MIGRATION_DATABASE_URL && target(env.MIGRATION_DATABASE_URL) !== db)
    throw Error('MIGRATION_DATABASE_URL must reference the same database')
  return { local, open, backend, environment, frontHost, frontPort, backHost, backPort, api,
    web, outDir: resolve(root, 'dist/server') }
}
