<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowDown, ArrowUp, EyeOff, LineChart, Pencil, Trash2 } from 'lucide-vue-next'
import type { BarSeriesOption, LineSeriesOption, PieSeriesOption, TreemapSeriesOption } from 'echarts/charts'
import type { GridComponentOption, LegendComponentOption, TooltipComponentOption } from 'echarts/components'
import type { ComposeOption } from 'echarts/core'
import { trendPointStyle } from '../balance-trend'
import { positive, allocationDimensions, allocationHistory, indicatorLabels, isSnapshotChart, type ChartSettings } from '../analytics-charts'
import { chartPalette } from '../chart-palette'
import { formatDate, formatHistoryDate, money, percentage } from '../format'
import { enumLabel } from '../i18n'
import { useWallet } from '../store'
import type { Report } from '../types'

type ChartOption = ComposeOption<BarSeriesOption | LineSeriesOption | PieSeriesOption | TreemapSeriesOption |
  GridComponentOption | LegendComponentOption | TooltipComponentOption>

const Chart = defineAsyncComponent(() => import('./Chart.vue'))
const props = defineProps<{
  report?: Report
  settings: ChartSettings
  loading: boolean
  canMoveEarlier: boolean
  canMoveLater: boolean
}>()
defineEmits<{ edit: []; remove: []; move: [offset: number] }>()
const { t } = useI18n()
const wallet = useWallet()
const palette = computed(() => chartPalette(wallet.dark))
const snapshot = computed(() => isSnapshotChart(props.settings.type))
const share = computed(() => props.settings.type === 'share')
const metric = computed(() => props.settings.metric)
const dimension = computed(() => props.settings.dimension)
const title = computed(() => props.settings.title || t(`analytics.${metric.value}`))
const typeLabel = computed(() => t(`analytics.${props.settings.type}`))
const dimensionLabel = computed(() => t(allocationDimensions[dimension.value]))
const allocationLabel = (name: string) =>
  dimension.value === 'investable' ? enumLabel(name) : name || t('common.unclassified')

const amountLabel = (amount: string | null | undefined) =>
  money(amount, props.report?.currency, wallet.language, wallet.hidden)
const shareLabel = (value: string | null | undefined) => percentage(value, wallet.language, wallet.hidden)
const allocation = computed(() => props.report?.allocations[dimension.value] || [])
const slices = computed(() => allocation.value.filter(item => positive(item.amount)))
const history = computed(() => props.report?.history || [])
const historyGranularity = computed(() => props.report?.history_granularity ?? 'month')
const series = computed(() => {
  const points = history.value
  switch (metric.value) {
    case 'assets':
      return snapshot.value ? [] : allocationHistory(points, dimension.value, share.value)
        .map(item => ({ ...item, name: allocationLabel(item.name) }))
    case 'ledgers':
      return [...new Map(points.flatMap(point => point.ledgers.map(item => [item.id, item.name] as const)))]
        .map(([id, name]) => ({ name, values: points.map(point => point.ledgers.find(item => item.id === id)?.net_worth ?? null) }))
    case 'balance':
    case 'cash':
      return props.settings.indicators.map(key => ({
        name: t(indicatorLabels[key]), values: points.map(point => metric.value === 'balance' && !point.account_count ? null : point[key]),
      }))
  }
})
const hasData = computed(() => snapshot.value ? slices.value.length > 0
  : series.value.some(item => item.values.some(value => value !== null)))
const incomplete = computed(() => {
  if (snapshot.value) return allocation.value.some(item => item.amount === null)
  if (metric.value === 'assets') {
    return history.value.some(point => point.allocations?.[dimension.value]?.some(item => item.amount === null))
  }
  if (metric.value === 'balance') return history.value.some(point => props.settings.indicators.some(key => point[key] === null))
  return metric.value === 'ledgers' && history.value.some(point => !point.complete)
})
const estimated = computed(() => !snapshot.value && metric.value !== 'cash' &&
  history.value.some(point => point.estimated))

