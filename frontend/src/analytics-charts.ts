import { compare } from '../../shared/domain/numeric.js'
import { isGridColumns, type GridColumns } from './grid-layout'
import type { History } from './types'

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
