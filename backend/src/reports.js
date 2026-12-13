import Decimal from 'decimal.js'
import { z } from 'zod'
import { accountAccess, memberLedgers } from './access.js'
import { check, major, show, pick, monthEnd, monthStart, shift, today } from './common.js'
import { currentRates } from './entries.js'
import * as s from './schemas.js'

const D = Decimal
const fx = Decimal.clone({ precision: 64, rounding: Decimal.ROUND_HALF_EVEN })
const minimum = (a, b) => (a < b ? a : b)

export function periods(start, end, unit = 'month') {
  const result = []
  while (start <= end) {
    let last = start
    if (unit === 'year') last = start.slice(0, 4) + '-12-31'
    if (unit === 'month') last = monthEnd(start)
    if (unit === 'week') last = shift(start, (7 - new Date(start).getUTCDay()) % 7)
    result.push([start, minimum(last, end)])
    if (last >= end) break
    start = shift(last, 1)
  }
  return result
}

function addQuote(edges, row) {
  const detail = pick(row, ['id', 'rate_date', 'source', 'base_currency', 'quote_currency', 'rate'])
  for (const inverse of [false, true]) {
    const [from, to] = inverse
      ? [row.quote_currency, row.base_currency]
      : [row.base_currency, row.quote_currency]
    if (!edges.has(from)) edges.set(from, new Map())
    edges.get(from).set(to, { ...detail, inverse })
  }
}
function graph(quotes) {
  const edges = new Map()
  for (const row of quotes) addQuote(edges, row)
  return findRate(edges)
}
function findRate(edges) {
  return (from, to) => {
    const queue = [[from, new fx(1), []]],
      visited = new Set([from])
    for (const [code, total, path] of queue) {
      if (code === to) return { factor: new D(total.toFixed()), path }
      const neighbors = [...(edges.get(code) || [])].sort(
        ([a, x], [b, y]) => y.rate_date.localeCompare(x.rate_date) || a.localeCompare(b),
      )
      for (const [next, step] of neighbors) {
        if (visited.has(next)) continue
        visited.add(next)
        queue.push([next, total.mul(step.inverse ? new fx(1).div(step.rate) : step.rate), [...path, step]])
      }
    }
    return null
  }
}
function totals(rows, code) {
  let assets = new D(0),
    debts = new D(0),
    investable = new D(0)
  let assetsOk = true,
    debtsOk = true,
    investableOk = true
  for (const r of rows) {
    const value = new D(r.original)
    if (value.gt(0)) {
      if (r.converted === null) {
        assetsOk = false
        if (r.is_investable) investableOk = false
      } else {
        assets = assets.add(r.converted)
        if (r.is_investable) investable = investable.add(r.converted)
      }
    } else if (value.lt(0)) {
      if (r.converted === null) debtsOk = false
      else debts = debts.sub(r.converted)
    }
  }
  const complete = assetsOk && debtsOk
  const known_assets = show(assets, code),
    known_liabilities = show(debts, code),
    known_net_worth = show(assets.sub(debts), code)
  return {
    complete,
    known_assets,
    known_liabilities,
    known_net_worth,
    assets: assetsOk ? known_assets : null,
    liabilities: debtsOk ? known_liabilities : null,
    net_worth: complete ? known_net_worth : null,
    investable_assets: investableOk ? show(investable, code) : null,
  }
}

