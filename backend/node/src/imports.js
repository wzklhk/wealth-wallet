import { appendTemplate, mapTemplate, templateSheet } from '@wallet/domain/templates.js'
import { importColumn, moduleRows } from './workbook-format.js'
import { D as Decimal } from '@wallet/domain/numeric.js'
import { z } from 'zod'
import { ledgerAccess, memberLedgers, writers } from './access.ts'
import { addAccount, addLedger } from './catalog.js'
import { saveRate, saveRecord } from './entries.js'
import { saveSnapshot } from './snapshots.js'
import { ApiError, Preview, check } from './common.js'
import { constraint } from './db.js'
import { sheets, snapshots, rates, uploaded } from './workbooks.js'
import * as s from './schemas.js'

async function parseUpload(req) {
  check(req.isMultipart(), 422, 'Choose an .xlsx workbook or a .csv file')
  const fields = new Map()
  let buffer, filename
  for await (const part of req.parts()) {
    if (part.type === 'file' && part.fieldname === 'file') {
      buffer = await part.toBuffer()
      filename = part.filename
    } else if (part.type === 'file') part.file.resume()
    else fields.set(part.fieldname, part.value)
  }
  check(buffer, 422, 'Choose an .xlsx workbook or a .csv file')
  let mapping
  try {
    mapping = JSON.parse(fields.get('mapping') ?? '{}')
  } catch {}
  check(
    mapping && typeof mapping === 'object' && !Array.isArray(mapping),
    422,
    'Field mapping must be a JSON object',
  )
  const rows = moduleRows(await uploaded(buffer, filename, mapping),fields.get('scope'))
  check(rows.length, 422, 'No import rows found')
  const options = z
    .object({ preview: s.flag.optional(), ledger_id: s.queryId.optional() })
    .safeParse(Object.fromEntries(fields))
  check(options.success, 422, 'Invalid import options')
  return { rows, ...options.data }
}
function lookup(map, value, key) {
  const found = map.get(String(value))
  check(found, 422, `Provide the referenced ${key} in its definition sheet`)
  return found
}
function keyFor(map, value) {
  const key = String(value ?? '').trim()
  check(key && !map.has(key), 422, 'Missing or repeated workbook key')
  return key
}
export async function importData({ db, user, req }) {
  const { rows, preview = true, ledger_id } = await parseUpload(req)
  const counts = Object.fromEntries(Object.keys(sheets).map((name) => [name, { created: 0, existing: 0 }]))
  const templates = JSON.parse(user.analysis_json || '{"revision":0,"items":[]}')
  if (rows.some(r=>r.sheet===templateSheet)) counts[templateSheet]={created:0,existing:0}
  const errors = [],
    ledgers = new Map(),
    accounts = new Map(),
    matches = new Map(),
    defined = new Set(),
    used = new Set()
  const names = Map.groupBy(
    rows.filter((r) => r.sheet === 'Accounts'),
    (r) => JSON.stringify([String(r.data.ledger_key), String(r.data.name).trim()]),
  )
  let target, targetAccounts
  if (rows.some((r) => r.column && !r.data.account_key)) {
    check(ledger_id, 422, 'Choose a ledger for the snapshot table')
    target = await ledgerAccess(db, user, ledger_id, writers)
    targetAccounts = Map.groupBy(await db('accounts').where({ ledger_id }), (a) => a.name)
  }
  async function apply(tx, { sheet, data, column }) {
    if (sheet === templateSheet) {
      check(Array.isArray(data.query?.ledgerIds),422,'Invalid template query')
      const item = mapTemplate(data, key=>ledgers.get(key)?.id, key=>accounts.get(key)?.id)
      return appendTemplate(templates.items,item)
    }
    if (sheet === 'Ledgers') {
      const { ledger_key, ...fields } = data
      const key = keyFor(ledgers, ledger_key)
      const item = s.ledger.parse(fields)
      const candidates = await memberLedgers(tx, user)
        .where({ 'l.name': item.name, 'l.type': item.type })
        .limit(2)
      check(candidates.length < 2, 409, 'Ambiguous ledger name and type')
      const [existing] = candidates
      if (existing) await ledgerAccess(tx, user, existing.id, writers)
      const row = existing || (await addLedger(tx, user, item))
      ledgers.set(key, { id: row.id, currency: item.base_currency })
      return !!existing
    }
    if (sheet === 'Accounts') {
      const { ledger_key, account_key, balance_type, ...fields } = data
      const key = keyFor(accounts, account_key)
      const ledger = lookup(ledgers, ledger_key, 'ledger_key')
      check([undefined, 'ASSET', 'LIABILITY'].includes(balance_type), 422, 'Invalid legacy balance type')
      if (typeof fields.is_investable === 'string') fields.is_investable = s.flag.parse(fields.is_investable)
      if (fields.sort_order != null) fields.sort_order = Number(fields.sort_order)
      const item = s.account.parse(fields)
      const group = JSON.stringify([ledger.id, item.name])
      if (!matches.has(group))
        matches.set(group, await tx('accounts').where({ ledger_id: ledger.id, name: item.name }))
      const candidates = matches.get(group)
      const unique = names.get(JSON.stringify([String(ledger_key), item.name]))?.length === 1
      const existing =
        candidates.length === 1 && unique ? candidates[0] : candidates.find((a) => 'A' + a.id === key)
      check(
        !candidates.length || (existing && !defined.has(existing.id)),
        409,
        'Ambiguous account name in the selected ledger',
      )
      const row = existing || (await addAccount(tx, user, ledger.id, item))
      defined.add(row.id)
      accounts.set(key, { id: row.id, currency: item.currency, base: ledger.currency, balance_type })
      return !!existing
    }
    if (sheet === snapshots) {
      const { account_key, ...fields } = data
      if (column && !account_key) {
        const candidates = targetAccounts.get(column) || []
        check(candidates.length <= 1, 409, 'Ambiguous account name in the selected ledger')
        const account =
          candidates[0] || (await addAccount(tx, user, target.id, s.account.parse({ name: column })))
        fields.currency ??= target.base_currency
        const item = s.snapshot.parse({ ...fields, account_id: account.id })
        const saved = await saveSnapshot(tx, user, item)
        targetAccounts.set(column, [account])
        if (!used.has(account.id)) counts.Accounts[candidates.length ? 'existing' : 'created']++
        used.add(account.id)
        return saved.existing
      }
      const a = lookup(accounts, account_key, 'account_key')
      fields.currency ??= a.currency || (column ? a.base : undefined)
      const item = s.snapshot.parse({ ...fields, account_id: a.id })
      if (a.balance_type === 'LIABILITY' && new Decimal(item.balance).gt(0))
        item.balance = new Decimal(item.balance).neg().toFixed()
      return (await saveSnapshot(tx, user, item)).existing
    }
    if (sheet === rates) return (await saveRate(tx, user, s.rate.parse(data), true)).existing
    const { ledger_key, account_key, ...fields } = data
    const ledger = lookup(ledgers, ledger_key, 'ledger_key')
    const account_id = account_key == null ? null : lookup(accounts, account_key, 'account_key').id
    const item = s.record.parse({ ...fields, ledger_id: ledger.id, account_id })
    return (await saveRecord(tx, user, item, null, true)).existing
  }
  for (const entry of rows) {
    try {
      const existing = await db.transaction((tx) => apply(tx, entry))
      counts[entry.sheet][existing ? 'existing' : 'created']++
    } catch (error) {
      let message
      if (error instanceof z.ZodError)
        message = error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; ')
      else if (error instanceof ApiError) message = error.message
      else if (constraint(error)) message = 'Database constraint violation'
      else throw error
      errors.push({ sheet: entry.sheet, row: entry.number, column: importColumn(entry.sheet, entry.column, error), message })
      if (errors.length >= 100) break
    }
  }
  const result = { preview, saved: !preview && !errors.length, counts, errors }
  if (!result.saved) throw new Preview(result)
  if (counts[templateSheet]?.created) {
    templates.revision++
    await db('users').where({id:user.id}).update({analysis_json:JSON.stringify(templates)})
  }
  return result
}
