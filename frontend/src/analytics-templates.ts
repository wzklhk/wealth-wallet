import { normalizeChartWorkspace, type ChartWorkspace } from './analytics-charts'
import { resolveTimeRange, analyticsPeriods, dateRangeError, historyGranularities, isCalendarDate, isRecentRange, recentDates, type AnalyticsQuery } from './analytics-query'

export const templateNameLimit = 80

export interface AnalyticsTemplate {
  id?: string
  description?: string
  schema_version?: number
  created_at?: string
  updated_at?: string
  name: string
  query: AnalyticsQuery
  workspace: ChartWorkspace
}

export function copyAnalyticsSetup(query: AnalyticsQuery, workspace: ChartWorkspace) {
  return {
    query: { ...query, ledgerIds: [...query.ledgerIds], recent: query.recent && { ...query.recent } },
    workspace: { ...workspace, charts: workspace.charts.map(chart => ({ ...chart, indicators: [...chart.indicators] })) },
  }
}

function isRecordId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function readQuery(value: unknown): AnalyticsQuery | undefined {
  if (!value || typeof value !== 'object') return
  const { day, period, start: selectedStart, recent, granularity = 'month', ledgerIds, ledgerType, accountId, accountType, currency } =
    value as Partial<AnalyticsQuery>
  if (!isCalendarDate(day) || period === undefined || (typeof period === 'number' && !analyticsPeriods.includes(period)) ||
      (typeof period !== 'number' && period !== 'recent' && period !== 'custom') ||
      (period === 'recent' && !isRecentRange(recent)) ||
      !historyGranularities.includes(granularity) ||
      !Array.isArray(ledgerIds) || !ledgerIds.every(isRecordId) || (accountId != null && !isRecordId(accountId)) ||
      typeof ledgerType !== 'string' || typeof accountType !== 'string' || typeof currency !== 'string') return
  // Earlier preset templates stored the end date and derived their first month when queried.
  const start = typeof period === 'number' && (selectedStart === '' || selectedStart === undefined)
    ? recentDates(day, { count: period, unit: 'months' }).start : selectedStart
  if (!isCalendarDate(start) || dateRangeError(start, day)) return
  return {
    day, period, start, granularity, recent: period === 'recent' ? recent : undefined, ledgerIds, ledgerType,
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
      const q = entry.query
      const query = readQuery(q && !q.day && q.period !== 'custom' ? {...q,...resolveTimeRange(q)} : q)
      if (!name || name.length > templateNameLimit || !query || hasTemplateName(templates, name)) continue
      templates.push({ ...entry, name, query, workspace: normalizeChartWorkspace(entry.workspace) })
    }
    return templates
  } catch { return [] }
}

function hasTemplateName(templates: AnalyticsTemplate[], name: string) {
  return templates.some(template => template.name.toLowerCase() === name.toLowerCase())
}

export function saveAnalyticsTemplate(
  templates: AnalyticsTemplate[], snapshot: AnalyticsTemplate, mode: 'current' | 'new',
): { templates: AnalyticsTemplate[] } | { error: 'analytics.templateNameTaken' | 'analytics.templateUnavailable' } {
  if (mode === 'new') {
    if (hasTemplateName(templates, snapshot.name)) return { error: 'analytics.templateNameTaken' }
    return { templates: [...templates, snapshot] }
  }
  const index = templates.findIndex(template => template.name === snapshot.name)
  if (index < 0) return { error: 'analytics.templateUnavailable' }
  const updated = [...templates]
  updated[index] = snapshot
  return { templates: updated }
}
