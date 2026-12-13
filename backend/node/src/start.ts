import { createApp } from './app.js'
import { config } from './config.js'

const cfg = config()
const app = await createApp(cfg)
try {
  const address = await app.listen({ host: cfg.host, port: cfg.port })
  console.log('Wealth Wallet listening at ' + address)
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
} catch (error) {
  await app.close()
  throw error
}
