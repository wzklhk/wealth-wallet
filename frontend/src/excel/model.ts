import { D as Decimal } from '../../../shared/domain/numeric.js'
import { ZodError } from 'zod'
import * as s from '../../../shared/domain/schemas.js'
import { check, minor, monthEnd, monthStart, today } from '../../../shared/domain/common.js'
import { translateImportError } from '../api-errors'
import type { AccountFields, FinancialRecord, LedgerFields, Rate, Snapshot } from '../types'

interface FileLedger extends LedgerFields { id: number; ledger_key: string }
interface FileAccount extends AccountFields { id: number; ledger_id: number; account_key: string }
export interface WalletData {
  templates?: import('zod').infer<typeof import('../../../shared/domain/templates.js').collection>
  templateRevision?: number
  ledgers: FileLedger[]
  accounts: FileAccount[]
  snapshots: Snapshot[]
  records: (FinancialRecord & { created_at: string })[]
  rates: Rate[]
}

export function emptyWallet(): WalletData {
  return { ledgers: [], accounts: [], snapshots: [], records: [], rates: [] }
}

export function message(error: unknown) {
  if (error instanceof ZodError) return translateImportError(error.issues.map(issue =>
    issue.path.join('.') + ': ' + issue.message).join('; '))
  return translateImportError(error instanceof Error ? error.message : String(error))
}

export function find<T extends { id: number }>(rows: T[], id: number): T {
  const row = rows.find(item => item.id === id)
  if (!row) throw Error('Not Found')
  return row
}

function nextId(rows: { id: number }[]) {
  return (rows.at(-1)?.id ?? 0) + 1
}

function fileKey(keys: string[], prefix: string, id: number, key?: string) {
  if (key === undefined) {
    while (keys.includes(prefix + id)) id++
    return prefix + id
  }
  check(key && !keys.includes(key), 422, 'Missing or repeated workbook key')
  return key
}

export function ledger(data: WalletData, fields: unknown, id?: number, key?: string) {
  const item = s.ledger.parse(fields)
  if (id) return Object.assign(find(data.ledgers, id), item)
  id = nextId(data.ledgers)
  while (data.templates?.some(t=>t.query.ledgerIds.includes(id!))) id++
  const ledger_key = fileKey(data.ledgers.map(l => l.ledger_key), 'L', id, key)
  const row = { ...item, id, ledger_key }
  data.ledgers.push(row)
  return row
}

export function account(data: WalletData, fields: unknown, ledgerId?: number, id?: number, key?: string) {
  const item = s.account.parse(fields)
  const existing = id ? find(data.accounts, id) : undefined
  const parent = find(data.ledgers, existing?.ledger_id ?? s.id.parse(ledgerId))
  const currency = item.currency || existing?.currency || parent.base_currency
  const opened = item.opened_on
  check(!opened || (opened <= today() && !data.snapshots.some(r => r.account_id === id && r.snapshot_date < opened)),
    422, 'Opening date must precede existing snapshots and cannot be in the future')
  if (existing) return Object.assign(existing, item, { currency })
  id = nextId(data.accounts)
  while (data.templates?.some(t=>t.query.accountId===id)) id++
  const account_key = fileKey(data.accounts.map(a => a.account_key), 'A', id, key)
  const row = { ...item, currency, id, ledger_id: parent.id, account_key }
  data.accounts.push(row)
  return row
}

export function snapshot(data: WalletData, fields: unknown, id?: number, replace = false) {
  const item = s.snapshot.parse(fields)
  const owner = find(data.accounts, item.account_id)
  check(item.snapshot_date <= today() && (!owner.opened_on || owner.opened_on <= item.snapshot_date),
    422, "Snapshot date is outside the account's lifetime")
  const prior = data.snapshots.find(r => r.account_id === item.account_id && r.snapshot_date === item.snapshot_date)
  if (replace && prior) id = prior.id
  check(!prior || prior.id === id, 409, 'Duplicate account and date in the batch')
  const values = { ...item, balance: minor(item.balance, item.currency) }
  if (id) return Object.assign(find(data.snapshots, id), values)
  const row = { ...values, id: nextId(data.snapshots) }
  data.snapshots.push(row)
  return row
}

export function record(data: WalletData, fields: unknown, id?: number) {
  const item = s.record.parse(fields)
  const { ledger_id, account_id, currency, category, record_type, granularity } = item
  find(data.ledgers, ledger_id)
  if (account_id) check(find(data.accounts, account_id).ledger_id === ledger_id, 422,
    'Record account must belong to the ledger')
  check(record_type === 'ADJUSTMENT' || new Decimal(item.amount).gte(0), 422,
    'Enter a nonnegative amount for this record type')
  const monthly = granularity === 'MONTHLY'
  const period_start = monthly ? monthStart(item.record_date) : null
  const period_end = monthly ? monthEnd(item.record_date) : null
  if (monthly) {
    check(!account_id, 422, 'Monthly summaries are entered for the entire ledger')
    check(!data.records.some(r => r.id !== id && r.ledger_id === ledger_id && r.currency === currency &&
      r.record_type === record_type && r.period_start === period_start &&
      (!category || !r.category || category === r.category)), 409,
    'Edit the existing monthly summary or use a distinct category')
  }
  const values = { ...item, amount: minor(item.amount, currency), period_start, period_end,
    record_date: period_end ?? item.record_date }
  // Workbooks have no audit timestamps. A monthly total applies from its period start.
  const created_at = period_start ?? item.record_date
  if (id) {
    const prior = find(data.records, id)
    check(prior.ledger_id === ledger_id, 422, 'A record cannot change ledgers')
    return Object.assign(prior, values, { created_at })
  }
  const row = { ...values, id: nextId(data.records), created_at }
  data.records.push(row)
  return row
}

export function rate(data: WalletData, fields: unknown) {
  const { correct_id, confirm_history_change, ...item } = s.rate.parse(fields)
  const { base_currency, quote_currency, rate_date } = item
  check(base_currency !== quote_currency, 422, 'Choose two different currencies')
  const pair = [base_currency, quote_currency]
  const prior = data.rates.find(r => r.rate_date === rate_date &&
    pair.includes(r.base_currency) && pair.includes(r.quote_currency))
  const values = { ...item, rate: new Decimal(item.rate).toFixed() }
  if (correct_id) {
    if (prior?.id !== correct_id || !confirm_history_change) throw Error('The quote to correct is unavailable')
    return Object.assign(prior, values)
  }
  check(!prior, 409, 'A quote already exists for this currency pair and date')
  const row = { ...values, id: nextId(data.rates), is_current: true, supersedes_id: null }
  data.rates.push(row)
  return row
}

export function remove(data: WalletData, kind: 'ledgers' | 'accounts' | 'snapshots' | 'records', id: number) {
  const rows = data[kind]
  const index = rows.findIndex(row => row.id === id)
  if (index < 0) throw Error('Not Found')
  rows.splice(index, 1)
  if (kind === 'ledgers') {
    data.accounts = data.accounts.filter(a => a.ledger_id !== id)
    data.records = data.records.filter(r => r.ledger_id !== id)
  }
  if (kind === 'accounts' || kind === 'ledgers') {
    const ids = new Set(data.accounts.map(a => a.id))
    data.snapshots = data.snapshots.filter(r => ids.has(r.account_id))
    for (const r of data.records) if (r.account_id && !ids.has(r.account_id)) r.account_id = null
  }
}