function asOf(rows, day) {
  if (!rows) return null
  let left = 0,
    right = rows.length
  while (left < right) {
    const mid = Math.floor((left + right) / 2)
    if (rows[mid].snapshot_date <= day) left = mid + 1
    else right = mid
  }
  return rows[left - 1]
}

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
function rates(data, day, carry) {
  if (!carry && day < today()) return graph(data.quotesByDay.get(day) || [])
  return graph(data.quotes.filter((r) => r.rate_date <= day))
}
// History moves forward, so each quote enters the graph at most once.
function timeline(quotes) {
  let index = 0
  const edges = new Map()
  const lookup = findRate(edges)
  return (day) => {
    while (index < quotes.length && quotes[index].rate_date <= day) addQuote(edges, quotes[index++])
    return lookup
  }
}
export function valuation(data, day, code, lookup = rates(data, day, false), fallback = null) {
  const selected = data.ledgers.filter((l) => !l.archived_at || l.archived_at > day)
  const ids = new Set(selected.map((l) => l.id))
  const cache = new Map()
  const rows = []
  for (const a of data.accounts) {
    if (
      !ids.has(a.ledger_id) ||
      (a.opened_on && a.opened_on > day) ||
      (a.archived_at && a.archived_at <= day)
    )
      continue
    const row = {
      ...pick(a, ['id', 'ledger_id', 'name', 'type', 'institution', 'is_investable']),
      rate: null,
      rate_path: [],
      issue: null,
      status: 'MISSING',
      currency: null,
      snapshot_date: null,
      original: '0',
      converted: show(0, code),
    }
    const snap = asOf(data.snapshots.get(a.id), day)
    if (snap) {
      const { currency, snapshot_date, balance } = snap
      if (!cache.has(currency)) cache.set(currency, lookup(currency, code) || fallback?.(currency, code))
      const conversion = cache.get(currency)
      const original = major(balance, currency)
      Object.assign(row, {
        currency,
        snapshot_date,
        original,
        status: snapshot_date === day ? 'UPDATED' : 'CARRIED_FORWARD',
      })
      if (conversion) {
        row.converted = show(conversion.factor.mul(original), code)
        row.rate = conversion.factor.toFixed()
        row.rate_path = conversion.path
      } else if (!new D(original).isZero()) {
        row.converted = null
        row.issue = 'MISSING_RATE'
      }
    }
    rows.push(row)
  }
  const groups = Map.groupBy(rows, (r) => r.ledger_id)
  return {
    date: day,
    currency: code,
    ...totals(rows, code),
    accounts: rows,
    ledgers: selected.map((l) => {
      const accounts = groups.get(l.id) || []
      return {
        ...pick(l, ['id', 'name', 'type', 'icon', 'color']),
        is_hidden: l.is_hidden ?? false,
        ...totals(accounts, code),
        accounts,
      }
    }),
    issues: rows
      .filter((r) => r.issue)
      .map((r) => ({
        account_id: r.id,
        account: r.name,
        currency: r.currency,
        target_currency: code,
        date: day,
        issue: r.issue,
      })),
  }
}

function financeRows(records, start, end) {
  const candidates = records.filter((r) =>
    r.granularity === 'MONTHLY'
      ? r.period_start >= start &&
        r.period_start <= end &&
        (r.record_date <= end || r.created_at.slice(0, 10) <= end)
      : r.record_date >= start && r.record_date <= end,
  )
  const key = (r, category) =>
    JSON.stringify([r.ledger_id, monthStart(r.record_date), r.record_type, r.currency, category])
  const summaries = new Set(
    candidates.filter((r) => r.granularity === 'MONTHLY').map((r) => key(r, r.category)),
  )
  return candidates.filter(
    (r) => r.granularity === 'MONTHLY' || (!summaries.has(key(r, r.category)) && !summaries.has(key(r, ''))),
  )
}
function summarize(data, rows, end, code) {
  const available = new Map(),
    missing = new Set(),
    missing_rates = [],
    classified = new Map(),
    byDay = new Map()
  for (const r of rows) {
    const date = minimum(end, r.record_date)
    if (!byDay.has(date)) byDay.set(date, rates(data, date, false))
    const conversion = byDay.get(date)(r.currency, code)
    const { record_type, category } = r
    if (!conversion) {
      missing.add(record_type)
      missing_rates.push({ record_id: r.id, record_type, currency: r.currency, target_currency: code, date })
      continue
    }
    const amount = show(conversion.factor.mul(major(r.amount, r.currency)), code)
    available.set(record_type, (available.get(record_type) || new D(0)).add(amount))
    const key = JSON.stringify([record_type, category])
    classified.set(key, (classified.get(key) || new D(0)).add(amount))
  }
  function net(plus, minus) {
    if (missing.has(plus) || missing.has(minus) || (!available.has(plus) && !available.has(minus)))
      return null
    return (available.get(plus) || new D(0)).sub(available.get(minus) || 0)
  }
  const fmt = (v) => (v === null ? null : show(v, code))
  const income = net('INCOME'),
    expense = net('EXPENSE'),
    savings = income && expense ? income.sub(expense) : null
  return {
    recorded_income: fmt(income),
    recorded_expense: fmt(expense),
    recorded_investment_pl: fmt(net('INVESTMENT_GAIN', 'INVESTMENT_LOSS')),
    net_transfer: fmt(net('TRANSFER_IN', 'TRANSFER_OUT')),
    adjustments: fmt(net('ADJUSTMENT')),
    recorded_savings: fmt(savings),
    savings_rate: savings && income.gt(0) ? savings.div(income).toFixed(4) : null,
    missing_rates,
    by_category: [...classified.keys()].sort().map((key) => {
      const [record_type, category] = JSON.parse(key)
      return { record_type, category, amount: fmt(classified.get(key)) }
    }),
  }
}
export const finance = (data, start, end, code) =>
  summarize(data, financeRows(data.records, start, end), end, code)

