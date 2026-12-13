import { z } from 'zod'
import { insert, update } from './db.js'
import { check, today, money } from './common.js'
import { accountAccess, ledgerAccess, memberLedgers, owners, writers, setRole } from './access.ts'
import * as s from './schemas.js'

export const latest = (db, account_id, day = today(), previous = false) =>
  db('account_snapshots')
    .where({ account_id })
    .where('snapshot_date', previous ? '<' : '<=', day)
    .orderBy('snapshot_date', 'desc')
    .first()

export async function addLedger(db, user, data) {
  const row = await insert(db, 'ledgers', { ...data, is_archived: false })
  await setRole(db, user.id, row.id, 'OWNER')
  return row
}
export async function addAccount(db, user, ledger_id, data) {
  const ledger = await ledgerAccess(db, user, ledger_id, writers)
  check(!ledger.is_archived, 409, 'Archived ledger')
  check(!data.opened_on || data.opened_on <= today(), 422, 'Account opening date cannot be in the future')
  return insert(db, 'accounts', {
    ...data,
    ledger_id,
    currency: data.currency || ledger.base_currency,
    is_archived: false,
  })
}
async function card(db, row) {
  const member_count = await db('user_ledgers')
    .join('users', 'users.id', 'user_ledgers.user_id')
    .where({ ledger_id: row.id, is_active: true })
    .count({ total: '*' })
    .first()
  const account_count = await db('accounts').where({ ledger_id: row.id }).count({ total: '*' }).first()
  return { ...row, member_count: Number(member_count.total), account_count: Number(account_count.total) }
}
async function checkArchive(db, row, confirm) {
  if (row.is_archived || confirm) return
  const last = await latest(db, row.id)
  check(
    !last || String(last.balance) === '0',
    409,
    'Explicitly confirm removing accounts with nonzero balances from current totals',
  )
}
async function view(db, account) {
  return { ...account, latest: money(await latest(db, account.id)) }
}

