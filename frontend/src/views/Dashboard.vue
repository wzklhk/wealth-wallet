<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, defineAsyncComponent, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowUpRight, CircleAlert, EyeOff, Landmark, Layers3, LineChart, Plus, Wallet } from 'lucide-vue-next'
import { positive, allocationDimensions } from '../analytics-charts'
import { resolveTimeRange, analyticsQueryFromRoute, analyticsQueryParams, snapshotAnalyticsQuery } from '../analytics-query'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
import { balanceTrendAmount, trendPointStyle, type BalanceKey } from '../balance-trend'
import { chartPalette as createChartPalette } from '../chart-palette'
import AnalyticsQueryPanel from '../components/AnalyticsQueryPanel.vue'
import LedgerIcon from '../components/LedgerIcon.vue'
import { formatDate, formatHistoryDate, money, percentage } from '../format'
import { enumLabel } from '../i18n'
import { useWallet } from '../store'
import type { HistoricalBalance, Report } from '../types'
const Chart = defineAsyncComponent(() => import('../components/Chart.vue'))
const { t } = useI18n()
const wallet = useWallet()
const route = useRoute()
const defaultCurrency = computed(() => wallet.baseCurrency)
const draft = ref(analyticsQueryFromRoute(route.query))
const applied = shallowRef(snapshotAnalyticsQuery(draft.value))
const expanded = ref(false)
const report = ref<Report>()
const error = ref('')
const busy = ref(false)
const trend = ref('balance')
const dimension = ref('account_type')
const openLedgerIds = ref<number[]>([])
const seenLedgers = new Set<number>()
let request = 0

function applyQuery() {
  applied.value = snapshotAnalyticsQuery(draft.value)
  expanded.value = false
}

async function load() {
  const id = ++request
  busy.value = true
  error.value = ''
  try {
    const data = await service.dashboard<Report>({ params: analyticsQueryParams({...applied.value,...resolveTimeRange(applied.value)}) })
    if (id === request) report.value = data.data
  } catch (err) {
    if (id === request) { error.value = errorMessage(err); report.value = undefined }
  } finally { if (id === request) busy.value = false }
}
watch([() => route.query.ledger, () => route.query.account], () => {
  draft.value = analyticsQueryFromRoute(route.query)
  applyQuery()
})
watch([applied, defaultCurrency], load, { immediate: true })
watch(report, value => {
  for (const ledger of value?.ledgers || []) {
    if (!seenLedgers.has(ledger.id) && !ledger.is_hidden) openLedgerIds.value.push(ledger.id)
    seenLedgers.add(ledger.id)
  }
})
const fmt = (value: string | null | undefined, code: string | null = report.value?.currency || defaultCurrency.value) =>
  money(value, code, wallet.language, wallet.hidden)
const pct = (value: string | null | undefined) => percentage(value, wallet.language, wallet.hidden)
const history = computed(() => report.value?.history || [])
const historyGranularity = computed(() => report.value?.history_granularity ?? 'month')
const trendRange = computed(() => trend.value === 'cash' ? undefined
  : `${historyGranularity.value}/${history.value[0]?.date}/${history.value.at(-1)?.date}`)
const hasTrend = computed(() => {
  if (trend.value === 'cash') return history.value.some(point => point.recorded_income != null || point.recorded_expense != null)
  return history.value.some(point => point.ledgers.length > 0)
})
const hasIncompleteHistory = computed(() => trend.value !== 'cash' &&
  history.value.some(point => point.valued_account_count < point.account_count))