const option = computed<ChartOption>(() => {
  const { colors, surface, text, line } = palette.value
  const tooltip = {
    renderMode: 'richText' as const, backgroundColor: surface, borderColor: line,
    textStyle: { color: text },
  }
  const showLegend = props.settings.showLegend
  const legend = { show: showLegend, type: 'scroll' as const, bottom: 4, left: 12, right: 12, textStyle: { color: text } }
  const base = { color: colors, backgroundColor: surface }
  const type = props.settings.type
  if (snapshot.value) {
    const data = slices.value.map((item, index) => ({
      name: allocationLabel(item.name), value: Number(item.amount), amount: item.amount,
      itemStyle: { color: colors[index % colors.length] },
    }))
    const itemTooltip = {
      ...tooltip, trigger: 'item' as const,
      valueFormatter: (_: unknown, index: number) => amountLabel(slices.value[index]?.amount),
    }
    if (type === 'treemap') {
      return {
        ...base, tooltip: { ...tooltip, trigger: 'item', formatter: params => {
          const item = Array.isArray(params) ? params[0] : params
          return `${item.name}  ${amountLabel((item.data as { amount?: string | null }).amount)}`
        } },
        series: [{ type: 'treemap', data, left: 12, right: 12, top: 10, bottom: 12,
          roam: false, nodeClick: false, breadcrumb: { show: false },
          label: { color: surface, fontWeight: 'bold', overflow: 'truncate' },
          itemStyle: { gapWidth: 3, borderColor: surface },
        }],
      }
    }
    return {
      ...base, legend, tooltip: itemTooltip,
      series: [{ type: 'pie', radius: '74%', center: ['50%', showLegend ? '45%' : '50%'], label: { show: false },
        itemStyle: { borderColor: surface, borderWidth: 2 }, data }],
    }
  }

  const formatAxis = new Intl.NumberFormat(wallet.language, { notation: 'compact', maximumFractionDigits: 1 })
  const plotted: Array<BarSeriesOption | LineSeriesOption> = series.value.map(({ name, values }) => {
    const common = {
      name, data: values.map(value => value === null ? null : Number(value)),
      tooltip: { valueFormatter: (_: unknown, index: number) =>
        share.value ? shareLabel(values[index]) : amountLabel(values[index]) },
    }
    if (type === 'bar') return { ...common, type: 'bar', barMaxWidth: 36 }
    return {
      ...common, ...trendPointStyle, type: 'line', connectNulls: false,
      showSymbol: type !== 'share' || values.filter(value => value !== null).length === 1,
      areaStyle: type === 'area' || share.value ? { opacity: share.value ? 0.85 : 0.24 } : undefined,
      stack: share.value ? 'assets' : undefined,
    }
  })
  return {
    ...base, legend: { ...legend, selectedMode: !share.value }, tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 12, right: 12, top: 15, bottom: showLegend ? 39 : 12, containLabel: true },
    xAxis: {
      type: 'category', data: history.value.map(point => formatHistoryDate(point.date, wallet.language, historyGranularity.value)),
      boundaryGap: type === 'bar',
      axisLabel: { color: text, hideOverlap: true,
        alignMinLabel: type === 'bar' ? 'center' : 'left', alignMaxLabel: type === 'bar' ? 'center' : 'right' },
      axisTick: { show: false }, axisLine: { lineStyle: { color: line } },
    },
    yAxis: {
      type: 'value', min: share.value ? 0 : undefined, max: share.value ? 1 : undefined,
      axisLabel: { color: text, formatter: value => share.value ? shareLabel(String(value)) : formatAxis.format(Number(value)) },
      splitLine: { lineStyle: { color: line, type: 'dashed' } },
    },
    series: plotted,
  }
})
</script>

<template>
  <article class="panel analytics-chart">
    <div class="panel-heading">
      <div>
        <h3>{{ title }}</h3>
        <p>{{ typeLabel }}<template v-if="metric === 'assets'"> · {{ dimensionLabel }}</template><template v-if="report"> ·
          {{ snapshot ? formatDate(report.date, wallet.language)
            : t('analytics.historyCurrency', { currency: report.currency, granularity: t(`analytics.granularity_${historyGranularity}`) }) }}</template></p>
      </div>
      <div class="inline-actions chart-actions">
        <button v-if="canMoveEarlier || canMoveLater" type="button" class="icon-button" :disabled="!canMoveEarlier"
          :aria-label="t('analytics.moveEarlier')" :title="t('analytics.moveEarlier')" @click="$emit('move', -1)"><ArrowUp :size="15" /></button>
        <button v-if="canMoveEarlier || canMoveLater" type="button" class="icon-button" :disabled="!canMoveLater"
          :aria-label="t('analytics.moveLater')" :title="t('analytics.moveLater')" @click="$emit('move', 1)"><ArrowDown :size="15" /></button>
        <button type="button" class="icon-button" :aria-label="t('analytics.editChart')" :title="t('analytics.editChart')" @click="$emit('edit')"><Pencil :size="16" /></button>
        <button type="button" class="icon-button" :aria-label="t('analytics.removeChart')" :title="t('analytics.removeChart')" @click="$emit('remove')"><Trash2 :size="16" /></button>
      </div>
    </div>
    <Chart v-if="hasData && !wallet.hidden" :option="option" :label="`${title} · ${typeLabel}`" />
    <div v-else-if="loading && !wallet.hidden" class="chart-empty">
      <span class="spinner" aria-hidden="true"></span><p>{{ t('dashboard.loadingBalances') }}</p>
    </div>
    <div v-else class="chart-empty">
      <component :is="wallet.hidden ? EyeOff : LineChart" :size="28" :stroke-width="1.5" aria-hidden="true" />
      <p>{{ wallet.hidden ? t('dashboard.amountsAreHidden') :
        t(snapshot ? 'dashboard.noValuedAssetsYet' : 'dashboard.noHistoryForThisViewYet') }}</p>
    </div>
    <div v-if="!wallet.hidden && (incomplete || estimated)" class="chart-notes">
      <p v-if="incomplete">{{ t(snapshot ? 'dashboard.allocationIncomplete' : 'analytics.incompleteHistory') }}</p>
      <p v-if="estimated">{{ t('dashboard.estimatedTrend') }}</p>
    </div>
  </article>
</template>

<style scoped>
.analytics-chart { margin: 0; overflow: hidden; container-type: inline-size; }
.analytics-chart h3 { margin: 0; font-size: 15px; font-weight: 720; overflow-wrap: anywhere; }
.chart-actions { flex-shrink: 0; gap: 2px; }
.chart-actions .icon-button { width: 28px; height: 28px; }
.analytics-chart .chart, .analytics-chart .chart-empty { height: 280px; margin: 5px 0; }
.chart-notes { padding: 0 18px 12px; color: var(--muted); font-size: 12px; }
.chart-notes p + p { margin-top: 4px; }
@container (max-width: 230px) {
  .analytics-chart .panel-heading { flex-direction: column; padding-inline: 8px; }
  .chart-actions { flex-wrap: wrap; width: 100%; }
  .chart-actions .icon-button { width: 24px; height: 24px; }
  .chart-notes { padding-inline: 8px; }
}
</style>
