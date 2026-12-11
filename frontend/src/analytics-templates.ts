import { normalizeChartWorkspace, type ChartWorkspace } from './analytics-charts'

export const analyticsPeriods = [6, 12, 36] as const
export const templateNameLimit = 80

export interface AnalyticsQuery {
  day: string
  period: typeof analyticsPeriods[number] | 'custom'
  start: string
  ledgerIds: number[]
  ledgerType: string
  accountId: number | undefined
  accountType: string
  currency: string
}

export interface AnalyticsTemplate {
  name: string
  query: AnalyticsQuery
  workspace: ChartWorkspace
}

export function copyAnalyticsSetup(query: AnalyticsQuery, workspace: ChartWorkspace) {
  return {
    query: { ...query, ledgerIds: [...query.ledgerIds] },
    workspace: { ...workspace, charts: workspace.charts.map(chart => ({ ...chart, indicators: [...chart.indicators] })) },
  }
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

function isRecordId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function readQuery(value: unknown): AnalyticsQuery | undefined {
  if (!value || typeof value !== 'object') return
  const { day, period, start: selectedStart, ledgerIds, ledgerType, accountId, accountType, currency } = value as Partial<AnalyticsQuery>
  if (!isCalendarDate(day) || period === undefined || (period !== 'custom' && !analyticsPeriods.includes(period)) ||
      !Array.isArray(ledgerIds) || !ledgerIds.every(isRecordId) || (accountId != null && !isRecordId(accountId)) ||
      typeof ledgerType !== 'string' || typeof accountType !== 'string' || typeof currency !== 'string') return
  let start = ''
  if (period === 'custom') {
    if (!isCalendarDate(selectedStart) || selectedStart > day) return
    start = selectedStart
  }
  return {
    day, period, start, ledgerIds, ledgerType,
    accountId: accountId ?? undefined, accountType, currency,
  }
}

export function readAnalyticsTemplates(raw: string | null): AnalyticsTemplate[] {
  try {
    const entries: unknown = raw ? JSON.parse(raw) : null
    if (!Array.isArray(entries)) return []
    const templates: AnalyticsTemplate[] = []
    for (const entry of entries) {
      if (typeof entry?.name !== 'string' || !Array.isArray(entry.workspace?.charts)) continue
      const name: string = entry.name.trim()
      const query = readQuery(entry.query)
      if (!name || name.length > templateNameLimit || !query || hasTemplateName(templates, name)) continue
      templates.push({ name, query, workspace: normalizeChartWorkspace(entry.workspace) })
    }
    return templates
  } catch { return [] }
}

export function hasTemplateName(templates: AnalyticsTemplate[], name: string) {
  return templates.some(template => template.name.toLowerCase() === name.toLowerCase())
}

export function replaceAnalyticsTemplate(templates: AnalyticsTemplate[], replacement: AnalyticsTemplate) {
  const index = templates.findIndex(template => template.name === replacement.name)
  if (index < 0) return undefined
  const updated = [...templates]
  updated[index] = replacement
  return updated
}