function allocations(report, shares = false) {
  const ledgers = new Map(report.ledgers.map((l) => [l.id, l]))
  const assets = report.accounts.filter((r) => new D(r.original).gt(0))
  const dimensions = {
    ledger: (r) => ledgers.get(r.ledger_id).name,
    ledger_type: (r) => ledgers.get(r.ledger_id).type,
    account: (r) => r.name,
    account_type: (r) => r.type,
    currency: (r) => r.currency,
    institution: (r) => r.institution,
    investable: (r) => (r.is_investable ? 'INVESTABLE' : 'NON_INVESTABLE'),
  }
  const output = {}
  for (const [dimension, group] of Object.entries(dimensions)) {
    output[dimension] = [...Map.groupBy(assets, group)].map(([name, rows]) => {
      const amount = rows.every((r) => r.converted !== null)
        ? show(
            rows.reduce((v, r) => v.add(r.converted), new D(0)),
            report.currency,
          )
        : null
      const item = { name, amount }
      if (shares)
        item.share =
          report.assets && new D(report.assets).gt(0) ? new D(amount).div(report.assets).toFixed(12) : null
      return item
    })
  }
  return output
}
function historical(report, day) {
  const rows = report.accounts
  return {
    ...pick(report, [
      'net_worth',
      'assets',
      'liabilities',
      'complete',
      'known_net_worth',
      'known_assets',
      'known_liabilities',
    ]),
    account_count: rows.length,
    valued_account_count: rows.filter((r) => r.converted !== null).length,
    estimated: rows.some(
      (r) => r.rate_path.some((step) => step.rate_date > day) && !new D(r.original).isZero(),
    ),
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
  const end = query.day || today()
  let since = monthStart(end)
  for (let i = 0; i < 5 && since > '0001-01-01'; i++) since = monthStart(shift(since, -1))
  since = query.start || since
  if (sheet) check(end <= today(), 422, 'Choose a valuation date up to today')
  else
    check(
      end <= today() &&
        since <= end &&
        since > '0001-01-01' &&
        Date.parse(end) - Date.parse(since) <= 1840 * 86400000,
      422,
      'Choose a valid historical range of up to five years',
    )
  let ids = query.ledger_id
  if (query.account_id) {
    const a = await accountAccess(db, user, query.account_id)
    ids ??= [a.ledger_id]
  }
  const ledgers = await selectLedgers(db, user, ids, query.ledger_type)
  const code = query.currency || (ids && ledgers.length === 1 ? ledgers[0].base_currency : user.base_currency)
  const data = await reportData(db, ledgers, end, query)
  if (sheet) return valuation(data, end, code)
  const fallback = rates(data, end, true)
  const report = valuation(data, end, code, fallback)
  const baseline = shift(query.start || monthStart(end), -1)
  const before = valuation(data, baseline, code, rates(data, baseline, true)).net_worth
  const change = before && report.net_worth ? new D(report.net_worth).sub(before) : null
  const advance = timeline(data.quotes)
  const flows = financeRows(data.records, since, end).sort((a, b) =>
    a.record_date.localeCompare(b.record_date),
  )
  let index = 0
  const history = periods(since, end, query.granularity).map(([, date]) => {
    const point = date === end ? report : valuation(data, date, code, advance(date), fallback)
    const rows = []
    while (index < flows.length && minimum(end, flows[index].record_date) <= date) rows.push(flows[index++])
    const { recorded_income, recorded_expense } = summarize(data, rows, date, code)
    const result = {
      date,
      ...historical(point, date),
      recorded_income,
      recorded_expense,
      ledgers: point.ledgers.map((l) => ({ id: l.id, name: l.name, ...historical(l, date) })),
    }
    if (query.include_allocation_history) result.allocations = allocations(point, true)
    return result
  })
  return {
    ...report,
    ...finance(data, monthStart(end), end, code),
    history,
    history_granularity: query.granularity,
    allocations: allocations(report),
    change_from: baseline,
    net_worth_change: change ? show(change, code) : null,
    growth_rate: change && new D(before).gt(0) ? change.div(before).toFixed(4) : null,
    estimated_expense: null,
    unexplained_difference: null,
  }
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
    granularity: z.enum(['day', 'week', 'month', 'year']).default('month'),
  })
  for (const path of ['/dashboard', '/analytics']) route('GET', path, { query }, dashboard)
}
