import Excel from 'exceljs'
import { parse } from 'csv-parse/sync'
import { fromBufferPromise } from 'yauzl'
import { check, iso, ApiError } from './common.js'
import * as s from './schemas.js'
import labels from './headers.json' with { type: 'json' }

export const snapshots = 'Account Snapshots',
  rates = 'Exchange Rates',
  records = 'Financial Records'
export const sheets = {
  Ledgers: ['ledger_key', ...Object.keys(s.ledger.shape)],
  Accounts: ['account_key', 'ledger_key', ...Object.keys(s.account.shape)],
  [snapshots]: ['account_key', 'snapshot_date', 'balance', 'currency', 'notes'],
  [rates]: Object.keys(s.quote.shape),
  [records]: [
    'ledger_key',
    'account_key',
    'record_date',
    'record_type',
    'category',
    'amount',
    'currency',
    'granularity',
    'description',
  ],
}
const required = {
  Ledgers: ['ledger_key', 'name'],
  Accounts: ['account_key', 'ledger_key', 'name'],
  [snapshots]: ['account_key', 'snapshot_date', 'balance'],
  [rates]: sheets[rates],
  [records]: ['ledger_key', 'record_date', 'record_type', 'amount', 'currency'],
}
export const reports = {
  'Monthly Summary': [
    'date',
    'currency',
    'recorded_income',
    'recorded_expense',
    'recorded_investment_pl',
    'recorded_savings',
    'savings_rate',
  ],
  'Balance Sheet': [
    'ledger_id',
    'name',
    'currency',
    'original',
    'rate',
    'converted',
    'snapshot_date',
    'status',
    'issue',
  ],
  'Net Worth History': ['date', 'currency', 'assets', 'liabilities', 'net_worth', 'complete'],
}
const text = (value) => String(value ?? '').trim()
function columns(accounts) {
  const groups = Map.groupBy(accounts, (a) => text(a.name))
  const used = new Set(groups.keys()),
    result = new Map()
  for (const a of accounts) {
    const name = text(a.name),
      key = text(a.account_key)
    let label = name
    if (groups.get(name).length > 1) while (used.has(label)) label += ` [${key}]`
    used.add(label)
    result.set(label, key)
  }
  return result
}
function snapshotTable(data, en) {
  const accounts = data.Accounts || [],
    keys = columns(accounts)
  const table = new Map(),
    currency = new Map(accounts.map((a) => [a.account_key, a.currency]))
  for (const r of data[snapshots] || []) {
    if (!table.has(r.snapshot_date)) table.set(r.snapshot_date, new Map())
    const suffix = r.currency === currency.get(r.account_key) ? '' : ' ' + r.currency
    table.get(r.snapshot_date).set(r.account_key, r.balance + suffix + (r.notes ? '\n' + r.notes : ''))
  }
  return [
    [en ? 'Date' : '时间', ...keys.keys()],
    ...[...table].map(([date, values]) => [
      new Date(date),
      ...[...keys.values()].map((key) => values.get(key) ?? null),
    ]),
  ]
}
export async function workbook(data, language, includeReports = false) {
  const book = new Excel.Workbook()
  const en = language === 'en'
  for (const [name, keys] of Object.entries(includeReports ? { ...sheets, ...reports } : sheets)) {
    const sheet = book.addWorksheet(name, {
      views: [{ state: 'frozen', xSplit: name === snapshots ? 1 : 0, ySplit: 1 }],
    })
    if (name === snapshots) sheet.addRows(snapshotTable(data, en))
    else {
      sheet.addRow(keys.map((k) => labels[k][en ? 1 : 0]))
      for (const row of data[name] || [])
        sheet.addRow(
          keys.map((k) =>
            row[k] && ['date', 'opened_on', 'record_date', 'rate_date', 'snapshot_date'].includes(k)
              ? new Date(row[k])
              : row[k],
          ),
        )
    }
    sheet.getRow(1).eachCell((cell, index) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4D3DD2' } }
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      sheet.getColumn(index).width = Math.min(
        255,
        Math.max(16, cell.text.replace(/[^\x00-\xff]/g, 'xx').length + 3),
      )
    })
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: sheet.rowCount, column: sheet.columnCount } }
  }
  return book.xlsx.writeBuffer()
}

function matrix(header, rows, definitions) {
  const names = header.slice(1)
  while (names.length && !names.at(-1)) names.pop()
  check(!names.includes(''), 422, snapshots + ': every balance column needs an account name')
  check(new Set(names).size === names.length, 422, snapshots + ': duplicate account columns')
  const keys = definitions.length ? columns(definitions.filter((a) => a.name && a.account_key)) : null
  if (keys)
    for (const name of names)
      check(keys.has(name), 422, `${snapshots}: account column ${name} is missing from Accounts`)
  const days = new Set(),
    result = []
  for (const [i, row] of rows.entries()) {
    const number = i + 2
    check(
      !row.slice(names.length + 1).some((v) => text(v)),
      422,
      `${snapshots}: row ${number} has a balance without an account column`,
    )
    if (!row.slice(1).some((v) => text(v))) continue
    const day = text(row[0]).replace(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/, (_, y, m, d) =>
      [y, m.padStart(2, '0'), d.padStart(2, '0')].join('-'),
    )
    check(s.date.safeParse(day).success, 422, `${snapshots}: invalid date on row ${number}`)
    check(!days.has(day), 422, `${snapshots}: duplicate date on row ${number}`)
    days.add(day)
    for (let col = 1; col < row.length; col++) {
      if (!text(row[col])) continue
      const name = names[col - 1]
      const [line, ...notes] = String(row[col]).split('\n')
      const [balance, ...code] = line.trim().split(/\s+/)
      const data = { balance, snapshot_date: day, notes: notes.join('\n') }
      if (code.length) data.currency = code.join(' ')
      if (keys) data.account_key = keys.get(name)
      result.push({ sheet: snapshots, number, column: name, data })
      check(result.length <= 5000, 422, snapshots + ': maximum 5000 balances')
    }
  }
  return result
}

