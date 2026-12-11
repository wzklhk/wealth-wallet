import { describe, expect, it } from 'vitest'
import { allocationHistory, readChartWorkspace } from './analytics-charts'

describe('analytics chart data', () => {
  const points = [
    { allocations: { account_type: [] } },
    { allocations: { account_type: [{ name: 'Deposits', amount: '100.00', share: '1' }] } },
    { allocations: { account_type: [
      { name: 'Deposits', amount: '100.00', share: '0.25' },
      { name: 'Investments', amount: '300.00', share: '0.75' },
    ] } },
    { allocations: { account_type: [
      { name: 'Deposits', amount: '100.00', share: null },
      { name: 'Investments', amount: null, share: null },
    ] } },
    {},
  ]

  it('leaves unavailable months blank while zero-filling absent groups in a valued month', () => {
    expect(allocationHistory(points, 'account_type', true)).toEqual([
      { name: 'Deposits', values: [null, '1', '0.25', null, null] },
      { name: 'Investments', values: [null, '0', '0.75', null, null] },
    ])
    expect(allocationHistory(points, 'account_type', false)).toEqual([
      { name: 'Deposits', values: [null, '100.00', '100.00', '100.00', null] },
      { name: 'Investments', values: [null, '0', '300.00', null, null] },
    ])
  })

  it('restores only supported chart settings with distinct IDs', () => {
    const chart = { id: 1, type: 'pie', metric: 'assets', dimension: 'currency' }
    expect(readChartWorkspace(JSON.stringify([
      null, chart, chart, { ...chart, id: 2, metric: 'cash' }, { ...chart, id: 3, dimension: 'constructor' },
    ]))).toEqual({ charts: [{ ...chart, title: '', indicators: [], showLegend: true }], layout: 2 })
    expect(readChartWorkspace('{')).toEqual({ charts: [], layout: 2 })
    expect(readChartWorkspace(null)).toEqual({ charts: [], layout: 2 })
  })

  it('retains saved ordering and preferences and fills in indicators for earlier configurations', () => {
    const balances = { id: 2, type: 'line', metric: 'balance', dimension: 'account_type' }
    const custom = { id: 1, type: 'bar', metric: 'cash', dimension: 'ledger',
      title: 'Expenses', indicators: ['recorded_expense'], showLegend: false }
    expect(readChartWorkspace(JSON.stringify({ layout: 3, charts: [balances, custom] }))).toEqual({
      layout: 3,
      charts: [{ ...balances, title: '', indicators: ['assets', 'liabilities', 'net_worth'], showLegend: true }, custom],
    })
  })
})
