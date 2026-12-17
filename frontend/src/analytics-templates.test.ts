import { describe, expect, it } from 'vitest'
import type { ChartWorkspace } from './analytics-charts'
import { dateRangeError, isRecentRange, recentDates, type AnalyticsQuery } from './analytics-query'
import { copyAnalyticsSetup, readAnalyticsTemplates, saveAnalyticsTemplate } from './analytics-templates'

const query: AnalyticsQuery = {
  day: '2026-02-28', period: 'custom', start: '2025-08-01', granularity: 'month', ledgerIds: [6, 8],
  ledgerType: 'Family', accountId: 12, accountType: 'Savings', currency: 'USD',
}
const workspace: ChartWorkspace = {
  layout: 3,
  charts: [
    { id: 3, title: 'Allocation', type: 'share', metric: 'assets', dimension: 'account_type',
      indicators: [], showLegend: true },
    { id: 1, title: 'Cash', type: 'line', metric: 'cash', dimension: 'ledger',
      indicators: ['recorded_expense', 'recorded_income'], showLegend: false },
  ],
}

describe('analytics templates', () => {
  it('restores the applied dates, scope, currency, chart order, indicators and layout together', () => {
    const templates = [
      { name: 'Custom', ...copyAnalyticsSetup(query, workspace) },
      { name: 'Annual', query: { ...query, period: 12, start: '2025-03-01', granularity: 'week', accountId: undefined }, workspace },
      { name: 'Three days', query: { ...query, period: 'recent', start: '2026-02-26', granularity: 'day', recent: { count: 3, unit: 'days' } }, workspace },
      { name: 'By year', query: { ...query, start: '2024-01-01', granularity: 'year' }, workspace },
    ]
    expect(readAnalyticsTemplates(JSON.stringify(templates))).toEqual(templates)
  })

  it('recovers the start date for an old preset template from its saved end date', () => {
    const legacy = { name: 'Old preset', query: { ...query, period: 6, start: '', granularity: undefined }, workspace }
    expect(readAnalyticsTemplates(JSON.stringify([legacy]))).toEqual([
      { ...legacy, query: { ...legacy.query, start: '2025-09-01', granularity: 'month' } },
    ])
  })

  it('keeps templates independent from later changes to the restored workspace', () => {
    const saved = copyAnalyticsSetup(query, workspace)
    const restored = copyAnalyticsSetup(saved.query, saved.workspace)
    restored.query.ledgerIds.pop()
    restored.workspace.charts[1].indicators.pop()
    restored.workspace.charts.reverse()
    expect(saved).toEqual({ query, workspace })
    expect(restored).not.toEqual(saved)
  })

  it('creates the first template and saves a copy without changing the original', () => {
    const original = { name: 'Monthly', ...copyAnalyticsSetup(query, workspace) }
    const copy = { name: 'Annual', ...copyAnalyticsSetup({ ...query, granularity: 'year' }, workspace) }
    expect(saveAnalyticsTemplate([], original, 'new')).toEqual({ templates: [original] })
    expect(saveAnalyticsTemplate([original], copy, 'new')).toEqual({ templates: [original, copy] })
    expect(saveAnalyticsTemplate([original], { ...copy, name: 'monthly' }, 'new'))
      .toEqual({ error: 'analytics.templateNameTaken' })
  })

  it('updates only the current template and never recreates a deleted template', () => {
    const original = { name: 'Monthly', ...copyAnalyticsSetup(query, workspace) }
    const other = { name: 'Annual', ...copyAnalyticsSetup(query, workspace) }
    const updated = { name: original.name, ...copyAnalyticsSetup({ ...query, currency: 'EUR' }, { charts: [], layout: 1 }) }
    const saved = [original, other]

    expect(saveAnalyticsTemplate(saved, updated, 'current')).toEqual({ templates: [updated, other] })
    expect(saved).toEqual([original, other])
    expect(saveAnalyticsTemplate([other], updated, 'current')).toEqual({ error: 'analytics.templateUnavailable' })
  })

  it('skips invalid or duplicate templates without broadening an invalid saved scope', () => {
    const valid = { name: 'Family', query, workspace }
    expect(readAnalyticsTemplates(JSON.stringify([
      valid, { ...valid, name: 'family' },
      { ...valid, name: 'Invalid date', query: { ...query, day: '2026-02-30' } },
      { ...valid, name: 'Invalid scope', query: { ...query, ledgerIds: ['6'] } },
      { ...valid, name: 'Invalid range', query: { ...query, start: '2026-03-01' } },
      { ...valid, name: 'Invalid charts', workspace: null },
    ]))).toEqual([valid])
    expect(readAnalyticsTemplates('invalid')).toEqual([])
  })
})

describe('analytics query dates', () => {
  it('fills both dates and includes the end date when counting recent days', () => {
    expect(recentDates('2024-03-01', { count: 3, unit: 'days' })).toEqual({ start: '2024-02-28', day: '2024-03-01' })
    expect(recentDates('2026-01-31', { count: 2, unit: 'months' })).toEqual({ start: '2025-12-01', day: '2026-01-31' })
  })

  it('rejects invalid dates and recent counts before a query or template save', () => {
    expect(dateRangeError('2026-02-28', '2026-02-28', '2026-02-28')).toBeUndefined()
    expect(dateRangeError('', '2026-02-28')).toBe('analytics.invalidDateRange')
    expect(dateRangeError('2026-03-01', '2026-02-28')).toBe('analytics.reversedDateRange')
    expect(dateRangeError('2026-02-28', '2026-03-01', '2026-02-28')).toBe('analytics.futureEndDate')
    expect(dateRangeError('2020-01-01', '2026-02-28')).toBe('analytics.dateRangeTooLong')
    expect(isRecentRange({ count: 0, unit: 'days' })).toBe(false)
    expect(isRecentRange({ count: 1.5, unit: 'months' })).toBe(false)
    expect(isRecentRange({ count: 61, unit: 'months' })).toBe(false)
  })
})

it('isolates nested styles when cancelling edits and restoring a saved workspace', () => {
  const saved = copyAnalyticsSetup(query, workspace)
  saved.workspace.charts[0].seriesStyles = { 'account:8': { color: '#123456' } }
  const draft = copyAnalyticsSetup(saved.query, saved.workspace)
  draft.workspace.charts[0].seriesStyles!['account:8'].color = '#000000'
  const loaded = readAnalyticsTemplates(JSON.stringify([{ name: 'Styled', ...saved }]))
  expect(loaded[0].workspace.charts[0].seriesStyles).toEqual({ 'account:8': { color: '#123456' } })
})