function readRows(name, rows, mapping, result, csv = false) {
  if (!rows.length) return []
  const header = Array.from(rows.shift(), text)
  const aliases = mapping[name] || {}
  const keys = name === 'Accounts' ? [...sheets[name], 'balance_type'] : sheets[name]
  check(
    Object.keys(aliases).every((k) => keys.includes(k)),
    422,
    name + ': field mapping contains unknown canonical fields',
  )
  const matches = (k) =>
    Object.hasOwn(aliases, k)
      ? [aliases[k]]
      : [k, ...labels[k]].filter((v) => !Object.values(aliases).includes(v))
  check(rows.length <= 5000, 422, name + ': maximum 5000 rows')
  const mapped = required[name].every((k) => matches(k).some((v) => header.includes(v)))
  if (
    (csv || name === snapshots) &&
    ['日期', '时间', 'date'].includes(header[0]?.toLowerCase()) &&
    !((csv || mapping[name]) && mapped)
  ) {
    return matrix(
      header,
      rows,
      result.filter((r) => r.sheet === 'Accounts').map((r) => r.data),
    )
  }
  check(header.length <= 128 && rows.every((r) => r.length <= 128), 422, name + ': too many columns')
  const fields = new Map()
  for (const k of keys) {
    const positions = header.flatMap((v, i) => (matches(k).includes(v) ? [i] : []))
    check(positions.length < 2, 422, `${name}: duplicate column ${header[positions[0]]}`)
    if (positions.length) {
      check(!fields.has(positions[0]), 422, name + ': one header cannot map to two fields')
      fields.set(positions[0], k)
    }
  }
  const missing = required[name].filter((k) => ![...fields.values()].includes(k))
  check(!missing.length, 422, name + ': missing columns ' + missing.sort().join(', '))
  const entries = []
  for (const [i, row] of rows.entries()) {
    if (!row.some((v) => v != null && v !== '')) continue
    const data = {}
    for (const [index, key] of fields) if (row[index] != null && row[index] !== '') data[key] = row[index]
    entries.push({ sheet: name, number: i + 2, data })
  }
  return entries
}
async function validateZip(buffer) {
  const zip = await fromBufferPromise(buffer)
  try {
    let size = 0
    for await (const entry of zip.eachEntry()) {
      check(size + entry.uncompressedSize <= 25000000, 413, 'Uncompressed workbook exceeds 25 MB')
      for await (const part of await zip.openReadStreamPromise(entry)) {
        size += part.length
        check(size <= 25000000, 413, 'Uncompressed workbook exceeds 25 MB')
      }
    }
  } finally {
    zip.close()
  }
}
export async function uploaded(buffer, filename, mapping) {
  for (const [name, aliases] of Object.entries(mapping))
    check(
      Object.hasOwn(sheets, name) &&
        aliases &&
        typeof aliases === 'object' &&
        !Array.isArray(aliases) &&
        Object.values(aliases).every((v) => typeof v === 'string'),
      422,
      'Field mapping must use a sheet name and canonical-to-uploaded header pairs',
    )
  try {
    if (filename.toLowerCase().endsWith('.csv')) {
      let content
      try {
        content = new TextDecoder('utf8', { fatal: true }).decode(buffer)
      } catch {
        content = new TextDecoder('gb18030', { fatal: true }).decode(buffer)
      }
      return readRows(rates, parse(content, { relax_column_count: true }), mapping, [], true)
    }
    check(filename.toLowerCase().endsWith('.xlsx'), 422, 'Choose an .xlsx workbook or a .csv file')
    await validateZip(buffer)
    const book = new Excel.Workbook()
    await book.xlsx.load(buffer)
    check(
      Object.keys(sheets).some((name) => book.getWorksheet(name)),
      422,
      'Workbook has no recognized import sheets',
    )
    const result = []
    for (const name of Object.keys(sheets)) {
      const sheet = book.getWorksheet(name)
      if (!sheet) continue
      check(sheet.rowCount <= 5001, 422, name + ': maximum 5000 rows')
      const rows = []
      sheet.eachRow({ includeEmpty: true }, (row) => {
        const values = []
        row.eachCell((cell, col) => {
          check(
            !cell.formula && cell.type !== Excel.ValueType.Formula && cell.type !== Excel.ValueType.Error,
            422,
            name + ': use values instead of formulas or error cells',
          )
          const v = cell.value
          values[col - 1] = v instanceof Date ? iso(v) : typeof v === 'object' ? cell.text : v
        })
        rows.push(values)
      })
      result.push(...readRows(name, rows, mapping, result))
    }
    return result
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(422, 'Cannot read the workbook or CSV')
  }
}
