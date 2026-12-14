import { D as Decimal } from '@wallet/domain/numeric.js'
import { z } from 'zod'
import { insert, update } from './db.js'
import { check, minor, money, show, today, Preview } from './common.js'
import { accountAccess, ledgerAccess, writers } from './access.ts'
import { latest } from './catalog.js'
import { reportData, selectLedgers, valuation } from './reports.js'
import * as s from './schemas.js'

const table = 'account_snapshots'
async function fields(db, user, item, existing) {
  const { account_id, snapshot_date: day } = item
  const account = await accountAccess(db, user, account_id, writers, true)
  const data = { ...item, balance: minor(item.balance, item.currency) }
  if (existing?.account_id === account_id && existing.snapshot_date === day) return data
  const ledger = await db('ledgers').where({ id: account.ledger_id }).first()
  check(
    day <= today() && (!account.opened_on || day >= account.opened_on),
    422,
    "Snapshot date is outside the account's lifetime",
  )
  check(
    (!account.archived_at || day < account.archived_at) && (!ledger.archived_at || day < ledger.archived_at),
    409,
    'Snapshot date falls on or after the archive date',
  )
  return data
}
export async function saveSnapshot(db, user, item, confirm = false) {
  const data = await fields(db, user, item)
  const prior = await db(table)
    .where({ account_id: item.account_id, snapshot_date: item.snapshot_date })
    .first()
  if (!prior) return { row: await insert(db, table, { ...data, created_by: user.id }) }
  if (Object.entries(data).every(([k, v]) => prior[k] === v)) return { row: prior, existing: true }
  check(confirm, 409, 'Confirm changes to existing snapshots. Historical reports will recalculate.')
  return { row: await update(db, table, prior.id, data), existing: true }
}
function scope(db, user, history = false) {
  const q = history
    ? db('account_snapshots as s').join('accounts as a', 'a.id', 's.account_id').select('s.*')
    : db('accounts as a').join('ledgers as l', 'l.id', 'a.ledger_id')
  if (!user.is_admin) q.join('user_ledgers as m', 'm.ledger_id', 'a.ledger_id').where('m.user_id', user.id)
  return q
}
async function list({ db, user, query }) {
  const { account_id, ledger_id, start, end, limit, offset, paginate_by_date } = query
  const q = scope(db, user, true)
  if (account_id) {
    await accountAccess(db, user, account_id, null, true)
    q.where('a.id', account_id)
  }
  if (ledger_id) {
    if (user.is_admin) check(await db('ledgers').where({ id: ledger_id }).first(), 404, 'Ledger not found')
    else await ledgerAccess(db, user, ledger_id)
    q.where('a.ledger_id', ledger_id)
  }
  if (start) q.where('s.snapshot_date', '>=', start)
  if (end) q.where('s.snapshot_date', '<=', end)
  if (paginate_by_date) {
    const dates = await q
      .clone()
      .clearSelect()
      .distinct('s.snapshot_date')
      .orderBy('s.snapshot_date', 'desc')
      .offset(offset)
      .limit(limit)
    q.whereIn(
      's.snapshot_date',
      dates.map((d) => d.snapshot_date),
    )
  } else q.offset(offset).limit(limit)
  return (await q.orderBy('s.snapshot_date', 'desc').orderBy('s.id', 'desc')).map(money)
}
async function preview({ db, user, body: { items } }) {
  const day = items[0].snapshot_date
  check(
    items.every((i) => i.snapshot_date === day) &&
      new Set(items.map((i) => i.account_id)).size === items.length,
    422,
    'Preview requires one date and unique accounts',
  )
  const changes = [],
    ids = new Set()
  for (const item of items) {
    const id = item.account_id
    ids.add((await accountAccess(db, user, id, writers, true)).ledger_id)
    await saveSnapshot(db, user, item, true)
    const prior = money(await latest(db, id, day, true))
    const change =
      prior && prior.currency !== item.currency
        ? null
        : show(new Decimal(item.balance).sub(prior?.balance || 0), item.currency)
    changes.push({ id, change })
  }
  const selected = user.is_admin
    ? await db('ledgers as l')
        .leftJoin('user_ledgers as m', function () {
          this.on('m.ledger_id', 'l.id').andOnVal('m.user_id', user.id)
        })
        .whereIn('l.id', [...ids])
        .orderBy(['l.name', 'l.id'])
        .select('l.*', 'm.is_hidden')
    : await selectLedgers(db, user, [...ids])
  const ledgers = []
  for (const ledger of selected) {
    const data = await reportData(db, [ledger], day)
    ledgers.push({ ...valuation(data, day, ledger.base_currency).ledgers[0], currency: ledger.base_currency })
  }
  throw new Preview({ changes, ledgers })
}
export function snapshotRoutes(route) {
  route('GET', '/snapshots/accounts', {}, async ({ db, user }) => {
    const q = scope(db, user).select(
      'a.id',
      'a.name',
      'a.ledger_id',
      'l.name as ledger_name',
      'a.currency',
      'l.base_currency as ledger_base_currency',
      'a.opened_on',
      'a.archived_at',
      'l.archived_at as ledger_archived_at',
    )
    if (!user.is_admin) q.select('m.role')
    return (await q.orderBy(['l.name', 'l.id', 'a.name', 'a.id'])).map(({ role, ...row }) => ({
      ...row,
      can_write: user.is_admin || writers.includes(role),
    }))
  })
  route(
    'GET',
    '/snapshots/draft',
    { query: z.object({ day: s.date }) },
    async ({ db, user, query: { day } }) => {
      check(day <= today(), 422, 'Snapshot date cannot be in the future')
      const q = scope(db, user).select(
        'a.*',
        'l.name as ledger_name',
        'l.base_currency as ledger_base_currency',
      )
      if (!user.is_admin) q.whereIn('m.role', writers).orderBy('m.sort_order')
      for (const column of ['a.opened_on', 'a.archived_at', 'l.archived_at'])
        q.where((b) => b.whereNull(column).orWhere(column, column === 'a.opened_on' ? '<=' : '>', day))
      const rows = await q.orderBy(['l.name', 'a.sort_order', 'a.id'])
      return Promise.all(
        rows.map(async (row) => ({
          ...row,
          previous: money(await latest(db, row.id, day, true)),
          current: money(await db(table).where({ account_id: row.id, snapshot_date: day }).first()),
        })),
      )
    },
  )
  route(
    'GET',
    '/snapshots',
    {
      query: z.object({ ...s.range, account_id: s.queryId.optional(), paginate_by_date: s.flag.optional() }),
    },
    list,
  )
  route('POST', '/snapshots/preview', { body: s.batch }, preview)
  route(
    'POST',
    '/snapshots/batch',
    { body: s.batch },
    async ({ db, user, body: { items, confirm_changes } }) => {
      check(
        new Set(items.map((i) => i.account_id + ':' + i.snapshot_date)).size === items.length,
        422,
        'Duplicate account and date in the batch',
      )
      const rows = []
      for (const item of items) rows.push(money((await saveSnapshot(db, user, item, confirm_changes)).row))
      return rows
    },
  )
  route('POST', '/snapshots', { status: 201, body: s.snapshot }, async ({ db, user, body }) =>
    money(await insert(db, table, { ...(await fields(db, user, body)), created_by: user.id })),
  )
  for (const method of ['GET', 'PUT', 'DELETE'])
    route(
      method,
      '/snapshots/:id',
      { body: method === 'PUT' ? s.snapshot : undefined, status: method === 'DELETE' ? 204 : 200 },
      async ({ db, user, id, body }) => {
        const row = await scope(db, user, true).where('s.id', id).first()
        check(row, 404, 'Snapshot not found')
        if (method === 'GET')
          return {
            ...money(row),
            creator_name: (await db('users').where({ id: row.created_by }).first()).display_name,
          }
        await accountAccess(db, user, row.account_id, writers, true)
        if (method === 'DELETE') {
          await db(table).where({ id }).delete()
          return
        }
        return money(await update(db, table, id, await fields(db, user, body, row)))
      },
    )
}
