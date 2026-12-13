import { createHash, randomBytes } from 'node:crypto'
import { hash, verify } from '@node-rs/argon2'
import { z } from 'zod'
import { initialPassword } from './config.js'
import { insert, now, sqlite, transaction, update } from './db.js'
import { check, pick } from './common.js'
import { setRole, otherOwner } from './access.js'
import * as s from './schemas.js'

const cookie = 'wealth_session'
const token = () => randomBytes(32).toString('base64url')
const digest = (value) => createHash('sha256').update(value).digest('hex')
const encode = (password) => hash(password, { memoryCost: 65536, timeCost: 3, parallelism: 4 })
const dummy = encode(token())
const publicUser = (row) =>
  pick(row, ['id', 'username', 'display_name', 'base_currency', 'language', 'is_admin', 'is_active'])

export async function authenticate(db, req) {
  const value = req.cookies[cookie]
  const user =
    value &&
    value.length <= 64 &&
    (await db('users')
      .join('sessions', 'sessions.user_id', 'users.id')
      .where({ token_hash: digest(value), is_active: true })
      .where('expires_at', '>', now())
      .first('users.*'))
  check(user, 401, 'Sign in to continue')
  return user
}
async function revoke(db, req) {
  const value = req.cookies[cookie]
  if (value && value.length <= 64)
    await db('sessions')
      .where({ token_hash: digest(value) })
      .delete()
}
async function startSession(db, req, reply, user, cfg) {
  await revoke(db, req)
  await db('sessions').where('expires_at', '<=', now()).delete()
  const value = token(),
    maxAge = 7 * 86400
  await db('sessions').insert({
    token_hash: digest(value),
    user_id: user.id,
    expires_at: now(Date.now() + maxAge * 1000),
  })
  reply.setCookie(cookie, value, {
    path: '/',
    httpOnly: true,
    secure: cfg.server,
    sameSite: 'strict',
    maxAge,
  })
}
async function throttle(db, req, reply, username) {
  await db('login_limits').where('reset_at', '<=', now()).delete()
  for (const [key, limit] of [
    ['address:' + req.ip, 30],
    ['username:' + username, 8],
  ]) {
    const row = await db('login_limits').where({ key }).first()
    if (row?.attempts >= limit) {
      reply.header(
        'Retry-After',
        Math.max(1, Math.floor((Date.parse(row.reset_at.replace(' ', 'T') + 'Z') - Date.now()) / 1000)),
      )
      check(false, 429, 'Try again later')
    }
    if (row) await db('login_limits').where({ key }).increment('attempts')
    else await db('login_limits').insert({ key, attempts: 1, reset_at: now(Date.now() + 300000) })
  }
}
async function assign(db, userId, grants) {
  const wanted = new Map(grants.map((g) => [g.ledger_id, g.role]))
  check(
    (
      await db('ledgers')
        .whereIn('id', [...wanted.keys()])
        .select('id')
    ).length === wanted.size,
    404,
    'Ledger not found',
  )
  for (const { ledger_id } of await db('user_ledgers').where({ user_id: userId })) {
    if (!wanted.has(ledger_id)) await setRole(db, userId, ledger_id, null)
  }
  for (const [id, role] of wanted) await setRole(db, userId, id, role)
}
export async function createUser(db, { password, ledger_access, ...fields }, admin = false) {
  check(
    (admin || fields.username !== 'admin') &&
      !(await db('users').where({ username: fields.username }).first()),
    409,
    'Username already exists',
  )
  const user = await insert(db, 'users', {
    ...fields,
    password_hash: await encode(password),
    is_active: true,
    is_admin: admin,
  })
  if (ledger_access.length) await assign(db, user.id, ledger_access)
  return publicUser(user)
}
export async function initialize(db, cfg) {
  await transaction(db, true, async (tx) => {
    if (await tx('users').first()) {
      if (!cfg.secret('ADMIN_PASSWORD') && (await tx('users').where({ username: 'admin' }).first()))
        throw Error('The existing admin account needs its original ADMIN_PASSWORD in .env.')
      return
    }
    const password = await initialPassword(cfg, 'ADMIN_PASSWORD')
    if (!s.password.safeParse(password).success)
      throw Error('Set ADMIN_PASSWORD to 8–128 characters before first startup')
    await createUser(
      tx,
      s.newUser(cfg).parse({ username: 'admin', display_name: 'Administrator', password }),
      true,
    )
  })
}

