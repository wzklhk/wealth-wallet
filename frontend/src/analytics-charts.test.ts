import { describe, expect, it } from 'vitest'
import { init } from 'echarts'
import type { Report } from './types'
import { chartPalette } from './chart-palette'
import { chartSeries, lineOptions, seriesColor, seriesStyle, symbols, type ChartSettings,
  allocationHistory, readChartWorkspace } from './analytics-charts'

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

const base: ChartSettings = { type: 'line', title: '', showLegend: true, dimension: 'account',
  metric: 'balance', indicators: ['assets', 'liabilities'] }
const key = 'indicator:assets'
const colors = chartPalette(false).colors
const line = (values: (string | null)[], chart = base) =>
  lineOptions(chart, { key, name: 'Assets', values }, colors, v => 'value=' + v, 200)

it('reproduces category thinning and renders all daily markers across repeated range changes', () => {
  const chart = init(null, undefined, { renderer: 'svg', ssr: true, width: 200, height: 280 })
  try {
    for (const count of [7, 365, 7, 30, 1826, 3650]) {
      const data = Array.from({length: count}, (_, i) => String(i - 3))
      const option = line(data)
      const render = (series: unknown[]) => {
        chart.setOption({ animation: false, xAxis: { type: 'category', data: data.map(n => 'day ' + n),
          axisLabel: { interval: 9 } }, yAxis: {}, series }, true)
        return chart.getZr().storage.getDisplayList(true).filter(el => el.type === 'path').length
      }
      if (count === 30) expect(render([{ ...option, showAllSymbol: 'auto' }])).toBe(3)
      expect(render([option, { ...option, id: 'second', name: 'second' }])).toBe(count * 2)
      const auto = line(data, { ...base, seriesStyles: { [key]: { symbolMode: 'auto' } } })
      expect(auto.data).toHaveLength(count)
      expect(render([auto])).toBeLessThanOrEqual(14)
      const none = line(data, { ...base, seriesStyles: { [key]: { symbolMode: 'none' } } })
      expect(render([none])).toBe(0)
      expect(none.tooltip?.valueFormatter?.(0, 3)).toBe('value=0')
      chart.resize({ width: 200 + count % 2, height: 280, animation: { duration: 0 } })
    }
  } finally { chart.dispose() }
}, 30000)

it('renders labels independently of missing, negative, zero and hidden markers', () => {
  const chart = init(null, undefined, { renderer: 'svg', ssr: true, width: 300, height: 240 })
  try {
    const option = line([null, '0', '-4'], { ...base, seriesStyles: { [key]: { showLabel: true, symbolMode: 'none' } } })
    chart.setOption({ animation: false, xAxis: { type: 'category', data: ['a','b','c'] }, yAxis: {}, series: [option] })
    const svg = chart.renderToSVGString()
    expect(svg).toContain('value=0')
    expect(svg).toContain('value=-4')
    expect(svg).not.toContain('value=null')
    expect(option.symbolSize).toBe(0)
  } finally { chart.dispose() }
})

it('normalizes style fields separately, supports reset and respects explicit single-point preferences', () => {
  const chart = readChartWorkspace(JSON.stringify([{ ...base, id: 1, seriesStyles: {
    [key]: { symbolMode: 'none', color: 'red', lineType: 'invalid', symbol: 'bad', smooth: 1, showLabel: 'yes',
      lineWidth: 0, symbolSize: 13 }, bogus: {}, 'account:9': null,
  } }])).charts[0]
  expect(chart.seriesStyles).toEqual({ [key]: { symbolMode: 'none' } })
  expect(line([null, '1'], chart).showSymbol).toBe(false)
  delete chart.seriesStyles![key]
  expect(line([null, '1'], chart)).toMatchObject({ showSymbol: true, showAllSymbol: true, symbolSize: 5, symbol: 'emptyCircle' })
  expect(seriesStyle({ ...chart, type: 'share' }, key, true).symbolMode).toBe('all')
  expect(seriesStyle({ ...chart, type: 'share' }, key, false).symbolMode).toBe('none')
  for (const symbol of symbols) {
    chart.seriesStyles![key] = { symbol, symbolSize: 12, lineWidth: 5, lineType: 'dashed', smooth: true, color: '#abcdef' }
    expect(line(['0'], chart)).toMatchObject({ symbol, symbolSize: 12, smooth: true,
      lineStyle: { width: 5, type: 'dashed', color: '#abcdef' } })
    expect(seriesStyle(chart, 'indicator:liabilities', false).lineWidth).toBe(2)
  }
})

it('keeps IDs on translation, rename, reordering and reappearance', () => {
  const chart = { ...base, seriesStyles: { 'account:35': { lineWidth: 4 } } }
  const series = (name: string, id = 35) => chartSeries({ ...chart, metric: 'assets' }, {
    accounts: [{ id, name }], history: [{ allocations: { account: [{ name, amount: '3' }] } }],
  } as unknown as Report, String, String)[0]
  expect(series('A').key).toBe('account:35')
  expect(seriesStyle(chart, series('A', 36).key, false).lineWidth).toBe(2)
  expect(seriesStyle(chart, series('B').key, false).lineWidth).toBe(4)
  const archived = { accounts: [], allocation_accounts: [{ id: 35, name: 'B' }],
    history: [{ ledgers: [{ id: 12, name: 'Renamed' }], allocations: {
      account: [{ name: 'B', amount: '1' }], ledger: [{ name: 'Renamed', amount: '1' }],
    } }] } as unknown as Report
  expect(chartSeries({ ...chart, metric: 'assets' }, archived, String, String)[0].key).toBe('account:35')
  expect(chartSeries({ ...chart, metric: 'assets', dimension: 'ledger' }, archived, String, String)[0].key).toBe('ledger:12')
  const reordered = chartSeries({ ...base, indicators: ['liabilities', 'assets'] }, undefined, () => '资产', String)
  expect(reordered[1].key).toBe(key)
  expect(seriesColor(reordered[1].key, colors)).toBe(seriesColor(key, colors))
})