export function catalogRoutes(route) {
  const include_archived = s.flag.optional()
  const ledgerCard = async (db, user, id) => card(db, await ledgerAccess(db, user, id))
  route('GET', '/ledgers', { query: z.object({ include_archived }) }, async ({ db, user, query }) => {
    const q = memberLedgers(db, user).orderBy(['m.sort_order', 'l.name', 'l.id'])
    if (!query.include_archived) q.where('l.is_archived', false)
    return Promise.all((await q).map((row) => card(db, row)))
  })
  route('POST', '/ledgers', { body: s.ledger, status: 201 }, async ({ db, user, body }) =>
    ledgerCard(db, user, (await addLedger(db, user, body)).id),
  )
  route('GET', '/ledgers/:id', {}, ({ db, user, id }) => ledgerCard(db, user, id))
  route('PUT', '/ledgers/:id', { body: s.ledger }, async ({ db, user, id, body }) => {
    await ledgerAccess(db, user, id, owners)
    await update(db, 'ledgers', id, body)
    return ledgerCard(db, user, id)
  })
  route('PUT', '/ledgers/:id/preferences', { body: s.preferences }, async ({ db, user, id, body }) => {
    await ledgerAccess(db, user, id)
    await db('user_ledgers').where({ user_id: user.id, ledger_id: id }).update(body)
    return ledgerCard(db, user, id)
  })
  route('POST', '/ledgers/:id/archive', { body: s.archive }, async ({ db, user, id, body }) => {
    const row = await ledgerAccess(db, user, id, owners)
    if (!row.is_archived) {
      for (const account of await db('accounts').where({ ledger_id: id }))
        await checkArchive(db, account, body.confirm_nonzero)
      await update(db, 'ledgers', id, { is_archived: true, archived_at: today() })
    }
    return ledgerCard(db, user, id)
  })
  route('DELETE', '/ledgers/:id', { status: 204 }, async ({ db, user, id }) => {
    await ledgerAccess(db, user, id, owners)
    await db('account_snapshots')
      .whereIn('account_id', db('accounts').where({ ledger_id: id }).select('id'))
      .delete()
    for (const table of ['financial_records', 'accounts', 'user_ledgers'])
      await db(table).where({ ledger_id: id }).delete()
    await db('ledgers').where({ id }).delete()
  })
  route('GET', '/ledgers/:id/members', {}, async ({ db, user, id }) => {
    await ledgerAccess(db, user, id)
    return db('user_ledgers')
      .join('users', 'users.id', 'user_ledgers.user_id')
      .where({ ledger_id: id })
      .select('username', 'display_name', 'role', 'is_active')
      .orderBy('username')
  })
  for (const method of ['PUT', 'DELETE']) {
    const remove = method === 'DELETE'
    route(
      method,
      '/ledgers/:id/members/:username',
      remove ? { status: 204 } : { body: z.strictObject({ role: s.role }) },
      async ({ db, user, id, params, body }) => {
        await ledgerAccess(db, user, id, owners)
        const username = params.username.toLowerCase()
        const target = await db('users').where({ username }).first()
        if (remove) check(target, 404, 'Member not found')
        else check(target?.is_active, 404, 'Active user not found')
        await setRole(db, target.id, id, remove ? null : body.role)
        if (!remove) return { username, role: body.role }
      },
    )
  }
  const details = async (db, user, id) => view(db, await accountAccess(db, user, id))
  route(
    'GET',
    '/accounts',
    {
      query: z.object({
        ...s.pagination,
        limit: s.pagination.limit.removeDefault().default(500),
        ledger_id: s.queryId.optional(),
        include_archived,
      }),
    },
    async ({ db, user, query }) => {
      const q = db('accounts as a')
        .join('ledgers as l', 'a.ledger_id', 'l.id')
        .join('user_ledgers as m', 'm.ledger_id', 'l.id')
        .where('m.user_id', user.id)
        .select('a.*', 'm.role')
      if (query.ledger_id) {
        await ledgerAccess(db, user, query.ledger_id)
        q.where('l.id', query.ledger_id)
      }
      if (!query.include_archived) q.where({ 'a.is_archived': false, 'l.is_archived': false })
      const rows = await q
        .orderBy(['a.ledger_id', 'a.sort_order', 'a.id'])
        .offset(query.offset)
        .limit(query.limit)
      return Promise.all(rows.map((row) => view(db, row)))
    },
  )
  route('GET', '/accounts/:id', {}, ({ db, user, id }) => details(db, user, id))
  route(
    'POST',
    '/accounts',
    { status: 201, body: s.account.extend({ ledger_id: s.id }) },
    async ({ db, user, body: { ledger_id, ...fields } }) =>
      details(db, user, (await addAccount(db, user, ledger_id, fields)).id),
  )
  route('PUT', '/accounts/:id', { body: s.account }, async ({ db, user, id, body }) => {
    const row = await accountAccess(db, user, id, writers)
    check(!row.is_archived, 409, 'Archived account')
    const first = await db('account_snapshots').where({ account_id: id }).orderBy('snapshot_date').first()
    check(
      !body.opened_on || (body.opened_on <= today() && (!first || body.opened_on <= first.snapshot_date)),
      422,
      'Opening date must precede existing snapshots and cannot be in the future',
    )
    await update(db, 'accounts', id, { ...body, currency: body.currency || row.currency })
    return details(db, user, id)
  })
  route('POST', '/accounts/:id/archive', { body: s.archive }, async ({ db, user, id, body }) => {
    const row = await accountAccess(db, user, id, writers)
    if (!row.is_archived) {
      await checkArchive(db, row, body.confirm_nonzero)
      await update(db, 'accounts', id, { is_archived: true, archived_at: today() })
    }
    return details(db, user, id)
  })
  route('DELETE', '/accounts/:id', { status: 204 }, async ({ db, user, id }) => {
    await accountAccess(db, user, id, writers)
    await db('financial_records').where({ account_id: id }).update({ account_id: null })
    await db('account_snapshots').where({ account_id: id }).delete()
    await db('accounts').where({ id }).delete()
  })
}
