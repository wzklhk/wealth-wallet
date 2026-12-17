import { appendTemplate, mapTemplate, templateSheet } from '../../../shared/domain/templates.js'
import { D as Decimal } from '../../../shared/domain/numeric.js'
import { unzipSync } from 'fflate'
import { ApiError, check, money } from '../../../shared/domain/common.js'
import { flag, snapshot as snapshotSchema } from '../../../shared/domain/schemas.js'
import { importColumn, moduleRows, selectModule, readWorkbook, workbook, snapshots, rates, records } from '../../../shared/domain/workbook-format.js'
import { i18n, importSheetLabel } from '../i18n'
import type { Language } from '../types'
import { account, emptyWallet, ledger, message, rate, record, snapshot, type WalletData } from './model'

interface Entry {
  sheet: string
  number: number
  column?: string
  data: Record<string, unknown>
}

const key = (value: unknown) => String(value ?? '').trim()
function lookup<T>(map: Map<string, T>, value: unknown, field: string) {
  const found = map.get(key(value))
  if (!found) throw Error(`Provide the referenced ${field} in its definition sheet`)
  return found
}

function parseRows(rows: Entry[], title: string, prior?:WalletData) {
  const data = prior ? structuredClone(prior) : emptyWallet()
  const ledgers = new Map<string, number>()
  const accounts = new Map<string, { id: number; currency: string; liability: boolean }>()
  const columns = new Map<string, number>()
  for (const { sheet, number, column, data: row } of rows) {
    try {
      const { ledger_key, account_key, balance_type, ...fields } = row
      if (sheet === templateSheet) {
        appendTemplate(data.templates ??= [], mapTemplate(row, (k:string)=>ledgers.get(k), (k:string)=>accounts.get(k)?.id))
      } else if (sheet === 'Ledgers') {
        const matches = prior?.ledgers.filter(l=>l.name===fields.name && l.type===(fields.type ?? '')) ?? []
        check(matches.length < 2 && !ledgers.has(key(ledger_key)),422,'Ambiguous ledger_key')
        check(!matches.length || !Array.from(ledgers.values()).includes(matches[0].id),422,'Ambiguous ledger_key')
        const item = matches[0] ?? ledger(data, fields, undefined, prior ? undefined : key(ledger_key))
        ledgers.set(key(ledger_key), item.id)
      } else if (sheet === 'Accounts') {
        const parent = lookup(ledgers, ledger_key, 'ledger_key')
        check(balance_type === undefined || balance_type === 'ASSET' || balance_type === 'LIABILITY',
          422, 'Invalid legacy balance type')
        if (typeof fields.is_investable === 'string') fields.is_investable = flag.parse(fields.is_investable)
        if (fields.sort_order != null) fields.sort_order = Number(fields.sort_order)
        const matches = prior?.accounts.filter(a=>a.ledger_id===parent && a.name===fields.name) ?? []
        check(matches.length < 2 && !accounts.has(key(account_key)),422,'Ambiguous account_key')
        check(!matches.length || !Array.from(accounts.values()).some(a=>a.id===matches[0].id),422,'Ambiguous account_key')
        const item = matches[0] ?? account(data, fields, parent, undefined, prior ? undefined : key(account_key))
        accounts.set(key(account_key), { id: item.id, currency: item.currency, liability: balance_type === 'LIABILITY' })
      } else if (sheet === snapshots) {
        if (column && account_key === undefined) {
          // A standalone date-by-account table has no foreign keys. Never guess between ledgers.
          check(data.ledgers.length <= 1, 422, 'Choose a ledger for the snapshot table')
          const parent = data.ledgers[0] ?? ledger(data, { name: title.slice(0, 120) })
          if (!columns.has(column)) columns.set(column, account(data, { name: column }, parent.id).id)
          snapshot(data, { ...fields, account_id: columns.get(column), currency: fields.currency ?? parent.base_currency })
        } else {
          const owner = lookup(accounts, account_key, 'account_key')
          if (owner.liability) fields.balance = new Decimal(snapshotSchema.shape.balance.parse(fields.balance)).abs().neg().toFixed()
          snapshot(data, { ...fields, account_id: owner.id, currency: fields.currency ?? owner.currency })
        }
      } else if (sheet === rates) rate(data, fields)
      else if (sheet === records) record(data, { ...fields,
        ledger_id: lookup(ledgers, ledger_key, 'ledger_key'),
        account_id: account_key == null ? null : lookup(accounts, account_key, 'account_key').id })
    } catch (error) {
      const location = importColumn(sheet, column, error)
      throw Error(i18n.global.t(location ? 'settings.importCell' : 'settings.importRow',
        { sheet: importSheetLabel(sheet), row: number, column: location, message: message(error) }))
    }
  }
  return data
}

function validateSize(bytes: Uint8Array) {
  check(bytes.length <= 5_000_000, 413, 'Upload exceeds 5 MB')
  let total = 0
  // Inspect the ZIP directory without extracting data before ExcelJS loads it.
  unzipSync(bytes, { filter(entry) {
    total += entry.originalSize
    check(total <= 25_000_000, 413, 'Uncompressed workbook exceeds 25 MB')
    return false
  } })
}

export async function openWorkbook(file: File, prior?:WalletData, scope='all') {
  if (!/\.xlsx$/i.test(file.name)) throw Error(i18n.global.t('excel.invalid'))
  if (!file.size) throw Error(i18n.global.t('excel.emptyFile'))
  let rows: Entry[]
  try {
    check(file.size <= 5_000_000, 413, 'Upload exceeds 5 MB')
    const bytes = new Uint8Array(await file.arrayBuffer())
    validateSize(bytes)
    rows = moduleRows(await readWorkbook(bytes),scope)
  } catch (error) {
    throw Error(error instanceof ApiError ? message(error) : i18n.global.t('excel.invalid'))
  }
  return parseRows(rows, file.name.slice(0, -5) || 'Wallet',prior)
}

export async function saveWorkbook(data: WalletData, language: Language, scope='all') {
  const ledgers = new Map(data.ledgers.map(l => [l.id, l.ledger_key]))
  const accounts = new Map(data.accounts.map(a => [a.id, a.account_key]))
  const buffer = await workbook(selectModule({
    [templateSheet]: (['templates','all'].includes(scope) ? data.templates ?? [] : []).map(t=>mapTemplate(t,(id:number)=>ledgers.get(id),(id:number)=>accounts.get(id),true)),
    Ledgers: data.ledgers,
    Accounts: data.accounts.map(a => ({ ...a, ledger_key: ledgers.get(a.ledger_id) })),
    [snapshots]: data.snapshots.map(r => ({ ...money(r), account_key: accounts.get(r.account_id) }))
      .sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date)),
    [rates]: data.rates,
    [records]: data.records.map(r => ({ ...money(r), ledger_key: ledgers.get(r.ledger_id),
      account_key: r.account_id ? accounts.get(r.account_id) : null })),
  },scope), language)
  const bytes = new Uint8Array(buffer)
  validateSize(bytes)
  return bytes
}

export async function writeFile(target: FileSystemFileHandle, bytes: Uint8Array<ArrayBuffer>) {
  if (!/\.xlsx$/i.test(target.name)) throw Error(i18n.global.t('excel.invalid'))
  const writer = await target.createWritable()
  try {
    await writer.write(bytes)
    await writer.close()
  } catch (error) {
    await writer.abort().catch(() => {})
    throw error
  }
}
