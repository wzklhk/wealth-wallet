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
const chart = z.strictObject({
  id, title: z.string().max(80), type: z.enum(['bar','line','pie','area','share','treemap']),
  metric: z.enum(['balance','ledgers','cash','assets']),
  dimension: z.enum(['account_type','ledger','ledger_type','account','currency','institution','investable']),
  indicators: z.array(z.enum(['assets','liabilities','net_worth','recorded_income','recorded_expense'])),
  showLegend: z.boolean(),
})
export const collection = z.array(z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/), name: z.string().trim().min(1).max(80),
  description: z.string(), schema_version: z.literal(1), created_at: z.iso.datetime(), updated_at: z.iso.datetime(),
  query, workspace: z.strictObject({layout: id.max(3), charts: z.array(chart)}),
})).max(5000).refine(items => new Set(items.map(t=>t.id)).size === items.length &&
  new Set(items.map(t=>t.name.toLowerCase())).size === items.length && JSON.stringify(items).length <= 1500000)

export function mapTemplate(item, ledger, account) {
  const q = item.query
  const mapped = { ...q, ledgerIds: q.ledgerIds.map(key => ledger(key)) }
  if (q.accountId != null) mapped.accountId = account(q.accountId)
  check(mapped.ledgerIds.every(Boolean) && (q.accountId == null || mapped.accountId), 422, 'Missing template ledger_key or account_key')
  return { ...item, query: mapped }
}

export function appendTemplate(items, item) {
  const prior = items.find(t => t.id === item.id)
  if (prior && JSON.stringify(collection.parse([prior])) === JSON.stringify(collection.parse([item]))) return true
  check(collection.safeParse([...items, item]).success, 422, 'Invalid or conflicting analysis template')
  items.push(item)
  return false
}
