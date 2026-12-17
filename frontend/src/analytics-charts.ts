import { compare } from '../../shared/domain/numeric.js'
import { isGridColumns, type GridColumns } from './grid-layout'
import { normalizeStyles } from '../../shared/domain/templates.js'
import type { LineSeriesOption } from 'echarts/charts'
import { trendPointStyle } from './balance-trend'
import type { History, Report } from './types'

export function positive(value: string | undefined | null) {
  return value != null && compare(value, '0') > 0
}

export const chartTypes = ['bar', 'line', 'pie', 'area', 'share', 'treemap'] as const
export type ChartType = typeof chartTypes[number]
export type ChartMetric = 'balance' | 'ledgers' | 'cash' | 'assets'

export const indicatorLabels = {
  assets: 'common.assets',
  liabilities: 'common.liabilities',
  net_worth: 'common.netWorth',
  recorded_income: 'dashboard.recordedIncome',
  recorded_expense: 'dashboard.recordedExpense',
} as const
export type ChartIndicator = keyof typeof indicatorLabels

export const allocationDimensions = {
  account_type: 'common.accountType',
  ledger: 'common.ledger',
  ledger_type: 'common.ledgerType',
  account: 'common.account',
  currency: 'common.currency',
  institution: 'dashboard.institution',
  investable: 'dashboard.investable',
} as const
export type AllocationDimension = keyof typeof allocationDimensions

export interface ChartSettings {
  title: string
  type: ChartType
  metric: ChartMetric
  dimension: AllocationDimension
  indicators: ChartIndicator[]
  showLegend: boolean
  seriesStyles?: Record<string, Partial<SeriesStyle>>
}
export interface SavedChart extends ChartSettings { id: number }
export interface ChartWorkspace { charts: SavedChart[]; layout: GridColumns }

export function isSnapshotChart(type: ChartType) {
  return type === 'pie' || type === 'treemap'
}

export function availableMetrics(type: ChartType): readonly ChartMetric[] {
  return isSnapshotChart(type) || type === 'share' ? ['assets'] : ['balance', 'ledgers', 'cash', 'assets']
}

export function availableIndicators(metric: ChartMetric): ChartIndicator[] {
  if (metric === 'balance') return ['assets', 'liabilities', 'net_worth']
  if (metric === 'cash') return ['recorded_income', 'recorded_expense']
  return []
}

export function readChartWorkspace(raw: string | null): ChartWorkspace {
  try { return normalizeChartWorkspace(raw ? JSON.parse(raw) : null) }
  catch { return normalizeChartWorkspace(null) }
}

export function normalizeChartWorkspace(saved: unknown): ChartWorkspace {
  const defaults: ChartWorkspace = { charts: [], layout: 2 }
  const config = saved as { charts?: unknown; layout?: unknown } | null
  const entries = Array.isArray(saved) ? saved : config?.charts
  if (!Array.isArray(entries)) return defaults
  const layout = isGridColumns(config?.layout) ? config.layout : defaults.layout
  const charts: SavedChart[] = []
  const seen = new Set<number>()
  for (const chart of entries) {
    if (!chart || !Number.isSafeInteger(chart.id) || chart.id < 1 || seen.has(chart.id) ||
        !chartTypes.includes(chart.type) || !availableMetrics(chart.type).includes(chart.metric) ||
        !Object.hasOwn(allocationDimensions, chart.dimension)) continue
    seen.add(chart.id)
    const supported = availableIndicators(chart.metric)
    const requested: unknown[] = Array.isArray(chart.indicators) ? chart.indicators : []
    const selected = [...new Set(requested.filter((key): key is ChartIndicator => supported.some(indicator => indicator === key)))]
    charts.push({
      id: chart.id, type: chart.type, metric: chart.metric, dimension: chart.dimension,
      title: typeof chart.title === 'string' ? chart.title.trim().slice(0, 80) : '',
      indicators: selected.length ? selected : supported,
      showLegend: chart.showLegend !== false,
      ...(chart.seriesStyles && { seriesStyles: normalizeStyles(chart.seriesStyles) }),
    })
  }
  return { charts, layout }
}

export function allocationHistory(points: Pick<History, 'allocations'>[], dimension: AllocationDimension, asShare: boolean) {
  const months = points.map(point => {
    const groups = new Map((point.allocations?.[dimension] || []).map(item => [item.name, item]))
    const hasValues = [...groups.values()].some(item => asShare ? item.share !== null : positive(item.amount))
    return { groups, hasValues }
  })
  const names = new Set(months.flatMap(month => [...month.groups.keys()]))
  return [...names].map(name => ({
    name,
    values: months.map(({ groups, hasValues }) => {
      if (!hasValues) return null
      const item = groups.get(name)
      return item ? (asShare ? item.share : item.amount) : '0'
    }),
  })).filter(series => series.values.some(positive))
}

export const symbols = ['circle', 'emptyCircle', 'rect', 'diamond', 'triangle'] as const
export const modes = ['all', 'auto', 'none'] as const
export const lineTypes = ['solid', 'dashed', 'dotted'] as const
export interface SeriesStyle {
  symbolMode: typeof modes[number]
  symbol: typeof symbols[number]
  symbolSize: number
  color?: string
  lineWidth: number
  lineType: typeof lineTypes[number]
  smooth: boolean
  showLabel: boolean
}

