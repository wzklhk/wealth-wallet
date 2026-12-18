import { createApp } from './app.js'
import { resolve } from 'node:path'
import { config, root } from './config.js'

const cfg = config()
const web = process.env.WEALTH_WALLET_SERVE_WEB === '1' ? resolve(root, 'dist/server') : undefined
const app = await createApp(cfg, web)
try {
  const address = await app.listen({ host: cfg.host, port: cfg.port })
  console.log('Wealth Wallet listening at ' + address)
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
} catch (error) {
  await app.close()
  throw error
}
