import { normalize } from '@wallet/domain/numeric.js'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const appVersion = (() => {
  for (const rel of ['../../../VERSION', '../../../../VERSION']) {
    const p = resolve(import.meta.dirname, rel)
    if (existsSync(p)) return readFileSync(p, 'utf8').trim()
  }
  const pkg = resolve(import.meta.dirname, '../package.json')
  return existsSync(pkg) ? JSON.parse(readFileSync(pkg, 'utf8')).version : '0.1.0'
})()
import Fastify from 'fastify'
import json from 'secure-json-parse'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import assets from '@fastify/static'
import swagger from '@fastify/swagger'
import docs from '@fastify/swagger-ui'
import { jsonSchemaTransform, validatorCompiler } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { responseDates } from './contract.ts'
import { config } from './config.js'
import { database, transaction, constraint } from './db.js'
import { migrate, version } from './migrate.js'
import { ApiError, Preview } from './common.js'
import { requireAdmin } from './access.ts'
import { authenticate, authRoutes, initialize } from './auth.js'
import { catalogRoutes } from './catalog.js'
import { snapshotRoutes } from './snapshots.js'
import { entryRoutes } from './entries.js'
import { reportRoutes } from './reports.js'
import { dataRoutes } from './data.js'
import { queryId } from './schemas.js'

function errorHandler(error, req, reply) {
  reply.removeHeader('set-cookie')
  if (error instanceof ApiError) return reply.code(error.status).send({ detail: error.message })
  if (error.validation) {
    const detail = error.validation.map((issue) => ({
      loc: [error.validationContext, ...issue.instancePath.split('/').slice(1)],
      msg: issue.message,
      type: issue.keyword,
    }))
    return reply.code(422).send({ detail })
  }
  if (constraint(error)) return reply.code(409).send({ detail: 'The operation conflicts with existing data' })
  if (error.statusCode === 413) return reply.code(413).send({ detail: 'Upload exceeds 5 MB' })
  if (error.statusCode >= 400 && error.statusCode < 500)
    return reply.code(error.statusCode).send({ detail: 'Invalid request' })
  // Do not log SQL with interpolated parameters, password hashes or request bodies.
  console.error(
    error.name,
    error.code,
    error.stack
      ?.split('\n')
      .filter((line) => line.startsWith('    at '))
      .slice(0, 4),
  )
  if (error.code)
    return reply.code(503).send({ detail: 'Database unavailable. Verify migrations and retry.' })
  return reply.code(500).send({ detail: 'Internal server error' })
}

function register(app, pool, cfg) {
  return (method, path, options, handler) => {
    const params = {}
    for (const [, key] of path.matchAll(/:(\w+)/g)) params[key] = key === 'id' ? queryId : z.string()
    const schema = { tags: [path.split('/')[1]] }
    if (Object.keys(params).length) schema.params = z.object(params)
    if (options.body) schema.body = options.body
    if (options.query) schema.querystring = options.query
    app.route({
      method,
      url: '/api' + path,
      schema,
      async handler(req, reply) {
        reply.code(options.status || 200)
        let result
        try {
          result = await transaction(pool, method !== 'GET', async (db) => {
            const user = options.public ? null : await authenticate(db, req)
            if (options.admin) requireAdmin(user)
            return handler({
              db,
              user,
              cfg,
              req,
              reply,
              params: req.params,
              id: req.params.id,
              body: req.body,
              query: req.query,
            })
          })
        } catch (error) {
          if (error instanceof Preview) return error.data
          throw error
        }
        // Run network requests and file transfers after releasing the database connection.
        if (typeof result === 'function') return result()
        return responseDates(result)
      },
    })
  }
}

/** @param {string | undefined} [web] */
export async function createApp(cfg = config(), web = undefined) {
  const pool = await database(cfg)
  const app = Fastify({ exposeHeadRoutes: false, bodyLimit: 6000000 })
  app.addHook('onClose', async () => pool.destroy())
  try {
    const migration = cfg.migrationUrl ? await database(cfg, cfg.migrationUrl) : pool
    try {
      await migrate(migration, cfg)
    } finally {
      if (migration !== pool) await migration.destroy()
    }
    if ((await pool('alembic_version').first())?.version_num !== version)
      throw Error('Database migration required')
    await initialize(pool, cfg)
    app.setErrorHandler(errorHandler)
    app.addHook('onRequest', async (req, reply) => {
      reply.headers({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
      })
      if (req.url.startsWith('/api/')) {
        reply.header('Cache-Control', 'no-store')
        if (
          ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
          req.headers['x-wealth-request'] !== '1'
        )
          throw new ApiError(403, 'Missing same-origin request header')
      }
    })
    // Preserve JSON numeric literals before binary floating-point conversion loses minor units.
    app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
      try {
        const parsed = json.parse(body, (key, value, context) =>
          typeof value === 'number' && ['balance', 'amount', 'rate'].includes(key) ? normalize(context.source, key, true) : value,
        )
        done(null, parsed)
      } catch {
        done(new ApiError(422, 'Invalid request'))
      }
    })
    app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) =>
      done(null, body || undefined),
    )
    await app.register(cookie)
    await app.register(multipart, { limits: { fileSize: 5000000, files: 1, fields: 5 } })
    await app.register(swagger, {
      openapi: { info: { title: cfg.name, version: appVersion } },
      transform: jsonSchemaTransform,
    })
    await app.register(docs, { routePrefix: '/docs' })
    app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger())
    app.setValidatorCompiler(validatorCompiler)
    const route = register(app, pool, cfg)
    route('GET', '/health', { public: true }, async ({ db }) => {
      await db('alembic_version').first()
      return { status: 'ok' }
    })
    for (const routes of [authRoutes, catalogRoutes, entryRoutes, snapshotRoutes, reportRoutes, dataRoutes])
      routes(route, cfg)
    const built = web && existsSync(resolve(web, 'index.html'))
    if (built) await app.register(assets, { root: web, serve: false, cacheControl: false })
    if (built && existsSync(resolve(web, 'assets')))
      await app.register(assets, { root: resolve(web, 'assets'), prefix: '/assets/', decorateReply: false,
        maxAge: '1y', immutable: true })
    app.setNotFoundHandler(async (req, reply) => {
      if (!built || !['GET', 'HEAD'].includes(req.method) || /^\/(?:api|assets)(?:[/?]|$)/.test(req.url))
        return reply.code(404).send({ detail: 'Endpoint not found' })
      reply.header('Cache-Control', 'no-cache')
      reply.header(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'",
      )
      return reply.sendFile('index.html', web)
    })
    await app.ready()
    return app
  } catch (error) {
    await pool.destroy()
    throw error
  }
}
