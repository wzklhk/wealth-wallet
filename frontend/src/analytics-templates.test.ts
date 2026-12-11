import { describe, expect, it } from 'vitest'
import type { ChartWorkspace } from './analytics-charts'
import { copyAnalyticsSetup, readAnalyticsTemplates, replaceAnalyticsTemplate, type AnalyticsQuery } from './analytics-templates'

const query: AnalyticsQuery = {
  day: '2026-02-28', period: 'custom', start: '2025-08-01', ledgerIds: [6, 8],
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
      { name: 'Annual', query: { ...query, period: 12, start: '', accountId: undefined }, workspace },
    ]
    expect(readAnalyticsTemplates(JSON.stringify(templates))).toEqual(templates)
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

  it('overwrites only the selected template and preserves its position', () => {
    const original = { name: 'Monthly', ...copyAnalyticsSetup(query, workspace) }
    const other = { name: 'Annual', ...copyAnalyticsSetup(query, workspace) }
    const updated = { name: original.name, ...copyAnalyticsSetup({ ...query, currency: 'EUR' }, { charts: [], layout: 1 }) }
    const saved = [original, other]

    expect(replaceAnalyticsTemplate(saved, updated)).toEqual([updated, other])
    expect(saved).toEqual([original, other])
    expect(replaceAnalyticsTemplate(saved, { ...updated, name: 'Missing' })).toBeUndefined()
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
