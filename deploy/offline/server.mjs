import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const app = import.meta.dirname
const state = process.env.WEALTH_WALLET_STATE_ROOT || resolve(app, '..')
const info = JSON.parse(readFileSync(resolve(app, 'build.json')))
if (process.versions.node.split('.')[0] !== info.runtime.split('.')[0] ||
    process.platform !== info.platform || process.arch !== info.arch)
  throw Error('Incompatible runtime. Expected Node ' + info.runtime + ' ' + info.platform + '/' + info.arch)
if (!existsSync(resolve(app, 'dist/server/index.html'))) throw Error('Missing web build. Re-extract the package.')
const file = resolve(state, process.env.WEALTH_WALLET_ENV_FILE || 'config/wallet.env')
if (!process.env.WEALTH_WALLET_STATE_ROOT) {
  if (!existsSync(file)) throw Error('Copy config/wallet.env.example to config/wallet.env before first start')
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!/^\s*(?:#.*|[A-Za-z_]\w*\s*=.*)?$/.test(line)) throw Error('Invalid config/wallet.env line')
  }
}
Object.assign(process.env, { WEALTH_WALLET_STATE_ROOT: state, WEALTH_WALLET_ENV_FILE: file,
  WEALTH_WALLET_SERVE_WEB: '1', NODE_ENV: 'production' })
const { config } = await import('./backend/node/src/config.js')
const cfg = config()
if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) throw Error('Invalid BACKEND_PORT')
if (cfg.migrationUrl && cfg.migrationUrl !== cfg.url && cfg.url.startsWith('sqlite:'))
  throw Error('Use the same SQLite DATABASE_URL for migration')
await import('./backend/node/src/start.js')
if (process.env.WEALTH_WALLET_SUPERVISED === '1') {
  process.stdin.once('end', () => {
    process.stdin.pause()
    process.emit('SIGTERM')
  })
  process.stdin.resume()
}