const hasEstimatedHistory = computed(() => trend.value !== 'cash' && history.value.some(point => point.estimated))
const chartPalette = computed(() => createChartPalette(wallet.dark))
const chartTooltip = computed(() => ({
  renderMode: 'richText' as const, backgroundColor: chartPalette.value.surface, borderColor: chartPalette.value.line,
  textStyle: { color: chartPalette.value.text },
}))
function balanceSeries(name: string, key: BalanceKey, points: (HistoricalBalance | undefined)[]) {
  return {
    ...trendPointStyle, name, type: 'line', showSymbol: true, lineStyle: { width: 2.4 },
    data: points.map(point => Number(balanceTrendAmount(point, key))),
    tooltip: {
      valueFormatter: (_amount: unknown, index: number) => {
        const point = points[index]
        const amount = fmt(balanceTrendAmount(point, key))
        const value = point?.[key] === null ? t('dashboard.partialTrendValue', {
          amount, valued: point.valued_account_count, total: point.account_count,
        }) : amount
        return point?.estimated ? `${value} · ${t('dashboard.estimatedConversion')}` : value
      },
    },
  }
}
const trendOption = computed(() => {
  const { colors, text, line, area, surface } = chartPalette.value
  const points = history.value
  const series = trend.value === 'ledgers'
    ? [...new Map(points.flatMap(point => point.ledgers.map(item => [item.id, item.name] as const)))].map(([id, name]) =>
      balanceSeries(name, 'net_worth', points.map(point => point.ledgers.find(item => item.id === id))))
    : trend.value === 'cash'
      ? ([
        ['recorded_income', t('dashboard.income')], ['recorded_expense', t('dashboard.recordedExpense')],
      ] as const).map(([key, name]) => ({
        name, type: 'bar', tooltip: { valueFormatter: (_: unknown, index: number) => fmt(points[index]?.[key]) }, data: points.map(point => point[key] === null ? null : Number(point[key])),
      }))
      : [
        { ...balanceSeries(t('common.netWorth'), 'net_worth', points), areaStyle: { color: area } },
        balanceSeries(t('common.assets'), 'assets', points),
        balanceSeries(t('common.liabilities'), 'liabilities', points),
      ]
  return {
    backgroundColor: surface,
    color: colors, legend: { bottom: 0, textStyle: { color: text }, itemWidth: 12, itemHeight: 8 },
    grid: { left: 9, right: 12, top: 22, bottom: 34, containLabel: true },
    tooltip: { ...chartTooltip.value, trigger: 'axis' },
    xAxis: { type: 'category', data: points.map(item => formatHistoryDate(item.date, wallet.language, historyGranularity.value)), axisLabel: { color: text }, axisTick: { show: false }, axisLine: { lineStyle: { color: line } } },
    yAxis: { type: 'value', axisLabel: { color: text, formatter: (value: number) => new Intl.NumberFormat(wallet.language, { notation: 'compact', maximumFractionDigits: 1 }).format(value) }, splitLine: { lineStyle: { color: line, type: 'dashed' } } },
    series,
  }
})
const allocations = computed(() => (report.value?.allocations[dimension.value] || []).map(item =>
  ({ ...item, name: dimension.value === 'investable' ? enumLabel(item.name) : item.name || t('common.unclassified') })))
const pieOption = computed(() => {
  const { colors, surface } = chartPalette.value
  const slices = allocations.value.filter(item => item.amount != null)
  return {
    color: colors,
    tooltip: { ...chartTooltip.value, trigger: 'item', valueFormatter: (_: unknown, index: number) => fmt(slices[index]?.amount) },
    series: [{ type: 'pie', radius: ['57%', '83%'], center: ['50%', '49%'],
      itemStyle: { borderRadius: 4, borderColor: surface, borderWidth: 3 },
      label: { show: false }, data: allocations.value.flatMap((item, index) => item.amount == null ? [] :
        [{ name: item.name, value: Number(item.amount), itemStyle: { color: colors[index % colors.length] } }]),
    }],
  }
})
</script>

