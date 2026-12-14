import { collection } from '../../../shared/domain/templates.js'
import { D as Decimal } from '../../../shared/domain/numeric.js'
import { check, currencies, groupBy, money, show } from '../../../shared/domain/common.js'
import { batch } from '../../../shared/domain/schemas.js'
import { calculateReport, reportRange, valuation } from '../../../shared/domain/report-engine.js'
import { account, find, ledger, rate, record, remove, snapshot, type WalletData } from './model'

interface Query {
  ledger_id?: number | number[]
  account_id?: number
  ledger_type?: string
  account_type?: string
  currency?: string
  start?: string
  end?: string
  day?: string
  granularity?: string
  paginate_by_date?: boolean
  offset?: number
  limit?: number
}

function reportData(data: WalletData, query: Query, end: string) {
  const ids = query.ledger_id === undefined ? undefined : [query.ledger_id].flat()
  const owner = query.account_id ? find(data.accounts, query.account_id).ledger_id : undefined
  const ledgers = data.ledgers.filter(l => (ids ? ids.includes(l.id) : !owner || owner === l.id) &&
    (!query.ledger_type || query.ledger_type === l.type))
  const selected = new Set(ledgers.map(l => l.id))
  const accounts = data.accounts.filter(a => selected.has(a.ledger_id) &&
    (!query.account_type || a.type === query.account_type) && (!query.account_id || a.id === query.account_id))
    .sort((a, b) => a.sort_order - b.sort_order)
  const accountIds = new Set(accounts.map(a => a.id))
  const records = data.records.filter(r => selected.has(r.ledger_id) &&
    (!(query.account_id || query.account_type) || (r.account_id !== null && accountIds.has(r.account_id))))
  const quotes = data.rates.filter(r => r.rate_date <= end).sort((a, b) => a.rate_date.localeCompare(b.rate_date))
  const balances = data.snapshots.filter(r => accountIds.has(r.account_id) && r.snapshot_date <= end)
    .sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date))
  return { ledgers, accounts, records, quotes, snapshots: groupBy(balances, r => r.account_id),
    quotesByDay: groupBy(quotes, r => r.rate_date) }
}

function latest(data: WalletData, accountId: number, before?: string) {
  let result
  for (const r of data.snapshots) {
    if (r.account_id === accountId && (!before || r.snapshot_date < before) &&
        (!result || r.snapshot_date > result.snapshot_date)) result = r
  }
  return money(result)
}

function list(data: WalletData, path: string, query: Query) {
  const { ledger_id, account_id, day, currency, start, end, offset = 0, limit } = query
  const matches = (row: { ledger_id: number }) => !ledger_id || row.ledger_id === ledger_id
  const inRange = (date: string) => (!start || date >= start) && (!end || date <= end)
  const page = <T>(rows: T[]) => rows.slice(offset, limit ? offset + limit : undefined)
  switch (path) {
    case '/currencies/names': {
      const en = new Intl.DisplayNames('en', { type: 'currency' })
      const zh = new Intl.DisplayNames('zh-CN', { type: 'currency' })
      return Object.fromEntries(currencies.map(code => [code, { en: en.of(code), 'zh-CN': zh.of(code) }]))
    }
    case '/dashboard':
    case '/analytics':
    case '/analytics/balance-sheet': {
      const sheet = path === '/analytics/balance-sheet'
      const range = reportRange(query, sheet)
      const context = reportData(data, query, range.end)
      const base = (ledger_id || account_id) && context.ledgers.length === 1 ? context.ledgers[0] : data.ledgers[0]
      return calculateReport(context, { granularity: 'month', ...query }, currency || base?.base_currency || 'CNY', range, sheet)
    }
    case '/ledgers':
      return data.ledgers.map(l => ({ ...l, role: 'OWNER', include_in_total: true,
        account_count: data.accounts.filter(a => a.ledger_id === l.id).length }))
    case '/accounts':
      return page(data.accounts.filter(matches).sort((a, b) => a.ledger_id - b.ledger_id || a.sort_order - b.sort_order))
        .map(a => ({ ...a, role: 'OWNER', latest: latest(data, a.id) }))
    case '/snapshots/accounts':
    case '/snapshots/draft':
      return data.accounts.filter(a => !day || !a.opened_on || a.opened_on <= day)
        .sort((a, b) => a.ledger_id - b.ledger_id || a.sort_order - b.sort_order)
        .map(a => {
          const parent = find(data.ledgers, a.ledger_id)
          const row = { ...a, ledger_name: parent.name, ledger_base_currency: parent.base_currency, can_write: true }
          return day ? { ...row, previous: latest(data, a.id, day),
            current: money(data.snapshots.find(r => r.account_id === a.id && r.snapshot_date === day)) } : row
        })
    case '/snapshots': {
      const ids = new Set(data.accounts.filter(matches).map(a => a.id))
      const rows = data.snapshots.filter(r => ids.has(r.account_id) && (!account_id || r.account_id === account_id) &&
        inRange(r.snapshot_date)).sort((a, b) => b.snapshot_date.localeCompare(a.snapshot_date) || b.id - a.id)
      if (!query.paginate_by_date) return page(rows).map(money)
      const days = new Set(page([...new Set(rows.map(r => r.snapshot_date))]))
      return rows.filter(r => days.has(r.snapshot_date)).map(money)
    }
    case '/financial-records':
      return page(data.records.filter(r => matches(r) && inRange(r.record_date))
        .sort((a, b) => b.record_date.localeCompare(a.record_date) || b.id - a.id)).map(money)
    case '/exchange-rates':
      return page(data.rates.filter(r => (!day || r.rate_date === day) &&
        (!currency || [r.base_currency, r.quote_currency].includes(currency)))
        .sort((a, b) => b.rate_date.localeCompare(a.rate_date) || b.id - a.id))
  }
  if (/^\/snapshots\/\d+$/.test(path)) return money(find(data.snapshots, Number(path.split('/')[2])))
  throw Error('Endpoint not found')
}

