import { createServer } from 'node:http'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { createReadStream, statSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { once } from 'node:events'

const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript',
  '.woff2':'font/woff2', '.svg':'image/svg+xml', '.png':'image/png' }
export async function frontend(cfg, dev) {
  if (dev) {
    const { createServer } = await import('vite')
    const vite = await createServer({ root: import.meta.dirname })
    await vite.listen()
    return vite
  }
  const upstream = new URL(cfg.api)
  const server = createServer((req,res) => {
    const path = req.url.split('?')[0]
    if (path.startsWith('/api/')) {
      const send = upstream.protocol === 'https:' ? https : http
      const proxy = send({ hostname: upstream.hostname, port: upstream.port, method:req.method,
        path:req.url, headers:{ ...req.headers, host:upstream.host }, timeout:60000 }, reply => {
        res.writeHead(reply.statusCode, reply.headers)
        reply.pipe(res)
      })
      proxy.on('timeout', () => proxy.destroy())
      proxy.on('error', () => { res.statusCode = 502; res.end('Backend unavailable') })
      req.pipe(proxy)
      return
    }
    const asset = /^\/assets\/[\w.-]+$/.test(path)
    const file = resolve(cfg.outDir, asset ? path.slice(1) : 'index.html')
    if (!['GET','HEAD'].includes(req.method) || !statSync(file,{throwIfNoEntry:false})?.isFile()) {
      res.writeHead(404).end()
      return
    }
    res.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream')
    res.setHeader('Cache-Control', asset ? 'public, max-age=31536000, immutable' : 'no-cache')
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'")
    createReadStream(file).on('error', () => res.destroy()).pipe(res)
  })
  server.listen(cfg.frontPort,cfg.frontHost)
  await once(server,'listening')
  return { close() { server.close(); server.closeAllConnections() } }
}