<template>
  <section>
    <div class="page-heading">
      <div><h1>{{ t('dashboard.wealthOverview') }}</h1>
        <p>{{ t('dashboard.overviewDescription') }}</p></div>
      <RouterLink class="button primary" :to="{ path: '/snapshots', query: { mode: 'batch' } }"><Plus :size="18" />{{ t('common.updateBalances') }}</RouterLink>
    </div>
    <AnalyticsQueryPanel v-model="draft" v-model:expanded="expanded" :applied="applied"
      :report-currency="report?.currency" @apply="applyQuery" />
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <div v-if="!report && busy" class="panel empty"><span class="spinner"></span>{{ t('dashboard.loadingBalances') }}</div>
    <template v-if="report">
      <el-collapse v-if="report.issues.length || report.missing_rates.length" class="valuation-issues">
        <el-collapse-item name="valuation-issues">
          <template #title>
            <span class="valuation-issues-title"><CircleAlert :size="18" aria-hidden="true" />{{ t('dashboard.incompleteValues') }} · {{ report.issues.length + report.missing_rates.length }}</span>
          </template>
          <ul>
            <li v-for="item in report.issues" :key="item.account_id">{{ item.account }} · {{ enumLabel(item.issue) }}<span v-if="item.issue === 'MISSING_RATE'"> · {{ item.currency }} → {{ item.target_currency }}</span> · {{ formatDate(item.date, wallet.language) }}</li>
            <li v-for="item in report.missing_rates" :key="'record' + item.record_id">{{ t('dashboard.financialRecord') }} #{{ item.record_id }} · {{ item.currency }} → {{ item.target_currency }} · {{ formatDate(item.date, wallet.language) }}</li>
          </ul>
        </el-collapse-item>
      </el-collapse>
      <div class="summary-grid" :aria-busy="busy">
        <article class="metric-card metric-primary"><div class="metric-top"><span>{{ t('common.netWorth') }}</span><span class="metric-icon"><Wallet :size="20" /></span></div><strong>{{ fmt(report.net_worth) }}</strong><small><ArrowUpRight :size="15" />{{ fmt(report.net_worth_change) }} · {{ t('dashboard.changeSince', { date: formatDate(report.change_from, wallet.language) }) }}</small></article>
        <article class="metric-card"><div class="metric-top"><span>{{ t('dashboard.totalAssets') }}</span><span class="metric-icon green"><Landmark :size="20" /></span></div><strong>{{ fmt(report.assets) }}</strong><small>{{ t('dashboard.investableAssets') }} · {{ fmt(report.investable_assets) }}</small></article>
        <article class="metric-card"><div class="metric-top"><span>{{ t('dashboard.totalLiabilities') }}</span><span class="metric-icon peach"><Layers3 :size="20" /></span></div><strong>{{ fmt(report.liabilities) }}</strong><small>{{ t('dashboard.asOf') }} · {{ formatDate(report.date, wallet.language) }}</small></article>
      </div>
      <div class="chart-grid">
        <article class="panel"><div class="panel-heading"><div><h2>{{ t('dashboard.wealthHistory') }}</h2><p>{{ t('analytics.historyCurrency', { currency: report.currency, granularity: t(`analytics.granularity_${historyGranularity}`) }) }}</p><p v-if="hasTrend && hasIncompleteHistory && !wallet.hidden">{{ t('dashboard.incompleteTrend') }}</p><p v-if="hasTrend && hasEstimatedHistory && !wallet.hidden">{{ t('dashboard.estimatedTrend') }}</p></div>
          <el-select v-model="trend" class="chart-select" fit-input-width :aria-label="t('dashboard.chartView')">
            <el-option value="balance" :label="t('dashboard.balances')" />
            <el-option value="ledgers" :label="t('dashboard.byLedger')" />
            <el-option value="cash" :label="t('dashboard.cashFlow')" />
          </el-select></div>
          <Chart v-if="hasTrend && !wallet.hidden" :option="trendOption" :transition-key="trendRange" :label="t('dashboard.wealthHistory')" />
          <div v-else class="chart-empty"><component :is="wallet.hidden ? EyeOff : LineChart" :size="30" :stroke-width="1.5" /><p>{{ wallet.hidden ? t('dashboard.amountsAreHidden') : t('dashboard.noHistoryForThisViewYet') }}</p></div>
        </article>
        <article class="panel allocation-panel"><div class="panel-heading"><div><h2>{{ t('dashboard.assetAllocation') }}</h2><p>{{ allocations.some(item => item.amount === null) ? t('dashboard.allocationIncomplete') : t('dashboard.allocationDescription') }}</p></div>
          <el-select v-model="dimension" class="chart-select" fit-input-width :aria-label="t('dashboard.allocationDimension')">
            <el-option v-for="(label, value) in allocationDimensions" :key="value" :value="value" :label="t(label)" />
          </el-select></div>
          <Chart v-if="!wallet.hidden && allocations.some(item => positive(item.amount))" class="donut" :option="pieOption" :label="t('dashboard.assetAllocation')" />
          <div v-else class="chart-empty donut-empty"><component :is="wallet.hidden ? EyeOff : Layers3" :size="28" :stroke-width="1.5" /><p>{{ wallet.hidden ? t('dashboard.amountsAreHidden') : t('dashboard.noValuedAssetsYet') }}</p></div>
          <ul v-if="allocations.length" class="allocation-list"><li v-for="(item, index) in allocations" :key="item.name"><i :style="{background: chartPalette.colors[index % chartPalette.colors.length]}"></i><span>{{ item.name }}</span><strong>{{ fmt(item.amount) }}</strong></li></ul>
        </article>
      </div>
      <article class="panel ledger-overview">
        <div class="panel-heading"><div><h2>{{ t('dashboard.ledgerBalances') }}</h2><p>{{ t('dashboard.ledgerBalancesDescription') }}</p></div><RouterLink class="button secondary compact" to="/ledgers">{{ t('dashboard.manageLedgers') }}<ArrowUpRight :size="15" /></RouterLink></div>
        <div v-if="!report.ledgers.length" class="empty"><Layers3 :size="30" :stroke-width="1.5" /><span>{{ t('dashboard.noLedgers') }}</span><RouterLink class="text-button" to="/ledgers">{{ t('common.goToLedgers') }}</RouterLink></div>
        <el-collapse v-else v-model="openLedgerIds" class="ledger-collapse">
          <el-collapse-item v-for="ledger in report.ledgers" :key="ledger.id" :name="ledger.id">
            <template #title>
              <span class="ledger-row">
                <LedgerIcon :icon="ledger.icon" :color="ledger.color" /><span class="ledger-row-name"><strong>{{ ledger.name }}</strong><small>{{ t('common.accountCount', ledger.accounts.length) }}</small></span>
                <span class="ledger-row-amount"><strong>{{ fmt(ledger.net_worth) }}</strong><small>{{ t('common.netWorth') }}</small></span>
              </span>
            </template>
            <div class="table-wrap">
              <table><thead><tr><th>{{ t('common.account') }}</th><th>{{ t('dashboard.originalBalance') }}</th><th>{{ t('common.converted') }}</th><th>{{ t('dashboard.snapshot') }}</th><th>{{ t('dashboard.rateSource') }}</th></tr></thead>
                <tbody><tr v-for="item in ledger.accounts" :key="item.id"><td><RouterLink :to="{ path: '/analytics', query: { account: item.id } }">{{ item.name }}</RouterLink></td><td>{{ fmt(item.original, item.currency) }}<small v-if="item.currency">{{ item.currency }}</small></td><td>{{ fmt(item.converted) }}</td><td>{{ formatDate(item.snapshot_date, wallet.language) }}<small>{{ enumLabel(item.status) }}</small></td><td><template v-if="item.rate_path.length"><div v-for="rate in item.rate_path" :key="rate.id">{{ rate.base_currency }}/{{ rate.quote_currency }} · {{ wallet.hidden ? '••••' : rate.rate }}<small>{{ formatDate(rate.rate_date, wallet.language) }} · {{ rate.source }}</small></div></template><span v-else>{{ item.issue === 'MISSING_RATE' ? enumLabel(item.issue) : '—' }}</span></td></tr></tbody>
              </table>
            </div>
          </el-collapse-item>
        </el-collapse>
      </article>
      <article class="panel">
        <div class="panel-heading"><div><h2>{{ t('dashboard.monthlyFinancialActivity') }}</h2><p>{{ formatDate(report.date, wallet.language, true) }} · {{ report.currency }}</p></div><RouterLink class="text-button" to="/finance">{{ t('dashboard.viewRecords') }}</RouterLink></div>
        <div class="mini-metrics">
          <div><small>{{ t('dashboard.recordedIncome') }}</small><strong>{{ fmt(report.recorded_income) }}</strong></div>
          <div><small>{{ t('dashboard.recordedExpense') }}</small><strong>{{ fmt(report.recorded_expense) }}</strong></div>
          <div><small>{{ t('dashboard.investmentPL') }}</small><strong>{{ fmt(report.recorded_investment_pl) }}</strong></div>
          <div><small>{{ t('dashboard.savingsRate') }}</small><strong>{{ pct(report.savings_rate) }}</strong></div>
          <div><small>{{ t('dashboard.estimatedExpense') }}</small><strong>{{ fmt(report.estimated_expense) }}</strong></div>
          <div><small>{{ t('dashboard.unexplainedDifference') }}</small><strong>{{ fmt(report.unexplained_difference) }}</strong></div>
        </div>
      </article>
    </template>
  </section>
</template>
