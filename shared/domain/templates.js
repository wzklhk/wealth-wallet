import { z } from 'zod'
import { check } from './common.js'

export const templateSheet = 'FinancialAnalysisTemplates'
const id = z.number().int().positive()
const limits = { days: 1841, weeks: 263, months: 60, quarters: 20, years: 5 }
const query = z.strictObject({
  period: z.union([z.literal('custom'), z.literal('recent'), z.literal(6), z.literal(12), z.literal(36)]),
  start: z.iso.date().optional(), day: z.iso.date().optional(),
  recent: z.strictObject({ count: id, unit: z.enum(Object.keys(limits)) }).optional(),
  ledgerIds: z.array(id), accountId: id.optional(), ledgerType: z.string(), accountType: z.string(),
  currency: z.string(), granularity: z.enum(['day','week','month','quarter','year']),
}).refine(q => q.period === 'custom'
  ? q.start && q.day && q.start <= q.day && Date.parse(q.day)-Date.parse(q.start) <= 1840*86400000 && !q.recent
  : !q.day && !q.start && (q.period === 'recent' ? q.recent && q.recent.count <= limits[q.recent.unit] : !q.recent))
const style = z.object({
  symbolMode: z.enum(['all', 'auto', 'none']).optional().catch(undefined),
  symbol: z.enum(['circle', 'emptyCircle', 'rect', 'diamond', 'triangle']).optional().catch(undefined),
  symbolSize: z.number().int().min(2).max(12).optional().catch(undefined),
  color: z.string().regex(/^#[\da-f]{6}$/i).optional().catch(undefined),
  lineWidth: z.number().int().min(1).max(5).optional().catch(undefined),
  lineType: z.enum(['solid', 'dashed', 'dotted']).optional().catch(undefined),
  smooth: z.boolean().optional().catch(undefined),
  showLabel: z.boolean().optional().catch(undefined),
})

export function normalizeStyles(value) {
  const result = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result
  for (const [key, raw] of Object.entries(value)) {
    if (!/^(?:(?:ledger|account):[1-9]\d*(?:,[1-9]\d*)*|(?:indicator|account_type|ledger_type|currency|institution|investable):.*)$/s.test(key)) continue
    const parsed = style.safeParse(raw)
    if (!parsed.success) continue
    const fields = Object.entries(parsed.data).filter(([, v]) => v !== undefined)
    if (fields.length) result[key] = Object.fromEntries(fields)
  }
  return result
}

const chart = z.strictObject({
  id, title: z.string().max(80), type: z.enum(['bar','line','pie','area','share','treemap']),
  metric: z.enum(['balance','ledgers','cash','assets']),
  dimension: z.enum(['account_type','ledger','ledger_type','account','currency','institution','investable']),
  indicators: z.array(z.enum(['assets','liabilities','net_worth','recorded_income','recorded_expense'])),
  showLegend: z.boolean(), seriesStyles: z.unknown().transform(normalizeStyles).optional(),
})
export const collection = z.array(z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/), name: z.string().trim().min(1).max(80),
  description: z.string(), schema_version: z.literal(1), created_at: z.iso.datetime(), updated_at: z.iso.datetime(),
  query, workspace: z.strictObject({layout: id.max(3), charts: z.array(chart)}),
})).max(5000).refine(items => new Set(items.map(t=>t.id)).size === items.length &&
  new Set(items.map(t=>t.name.toLowerCase())).size === items.length && JSON.stringify(items).length <= 1500000)

// Workbook keys can contain punctuation and leading zeroes. Preserve them as JSON strings.
export function mapStyleKeys(styles, ledger, account, exporting) {
  const mapped = Object.create(null)
  for (const [key, value] of Object.entries(styles || {})) {
    const match = /^(ledger|account):(.+)$/s.exec(key)
    if (!match) { mapped[key] = value; continue }
    const [, kind, raw] = match
    let keys
    try { keys = exporting ? raw.split(',').map(Number) : JSON.parse(raw) } catch { continue }
    if (!Array.isArray(keys) || !keys.length) continue
    const ids = keys.map(k => (kind === 'ledger' ? ledger(k) : account(k)))
    if (ids.every(Boolean)) mapped[kind + ':' + (exporting ? JSON.stringify(ids) : ids.sort((a,b)=>a-b).join(','))] = value
  }
  return mapped
}

export function mapTemplate(item, ledger, account, exporting = false) {
  const q = item.query
  const mapped = { ...q, ledgerIds: q.ledgerIds.map(key => ledger(key)) }
  if (q.accountId != null) mapped.accountId = account(q.accountId)
  check(mapped.ledgerIds.every(Boolean) && (q.accountId == null || mapped.accountId), 422, 'Missing template ledger_key or account_key')
  check(Array.isArray(item.workspace?.charts), 422, 'Invalid template charts')
  const charts = item.workspace.charts.map(c => c?.seriesStyles
    ? { ...c, seriesStyles: mapStyleKeys(c.seriesStyles, ledger, account, exporting) } : c)
  return { ...item, query: mapped, workspace: { ...item.workspace, charts } }
}

export function appendTemplate(items, item) {
  const prior = items.find(t => t.id === item.id)
  if (prior && JSON.stringify(collection.parse([prior])) === JSON.stringify(collection.parse([item]))) return true
  const result = collection.safeParse([...items, item])
  check(result.success, 422, 'Invalid or conflicting analysis template')
  items.push(result.data.at(-1))
  return false
}
