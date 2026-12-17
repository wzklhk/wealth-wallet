import { mapStyleKeys, templateSheet } from './templates.js'
import Excel from 'exceljs'
import { check, groupBy, iso } from './common.js'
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
  const groups = groupBy(accounts, (a) => text(a.name))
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
  const positions = new Map([...keys.values()].map((key, index) => [key, index + 1]))
  const table = new Map(),
    currency = new Map(accounts.map((a) => [a.account_key, a.currency]))
  for (const r of data[snapshots] || []) {
    if (!table.has(r.snapshot_date)) table.set(r.snapshot_date, [new Date(r.snapshot_date)])
    const suffix = r.currency === currency.get(r.account_key) ? '' : ' ' + r.currency
    table.get(r.snapshot_date)[positions.get(r.account_key)] = r.balance + suffix + (r.notes ? '\n' + r.notes : '')
  }
  return [[en ? 'Date' : '时间', ...keys.keys()], ...table.values()]
}
// Currency and sign checks run after schema validation, outside Zod's field paths.
export function importColumn(sheet, column, error) {
  if (column || !/^(Amount exceeds |Enter a nonnegative amount)/.test(error?.message)) return column
  return sheet === snapshots ? 'balance' : sheet === records ? 'amount' : undefined
}

export function moduleRows(rows,scope) {
  if (!scope || scope==='all') return rows
  const selected=selectModule({},scope)
  return rows.filter(entry=>Object.hasOwn(selected,entry.sheet))
}

export function selectModule(data,scope) {
  if (!scope || scope === 'all') return data
  check(['catalog','rates','records','snapshots','templates'].includes(scope),422,'Unknown module')
  const result = {scope}
  if (scope !== 'rates') Object.assign(result,{Ledgers:data.Ledgers,Accounts:data.Accounts})
  const name = {rates,records,snapshots,templates:templateSheet}[scope]
  if (name) result[name] = data[name]
  if (scope==='templates' && data[templateSheet]) {
    const queries=data[templateSheet].map(t=>t.query)
    const accounts=new Set(queries.map(q=>q.accountId))
    const parents = new Set()
    for (const item of data[templateSheet]) for (const chart of item.workspace.charts)
      mapStyleKeys(chart.seriesStyles, key => parents.add(key), key => accounts.add(key), false)
    result.Accounts=data.Accounts.filter(a=>accounts.has(a.account_key))
    const ledgers=new Set([...parents,...queries.flatMap(q=>q.ledgerIds),...result.Accounts.map(a=>a.ledger_key)])
    result.Ledgers=data.Ledgers.filter(l=>ledgers.has(l.ledger_key))
  }
  return result
}

export async function workbook(data, language, includeReports = false) {
  const book = new Excel.Workbook()
  book.subject = 'Wealth Wallet v2'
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
  const metadata = book.addWorksheet('Metadata')
  metadata.addRows([['version','exported_at','scope'],[2,new Date().toISOString(),data.scope || 'all']])
  const configs = book.addWorksheet(templateSheet)
  configs.addRow(['id','part','parts','config_json'])
  for (const item of data[templateSheet] || []) {
    // ExcelJS can split a surrogate pair at its 16 KiB XML chunk boundary.
    const json = JSON.stringify(item).replace(/[\uD800-\uDFFF]/g, unit =>
      '\\u' + unit.charCodeAt(0).toString(16))
    const parts = json.match(/[\s\S]{1,15000}/g)
    parts.forEach((part,i) => configs.addRow([item.id,i+1,parts.length,part]))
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
      const data = { balance: typeof row[col] === 'number' ? row[col] : balance, snapshot_date: day, notes: notes.join('\n') }
      if (code.length) data.currency = code.join(' ')
      if (keys) data.account_key = keys.get(name)
      result.push({ sheet: snapshots, number, column: name, data })
      check(result.length <= 5000, 422, snapshots + ': maximum 5000 balances')
    }
  }
  return result
}

export function readRows(name, rows, mapping, result, csv = false) {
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
    /** @type {Record<string, unknown>} */
    const data = {}
    for (const [index, key] of fields) {
      const value = row[index]
      if (value != null && value !== '') data[key] = value
    }
    entries.push({ sheet: name, number: i + 2, data })
  }
  return entries
}

export async function readWorkbook(buffer, mapping = {}) {
  const book = new Excel.Workbook()
  await book.xlsx.load(buffer)
  check(!book.subject?.startsWith('Wealth Wallet v') || ['Wealth Wallet v1','Wealth Wallet v2'].includes(book.subject), 422, 'Unsupported wallet version')
  check(
    Object.keys(sheets).some((name) => book.getWorksheet(name)),
    422,
    'Workbook has no recognized import sheets',
  )
  const result = []
  const metadata = book.getWorksheet('Metadata')
  if (metadata) check(metadata.getCell('A2').value === 2,422,'Unsupported wallet version')
  for (const name of [...Object.keys(sheets),templateSheet]) {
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
          name + ': row ' + row.number + ' column ' + cell.address + ': use values instead of formulas or error cells',
        )
        const v = cell.value
        values[col - 1] = v instanceof Date ? iso(v) : typeof v === 'object' ? cell.text : v
      })
      rows.push(values)
    })
    if (name !== templateSheet) result.push(...readRows(name, rows, mapping, result))
    else {
      check(rows[0]?.slice(0,4).join() === 'id,part,parts,config_json',422,'Invalid template header')
      let json = '', key, size, index = 0
      for (let i=1;i<rows.length;i++) {
        const [id,part,total,chunk] = rows[i]
        if (!index) { key=id; size=total }
        const error = name + ' row ' + (i+1) + ': invalid config_json'
        check(id===key && size===total && part===++index && typeof chunk==='string',422,error)
        json += chunk
        if (part === total) {
          let data
          try { data=JSON.parse(json) } catch { check(false,422,error) }
          check(data?.id === key,422,error)
          result.push({sheet:name,number:i+1,data})
          index=0
          json=''
        }
      }
      check(!index,422,'Incomplete template config_json')
    }
  }
  return result
}