function balances(data: WalletData, body: unknown, preview: boolean) {
  const { items, confirm_changes } = batch.parse(body)
  const day = items[0].snapshot_date
  check(!preview || items.every(i => i.snapshot_date === day), 422, 'Preview requires one date and unique accounts')
  check(new Set(items.map(i => i.account_id + ':' + i.snapshot_date)).size === items.length,
    422, 'Duplicate account and date in the batch')
  const rows = items.map(item => snapshot(data, item, undefined, preview || confirm_changes))
  if (!preview) return rows.map(money)
  const ids = new Set<number>()
  const changes = rows.map(r => {
    const id = r.account_id
    ids.add(find(data.accounts, id).ledger_id)
    const prior = latest(data, id, day)
    return { id, change: prior && prior.currency !== r.currency ? null :
      show(new Decimal(money(r).balance).sub(prior?.balance ?? 0), r.currency) }
  })
  const ledgers = [...ids].map(ledger_id => {
    const context = reportData(data, { ledger_id }, day)
    const currency = context.ledgers[0].base_currency
    return { ...valuation(context, day, currency).ledgers[0], currency }
  })
  return { changes, ledgers }
}

function edit(data: WalletData, method: string, path: string, body: Record<string, unknown>) {
  if (method === 'post') {
    if (path === '/snapshots/preview' || path === '/snapshots/batch') return balances(data, body, path.endsWith('preview'))
    if (path === '/exchange-rates') return rate(data, body)
  }
  const match = /^\/(ledgers|accounts|snapshots|financial-records)(?:\/(\d+))?$/.exec(path)
  if (!match) throw Error('Endpoint not found')
  const id = match[2] ? Number(match[2]) : undefined
  const kind = match[1] === 'financial-records' ? 'records' : match[1] as 'ledgers' | 'accounts' | 'snapshots'
  if (method === 'delete' && id) return remove(data, kind, id)
  if (method !== (id ? 'put' : 'post')) throw Error('Method Not Allowed')
  switch (kind) {
    case 'ledgers': return ledger(data, body, id)
    case 'accounts': {
      const { ledger_id, ...fields } = body
      return account(data, fields, Number(ledger_id), id)
    }
    case 'snapshots': return money(snapshot(data, body, id))
    case 'records': return money(record(data, body, id))
  }
}

// Every write, including an entire batch, is staged before the session can publish it.
export function request(data: WalletData, method: string, path: string, query: Query = {}, body = {}) {
  if (path === '/analysis-templates') {
    const revision = data.templateRevision ?? 0
    if (method === 'get') return {data,result:{revision,items:data.templates ?? []}}
    const input = body as {revision:number;items:unknown[]}
    check(method === 'put' && input.revision === revision,409,'Templates changed. Reload before saving.')
    const items = collection.parse(input.items)
    for (const {query:q} of items) {
      for (const id of q.ledgerIds) find(data.ledgers,id)
      if (q.accountId) find(data.accounts,q.accountId)
    }
    return {data:{...data,templates:items,templateRevision:revision+1},result:{revision:revision+1,items}}
  }
  if (method === 'get') return { data, result: list(data, path, query) }
  const next = structuredClone(data)
  const result = edit(next, method, path, body)
  for (const rows of Object.values(next)) check(!Array.isArray(rows) || rows.length <= 5000, 422, 'Maximum 5000 rows per sheet')
  return { data: path === '/snapshots/preview' ? data : next, result }
}
