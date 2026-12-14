import { localDate } from './format'

export const analyticsPeriods = [6, 12, 36] as const
export const historyGranularities = ['day', 'week', 'month', 'quarter', 'year'] as const
export type HistoryGranularity = typeof historyGranularities[number]
const maxRangeDays = 1840
const millisecondsPerDay = 86_400_000
export const recentRangeLimits = { days: maxRangeDays + 1, months: 60, weeks: 263, quarters: 20, years: 5 } as const
export type RangeUnit = keyof typeof recentRangeLimits

export interface RecentRange {
  count: number
  unit: RangeUnit
}

export interface AnalyticsRange {
  day: string
  start: string
  period: typeof analyticsPeriods[number] | 'recent' | 'custom'
  recent?: RecentRange
  granularity: HistoryGranularity
}

export interface AnalyticsQuery extends AnalyticsRange {
  ledgerIds: number[]
  ledgerType: string
  accountId: number | undefined
  accountType: string
  currency: string
}

export function defaultAnalyticsRange(): AnalyticsRange {
  return { ...recentDates(localDate(), { count: 6, unit: 'months' }), period: 6, granularity: 'month' }
}

export function defaultAnalyticsQuery(): AnalyticsQuery {
  return { ...defaultAnalyticsRange(), ledgerIds: [], ledgerType: '', accountId: undefined, accountType: '', currency: '' }
}

function routeId(value: unknown) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : undefined
}

export function analyticsQueryFromRoute(query: Readonly<Record<string, unknown>>): AnalyticsQuery {
  const ledger = routeId(query.ledger)
  return { ...defaultAnalyticsQuery(), ledgerIds: ledger ? [ledger] : [], accountId: routeId(query.account) }
}

export function snapshotAnalyticsQuery(query: AnalyticsQuery): AnalyticsQuery {
  const { accountId, ledgerIds, period, recent } = query
  return { ...query, ledgerIds: [...ledgerIds], recent: period === 'recent' && recent ? { ...recent } : undefined,
    accountId: accountId || undefined }
}

export function analyticsRangeError(range: AnalyticsRange) {
  const max = recentRangeLimits[range.recent?.unit ?? 'days']
  if (range.period === 'recent' && !isRecentRange(range.recent)) {
    return { key: 'analytics.invalidRecentRange', params: { max } }
  }
  const key = dateRangeError(range.start, range.day, localDate())
  return key ? { key, params: {} } : undefined
}

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

export function isRecentRange(value: unknown): value is RecentRange {
  if (!value || typeof value !== 'object') return false
  const { count, unit } = value as Partial<RecentRange>
  return typeof unit === 'string' && Object.hasOwn(recentRangeLimits, unit) && typeof count === 'number' &&
    Number.isInteger(count) && count >= 1 && count <= recentRangeLimits[unit]
}

export function resolveTimeRange(range: AnalyticsRange, today = localDate()) {
  if (range.period === 'custom') {
    if (dateRangeError(range.start, range.day)) throw Error('Invalid date range')
    return { start: range.start, day: range.day }
  }
  if (!isCalendarDate(today)) throw Error('Invalid reference date')
  if (range.period !== 'recent') return recentDates(today, {count:range.period, unit:'months'})
  if (!isRecentRange(range.recent)) throw Error('Invalid relative range')
  const {count,unit} = range.recent
  if (unit === 'days' || unit === 'weeks')
    return recentDates(today, {count: count * (unit === 'weeks' ? 7 : 1), unit:'days'})
  const d = new Date(today + 'T00:00:00Z')
  const day = d.getUTCDate()
  d.setUTCMonth(d.getUTCMonth() - count * ({months:1,quarters:3,years:12}[unit]) + 1, 0)
  d.setUTCDate(Math.min(day,d.getUTCDate()))
  return {start:d.toISOString().slice(0,10), day:today}
}

export function recentDates(day: string, { count, unit }: RecentRange) {
  const start = new Date(day + 'T00:00:00Z')
  if (unit === 'days') start.setUTCDate(start.getUTCDate() - count + 1)
  else {
    start.setUTCDate(1)
    start.setUTCMonth(start.getUTCMonth() - count + 1)
  }
  return { start: start.toISOString().slice(0, 10), day }
}

export function dateRangeError(start: unknown, day: unknown, today?: string) {
  if (!isCalendarDate(start) || !isCalendarDate(day) || start === '0001-01-01') return 'analytics.invalidDateRange'
  if (day < start) return 'analytics.reversedDateRange'
  if (today && day > today) return 'analytics.futureEndDate'
  if (Date.parse(day) - Date.parse(start) > maxRangeDays * millisecondsPerDay) return 'analytics.dateRangeTooLong'
}

export function analyticsQueryParams(query: AnalyticsQuery) {
  return {
    day: query.day, start: query.start, granularity: query.granularity, currency: query.currency || undefined,
    ledger_id: query.ledgerIds.length ? query.ledgerIds : undefined, account_id: query.accountId || undefined,
    ledger_type: query.ledgerType || undefined, account_type: query.accountType || undefined,
  }
}
