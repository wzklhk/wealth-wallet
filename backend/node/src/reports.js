import { z } from 'zod'
import { accountAccess, memberLedgers } from './access.ts'
import { check } from './common.js'
import { currentRates } from './entries.js'
import * as s from './schemas.js'
import { calculateReport, reportRange } from './report-engine.js'

export { periods, valuation, finance } from './report-engine.js'

// Load a consistent, permission-scoped data set once for every point on a chart.
export async function reportData(db, ledgers, end, filters = {}) {
  const ids = ledgers.map((l) => l.id)
  const query = db('accounts').whereIn('ledger_id', ids)
  if (filters.account_type) query.where({ type: filters.account_type })
  if (filters.account_id) query.where({ id: filters.account_id })
  const accounts = await query.clone().orderBy(['sort_order', 'id'])
  const snapshots = await db('account_snapshots')
    .whereIn('account_id', query.clone().select('id'))
    .where('snapshot_date', '<=', end)
    .orderBy('snapshot_date')
    .select('account_id', 'snapshot_date', 'currency', 'balance')
  const records = db('financial_records').whereIn('ledger_id', ids).whereNull('voided_at').orderBy('id')
  if (filters.account_id || filters.account_type) records.whereIn('account_id', query.clone().select('id'))
  const quotes = await currentRates(db).where('rate_date', '<=', end).orderBy(['rate_date', 'id'])
  return {
    ledgers,
    accounts,
    snapshots: Map.groupBy(snapshots, (r) => r.account_id),
    records: await records,
    quotes,
    quotesByDay: Map.groupBy(quotes, (r) => r.rate_date),
  }
}

export async function selectLedgers(db, user, ids, type) {
  const q = memberLedgers(db, user).orderBy(['m.sort_order', 'l.name', 'l.id'])
  if (ids) q.whereIn('l.id', ids)
  else q.where('m.include_in_total', true)
  const rows = await q
  check(!ids || rows.length === ids.length, 404, 'Ledger not found')
  return rows.filter((l) => !type || l.type === type)
}
async function dashboard({ db, user, query }, sheet = false) {
  const range = reportRange(query, sheet)
  let ids = query.ledger_id
  if (query.account_id) {
    const a = await accountAccess(db, user, query.account_id)
    ids ??= [a.ledger_id]
  }
  const ledgers = await selectLedgers(db, user, ids, query.ledger_type)
  const code = query.currency || (ids && ledgers.length === 1 ? ledgers[0].base_currency : user.base_currency)
  const data = await reportData(db, ledgers, range.end, query)
  return calculateReport(data, query, code, range, sheet)
}

export function reportRoutes(route) {
  const common = z.object({ ledger_id: s.ids, day: s.date.optional(), currency: s.currency.optional() })
  route('GET', '/analytics/balance-sheet', { query: common }, (ctx) => dashboard(ctx, true))
  const query = common.extend({
    start: s.date.optional(),
    account_id: s.queryId.optional(),
    account_type: z.string().optional(),
    ledger_type: z.string().optional(),
    include_allocation_history: s.flag.optional(),
    granularity: z.enum(['day', 'week', 'month', 'quarter', 'year']).default('month'),
  })
  for (const path of ['/dashboard', '/analytics']) route('GET', path, { query }, dashboard)
}
