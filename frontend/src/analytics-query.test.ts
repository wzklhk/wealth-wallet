import { describe, expect, it } from 'vitest'
import {
  analyticsQueryFromRoute, analyticsQueryParams, defaultAnalyticsQuery, snapshotAnalyticsQuery, type AnalyticsQuery, type RecentRange,
} from './analytics-query'

describe('shared report query', () => {
  it('keeps valid linked selections and uses defaults for missing or malformed route values', () => {
    const defaults = defaultAnalyticsQuery()
    expect(analyticsQueryFromRoute({ ledger: '6', account: '12' })).toEqual({ ...defaults, ledgerIds: [6], accountId: 12 })
    expect(analyticsQueryFromRoute({ ledger: ['6', '8'], account: '0' })).toEqual(defaults)
    expect(analyticsQueryFromRoute({ ledger: '9007199254740992', account: '1.5' })).toEqual(defaults)
  })

  it('keeps the applied request independent from later filter edits and resets', () => {
    const recent: RecentRange = { count: 3, unit: 'days' }
    const draft: AnalyticsQuery = {
      ...analyticsQueryFromRoute({ ledger: '6', account: '12' }),
      start: '2026-02-26', day: '2026-02-28', granularity: 'day', period: 'recent',
      recent, ledgerType: 'Family', accountType: 'Savings', currency: 'USD',
    }
    const applied = snapshotAnalyticsQuery(draft)

    draft.ledgerIds.push(8)
    recent.count = 4
    expect(applied.recent?.count).toBe(3)
    expect(analyticsQueryParams(applied)).toEqual({
      start: '2026-02-26', day: '2026-02-28', granularity: 'day',
      ledger_id: [6], ledger_type: 'Family', account_id: 12, account_type: 'Savings', currency: 'USD',
    })
    expect(analyticsQueryParams(snapshotAnalyticsQuery(defaultAnalyticsQuery()))).toMatchObject({
      granularity: 'month', ledger_id: undefined, ledger_type: undefined,
      account_id: undefined, account_type: undefined, currency: undefined,
    })
  })
})