export function copyChart<T extends ChartSettings>(chart: T): T {
  return { ...chart, indicators: [...chart.indicators],
    ...(chart.seriesStyles && { seriesStyles: normalizeStyles(chart.seriesStyles) }) }
}

export function seriesStyle(chart: ChartSettings, key: string, single: boolean): SeriesStyle {
  return {
    ...trendPointStyle, symbolMode: chart.type === 'share' && !single ? 'none' : 'all',
    lineWidth: 2, lineType: 'solid', smooth: false, showLabel: false, ...chart.seriesStyles?.[key],
  }
}

export function seriesColor(key: string, colors: string[]) {
  const index = ['indicator:assets', 'indicator:liabilities', 'indicator:net_worth',
    'indicator:recorded_income', 'indicator:recorded_expense'].indexOf(key)
  if (index >= 0) return colors[index % 3]
  let hash = 0
  for (const c of key) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0
  return colors[hash % colors.length]
}

export interface ChartSeries {
  key: string
  name: string
  values: (string | null)[]
}

export function chartSeries(chart: ChartSettings, report: Report | undefined,
  translate: (key: string) => string, allocationLabel: (name: string) => string): ChartSeries[] {
  const points = report?.history ?? []
  const { metric, dimension } = chart
  if (isSnapshotChart(chart.type)) return []
  if (metric === 'assets') {
    // The report groups same-name accounts together. Keep that grouping and identify its members by ID.
    const groups = new Map<string, Set<number>>()
    function member(row: { id: number; name: string }) {
      if (!groups.has(row.name)) groups.set(row.name, new Set())
      groups.get(row.name)!.add(row.id)
    }
    if (dimension === 'account') (report?.allocation_accounts ?? report?.accounts)?.forEach(member)
    if (dimension === 'ledger') for (const point of points) point.ledgers.forEach(member)
    return allocationHistory(points, dimension, chart.type === 'share').map(({ name, values }) => {
      // Older servers may lack IDs for archived accounts. Render the data without binding a name-based style.
      const ids = groups.get(name)
      const key = dimension === 'ledger' || dimension === 'account'
        ? ids ? dimension + ':' + [...ids].sort((a,b) => a-b).join(',') : ''
        : dimension + ':' + name
      return { key, name: allocationLabel(name), values }
    })
  }
  if (metric === 'ledgers') {
    const rows = points.map(point => new Map(point.ledgers.map(item => [item.id, item])))
    const ledgers = new Map<number, string>()
    for (const row of rows) for (const item of row.values()) ledgers.set(item.id, item.name)
    return Array.from(ledgers, ([id, name]) => ({
      key: 'ledger:' + id, name, values: rows.map(row => row.get(id)?.net_worth ?? null),
    }))
  }
  return chart.indicators.map(key => ({
    key: 'indicator:' + key, name: translate(indicatorLabels[key]),
    values: points.map(point => metric === 'balance' && !point.account_count ? null : point[key]),
  }))
}

export function lineOptions(chart: ChartSettings, series: ChartSeries, colors: string[],
  format: (value: string | null) => string, width: number): LineSeriesOption {
  const { key, name, values } = series
  const single = values.filter(v => v !== null).length === 1
  const style = seriesStyle(chart, key, single)
  const color = style.color ?? seriesColor(key, colors)
  const share = chart.type === 'share'
  // ECharts attaches labels to symbols. Keep zero-sized hosts for independent labels.
  const auto = style.symbolMode === 'auto' && !single
  const step = Math.max(1, Math.ceil(values.length * (style.symbolSize + 4) / Math.max(1, width - 80)))
  // Pick the first valid observation in each occupied interval, even for sparse histories.
  const markers = new Set<number>()
  if (auto) {
    let next = 0
    for (let i = 0; i < values.length; i++) {
      if (i < next || values[i] === null) continue
      markers.add(i)
      next = i + step
    }
  }
  const size = (index: number) => style.symbolMode === 'none' || (auto && !markers.has(index)) ? 0 : style.symbolSize
  return {
    id: key || undefined, name, data: values.map(value => value === null ? null : Number(value)),
    type: 'line', connectNulls: false,
    symbol: auto && !style.showLabel ? (_, p) => size(p.dataIndex) ? style.symbol : 'none' : style.symbol,
    showSymbol: style.showLabel || style.symbolMode !== 'none',
    showAllSymbol: true,
    symbolSize: auto && style.showLabel ? (_, params) => size(params.dataIndex)
      : style.symbolMode === 'none' ? 0 : style.symbolSize,
    emphasis: { scale: false },
    itemStyle: { color }, lineStyle: { color, width: style.lineWidth, type: style.lineType },
    smooth: style.smooth,
    tooltip: { valueFormatter: (_, index) => format(values[index]) },
    label: { show: style.showLabel, position: 'top', formatter: p => format(values[p.dataIndex]) },
    areaStyle: chart.type === 'area' || share ? { opacity: share ? 0.85 : 0.24 } : undefined,
    stack: share ? 'assets' : undefined,
  }
}