export function authRoutes(route, cfg) {
  route('GET', '/auth/status', { public: true }, async ({ db }) => ({
    initialized: !!(await db('users').first()),
    default_currency: cfg.currency,
    default_language: cfg.language,
    sqlite_backups_available: sqlite(db),
  }))
  route('POST', '/auth/login', { public: true, body: s.login }, async ({ db, body, req, reply }) => {
    await throttle(db, req, reply, body.username)
    const user = await db('users').where({ username: body.username }).first()
    const valid = await verify(user?.password_hash || (await dummy), body.password).catch(() => false)
    // Failed logins must commit their counters.
    if (!valid || !user?.is_active) {
      reply.code(401)
      return { detail: 'Invalid username or password' }
    }
    if (!user.password_hash.startsWith('$argon2id$v=19$m=65536,t=3,p=4$'))
      await update(db, 'users', user.id, { password_hash: await encode(body.password) })
    await startSession(db, req, reply, user, cfg)
    return publicUser(user)
  })
  route('POST', '/auth/logout', { public: true, status: 204 }, async ({ db, req, reply }) => {
    await revoke(db, req)
    reply.clearCookie(cookie, { path: '/' })
  })
  for (const path of ['/users/me', '/settings']) route('GET', path, {}, ({ user }) => publicUser(user))
  route('PUT', '/users/me', { body: s.profile(cfg) }, async ({ db, user, body }) =>
    publicUser(await update(db, 'users', user.id, body)),
  )
  route(
    'PATCH',
    '/users/me/language',
    { body: z.strictObject({ language: s.language }), status: 204 },
    async ({ db, user, body }) => {
      await update(db, 'users', user.id, body)
    },
  )
  route(
    'PUT',
    '/users/me/password',
    { status: 204, body: z.strictObject({ current_password: s.existingPassword, new_password: s.password }) },
    async ({ db, user, body, req, reply }) => {
      check(await verify(user.password_hash, body.current_password), 400, 'Current password is incorrect')
      await update(db, 'users', user.id, { password_hash: await encode(body.new_password) })
      await db('sessions').where({ user_id: user.id }).delete()
      await startSession(db, req, reply, user, cfg)
    },
  )
  route(
    'GET',
    '/users',
    {
      admin: true,
      query: z.object({
        offset: z.coerce.number().int().default(0),
        limit: z.coerce.number().int().default(100),
      }),
    },
    async ({ db, query }) =>
      (
        await db('users')
          .orderBy('username')
          .offset(Math.max(0, query.offset))
          .limit(Math.min(200, Math.max(1, query.limit)))
      ).map(publicUser),
  )
  route('POST', '/users', { admin: true, body: s.newUser(cfg), status: 201 }, ({ db, body }) =>
    createUser(db, body),
  )
  route('GET', '/users/ledger-options', { admin: true }, ({ db }) =>
    db('ledgers').select('id', 'name', 'is_archived').orderBy(['name', 'id']),
  )
  route('GET', '/users/:id/ledger-access', { admin: true }, async ({ db, id }) => {
    check(await db('users').where({ id }).first(), 404, 'User not found')
    return {
      ledger_access: await db('user_ledgers')
        .where({ user_id: id })
        .select('ledger_id', 'role')
        .orderBy('ledger_id'),
    }
  })
  route(
    'PUT',
    '/users/:id/ledger-access',
    { admin: true, status: 204, body: z.strictObject({ ledger_access: s.grants }) },
    async ({ db, id, body }) => {
      check(await db('users').where({ id, is_active: true }).first(), 404, 'Active user not found')
      await assign(db, id, body.ledger_access)
    },
  )
  route(
    'PATCH',
    '/users/:id/active',
    { admin: true, query: z.object({ active: s.flag }) },
    async ({ db, user, id, query: { active } }) => {
      const row = await db('users').where({ id }).first()
      check(row, 404, 'User not found')
      if (!active) {
        check(id !== user.id, 409, 'Cannot disable the current administrator')
        check(row.username !== 'admin', 409, 'Cannot disable the built-in administrator')
        for (const { ledger_id } of await db('user_ledgers').where({ user_id: id, role: 'OWNER' }))
          check(
            await otherOwner(db, ledger_id, id),
            409,
            "Assign another active owner for this user's ledgers first",
          )
        await db('sessions').where({ user_id: id }).delete()
      }
      return publicUser(await update(db, 'users', id, { is_active: active }))
    },
  )
}
