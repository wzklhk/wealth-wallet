<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowUpRight, CalendarDays, ChevronDown, CircleAlert, EyeOff, Landmark, Layers3, LineChart, Plus, Wallet } from 'lucide-vue-next'
import { api, errorMessage } from '../api'
import { balanceTrendAmount, type BalanceKey } from '../balance-trend'
import CurrencySelect from '../components/CurrencySelect.vue'
import { formatDate, localDate, money, percentage } from '../format'
import { enumLabel } from '../i18n'
import { useWallet } from '../store'
import type { Account, HistoricalBalance, Report } from '../types'
const Chart = defineAsyncComponent(() => import('../components/Chart.vue'))

const props = defineProps<{ analytics?: boolean }>()
const { t } = useI18n()
const wallet = useWallet()
const route = useRoute()
const defaultCurrency = computed(() => wallet.user?.base_currency || 'CNY')
const day = ref(localDate())
const start = ref('')
const ledgerIds = ref<number[]>(route.query.ledger ? [Number(route.query.ledger)] : [])
const accountId = ref<number | undefined>(route.query.account ? Number(route.query.account) : undefined)
const ledgerType = ref('')
const accountType = ref('')
const currency = ref('')
const accountTypes = ref<string[]>([])
const report = ref<Report>()
const error = ref('')
const busy = ref(false)
const trend = ref('balance')
const dimension = ref('account_type')
const openLedgerIds = ref<number[]>([])
const seenLedgers = new Set<number>()
const period = ref('6m')
let request = 0

function periodStart(value: string) {
  if (value === 'custom') return
  if (value === '6m') { start.value = ''; return }
  const [year, month] = day.value.split('-').map(Number)
  if (!year || !month) return
  start.value = localDate(new Date(year, month - Number(value.slice(0, -1)), 1))
}
watch([period, day], () => periodStart(period.value))
async function load() {
  if (!day.value) return
  const id = ++request
  busy.value = true
  error.value = ''
  try {
    const data = await api.get<Report>(props.analytics ? '/analytics' : '/dashboard', { params: {
      day: day.value, start: start.value || undefined, currency: currency.value || undefined,
      ledger_id: ledgerIds.value.length ? ledgerIds.value : undefined, account_id: accountId.value,
      ledger_type: ledgerType.value || undefined, account_type: accountType.value || undefined,
    } })
    if (id === request) report.value = data.data
  } catch (err) {
    if (id === request) { error.value = errorMessage(err); report.value = undefined }
  } finally { if (id === request) busy.value = false }
}
watch([day, start, ledgerIds, accountId, currency, ledgerType, accountType, defaultCurrency], load, { immediate: true })
watch(report, value => {
  for (const ledger of value?.ledgers || []) {
    if (!seenLedgers.has(ledger.id) && !ledger.is_hidden) openLedgerIds.value.push(ledger.id)
    seenLedgers.add(ledger.id)
  }
})
api.get<Account[]>('/accounts', { params: { include_archived: true } })
  .then(result => { accountTypes.value = [...new Set(result.data.map(item => item.type).filter(Boolean))].sort() })
  .catch(() => {})
const fmt = (value: string | null | undefined, code: string | null = report.value?.currency || defaultCurrency.value) =>
  money(value, code, wallet.language, wallet.hidden)
const pct = (value: string | null | undefined) => percentage(value, wallet.language, wallet.hidden)
const history = computed(() => report.value?.history || [])
const hasTrend = computed(() => {
  if (trend.value === 'cash') return history.value.some(point => point.recorded_income != null || point.recorded_expense != null)
  return history.value.some(point => point.ledgers.length > 0)
})
const hasIncompleteHistory = computed(() => trend.value !== 'cash' &&
  history.value.some(point => point.valued_account_count < point.account_count))
const chartPalette = computed(() => wallet.dark ? {
  colors: ['#ebc477', '#83c8aa', '#df8c75', '#87bcd5', '#cd9ec2', '#c4c79a', '#a4a5ae'],
  text: '#bdb09e', line: '#3b342a', surface: '#1a1815', area: '#ebc47724',
} : {
  colors: ['#996b1d', '#297b63', '#ae523e', '#356f98', '#925984', '#6e712f', '#646979'],
  text: '#685d4d', line: '#ded3c0', surface: '#fffcf5', area: '#996b1d20',
})
const chartTooltip = computed(() => ({
  renderMode: 'richText' as const, backgroundColor: chartPalette.value.surface, borderColor: chartPalette.value.line,
  textStyle: { color: chartPalette.value.text }, valueFormatter: (amount: number | string) => fmt(String(amount)),
}))
function balanceSeries(name: string, key: BalanceKey, points: (HistoricalBalance | undefined)[]) {
  return {
    name, type: 'line', showSymbol: true, lineStyle: { width: 2.4 },
    data: points.map(point => ({
      value: Number(balanceTrendAmount(point, key)),
      symbol: point?.[key] === null ? 'emptyCircle' : 'circle',
      symbolSize: point?.[key] === null ? 9 : 6,
    })),
    tooltip: {
      valueFormatter: (_amount: unknown, index: number) => {
        const point = points[index]
        const amount = fmt(balanceTrendAmount(point, key))
        if (point?.[key] !== null) return amount
        return t('dashboard.partialTrendValue', {
          amount, valued: point.valued_account_count, total: point.account_count,
        })
      },
    },
  }
}
const trendOption = computed(() => {
  const { colors, text, line, area } = chartPalette.value
  const points = history.value
  const series = trend.value === 'ledgers'
    ? [...new Map(points.flatMap(point => point.ledgers.map(item => [item.id, item.name] as const)))].map(([id, name]) =>
      balanceSeries(name, 'net_worth', points.map(point => point.ledgers.find(item => item.id === id))))
    : trend.value === 'cash'
      ? ([
        ['recorded_income', t('dashboard.income')], ['recorded_expense', t('dashboard.recordedExpense')],
      ] as const).map(([key, name]) => ({
        name, type: 'bar', data: points.map(point => point[key] === null ? null : Number(point[key])),
      }))
      : [
        { ...balanceSeries(t('common.netWorth'), 'net_worth', points), areaStyle: { color: area } },
        balanceSeries(t('common.assets'), 'assets', points),
        balanceSeries(t('common.liabilities'), 'liabilities', points),
      ]
  return {
    color: colors, legend: { bottom: 0, textStyle: { color: text }, itemWidth: 12, itemHeight: 8 },
    grid: { left: 9, right: 12, top: 22, bottom: 34, containLabel: true },
    tooltip: { ...chartTooltip.value, trigger: 'axis' },
    xAxis: { type: 'category', data: points.map(item => formatDate(item.date, wallet.language, true)), axisLabel: { color: text }, axisTick: { show: false }, axisLine: { lineStyle: { color: line } } },
    yAxis: { type: 'value', axisLabel: { color: text, formatter: (value: number) => new Intl.NumberFormat(wallet.language, { notation: 'compact', maximumFractionDigits: 1 }).format(value) }, splitLine: { lineStyle: { color: line, type: 'dashed' } } },
    series,
  }
})
const allocations = computed(() => (report.value?.allocations[dimension.value] || []).map(item =>
  ({ ...item, name: dimension.value === 'investable' ? enumLabel(item.name) : item.name || t('common.unclassified') })))
const pieOption = computed(() => {
  const { colors, surface } = chartPalette.value
  return {
    color: colors,
    tooltip: { ...chartTooltip.value, trigger: 'item' },
    series: [{ type: 'pie', radius: ['57%', '83%'], center: ['50%', '49%'],
      itemStyle: { borderRadius: 4, borderColor: surface, borderWidth: 3 },
      label: { show: false }, data: allocations.value.flatMap((item, index) => item.amount == null ? [] :
        [{ name: item.name, value: Number(item.amount), itemStyle: { color: colors[index % colors.length] } }]),
    }],
  }
})
function toggleLedger(id: number) {
  openLedgerIds.value = openLedgerIds.value.includes(id) ? openLedgerIds.value.filter(item => item !== id) : [...openLedgerIds.value, id]
}
</script>

<template>
  <section>
    <div class="page-heading">
      <div><h1>{{ analytics ? t('common.analytics') : t('dashboard.wealthOverview') }}</h1>
        <p>{{ analytics ? t('dashboard.analyticsDescription') : t('dashboard.overviewDescription') }}</p></div>
      <RouterLink class="button primary" to="/snapshots"><Plus :size="18" />{{ t('common.updateBalances') }}</RouterLink>
    </div>
    <div class="filter-bar">
      <label class="filter-label"><CalendarDays :size="16" /><input v-model="day" type="date" :max="localDate()" :aria-label="t('dashboard.valuationDate')" /></label>
      <label class="filter-label">{{ t('dashboard.range') }}<select v-model="period">
        <option value="6m">{{ t('dashboard.months', { count: 6 }) }}</option><option value="12m">{{ t('dashboard.months', { count: 12 }) }}</option><option value="36m">{{ t('dashboard.months', { count: 36 }) }}</option><option value="custom">{{ t('dashboard.custom') }}</option>
      </select></label>
      <label v-if="period === 'custom'" class="filter-label">{{ t('dashboard.from') }}<input v-model="start" type="date" :max="day" /></label>
      <el-select v-model="ledgerIds" multiple collapse-tags :placeholder="t('dashboard.includedLedgers')" class="filter-select" :aria-label="t('common.ledgers')">
        <el-option v-for="ledger in wallet.ledgers" :key="ledger.id" :label="ledger.name" :value="ledger.id" />
      </el-select>
      <select v-model="ledgerType" class="filter-input" :aria-label="t('common.ledgerType')">
        <option value="">{{ t('dashboard.allLedgerTypes') }}</option>
        <option v-for="type in [...new Set(wallet.ledgers.map(row => row.type).filter(Boolean))]" :key="type">{{ type }}</option>
      </select>
      <select v-model="accountType" class="filter-input" :aria-label="t('common.accountType')">
        <option value="">{{ t('dashboard.allAccountTypes') }}</option>
        <option v-for="type in accountTypes" :key="type">{{ type }}</option>
      </select>
      <label class="filter-label">{{ t('common.currency') }}<CurrencySelect v-model="currency" :label="t('common.currency')"
        :placeholder="report?.currency || defaultCurrency" compact clearable /></label>
      <button v-if="accountId" class="button subtle compact" @click="accountId = undefined">{{ t('dashboard.clearAccountFilter') }}</button>
    </div>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <div v-if="!report && busy" class="panel empty"><span class="spinner"></span>{{ t('dashboard.loadingBalances') }}</div>
    <template v-if="report">
      <div v-if="report.issues.length || report.missing_rates.length" class="notice warning">
        <CircleAlert :size="18" /><details><summary>{{ t('dashboard.incompleteValues') }} · {{ report.issues.length + report.missing_rates.length }}</summary>
          <ul>
            <li v-for="item in report.issues" :key="item.account_id">{{ item.account }} · {{ enumLabel(item.issue) }}<span v-if="item.issue === 'MISSING_RATE'"> · {{ item.currency }} → {{ item.target_currency }}</span> · {{ formatDate(item.date, wallet.language) }}</li>
            <li v-for="item in report.missing_rates" :key="'record' + item.record_id">{{ t('dashboard.financialRecord') }} #{{ item.record_id }} · {{ item.currency }} → {{ item.target_currency }} · {{ formatDate(item.date, wallet.language) }}</li>
          </ul>
        </details>
      </div>
      <div class="summary-grid" :aria-busy="busy">
        <article class="metric-card metric-primary"><div class="metric-top"><span>{{ t('common.netWorth') }}</span><span class="metric-icon"><Wallet :size="20" /></span></div><strong>{{ fmt(report.net_worth) }}</strong><small><ArrowUpRight :size="15" />{{ fmt(report.net_worth_change) }} · {{ t('dashboard.changeSince', { date: formatDate(report.change_from, wallet.language) }) }}</small></article>
        <article class="metric-card"><div class="metric-top"><span>{{ t('dashboard.totalAssets') }}</span><span class="metric-icon green"><Landmark :size="20" /></span></div><strong>{{ fmt(report.assets) }}</strong><small>{{ t('dashboard.investableAssets') }} · {{ fmt(report.investable_assets) }}</small></article>
        <article class="metric-card"><div class="metric-top"><span>{{ t('dashboard.totalLiabilities') }}</span><span class="metric-icon peach"><Layers3 :size="20" /></span></div><strong>{{ fmt(report.liabilities) }}</strong><small>{{ t('dashboard.asOf') }} · {{ formatDate(report.date, wallet.language) }}</small></article>
      </div>
      <div class="chart-grid">
        <article class="panel"><div class="panel-heading"><div><h2>{{ t('dashboard.wealthHistory') }}</h2><p>{{ t('dashboard.monthlyCurrency', { currency: report.currency }) }}</p><p v-if="hasTrend && hasIncompleteHistory && !wallet.hidden">{{ t('dashboard.incompleteTrend') }}</p></div>
          <select v-model="trend" class="filter-input" :aria-label="t('dashboard.chartView')"><option value="balance">{{ t('dashboard.balances') }}</option><option value="ledgers">{{ t('dashboard.byLedger') }}</option><option value="cash">{{ t('dashboard.cashFlow') }}</option></select></div>
          <Chart v-if="hasTrend && !wallet.hidden" :option="trendOption" :label="t('dashboard.monthlyWealthHistory')" />
          <div v-else class="chart-empty"><component :is="wallet.hidden ? EyeOff : LineChart" :size="30" :stroke-width="1.5" /><p>{{ wallet.hidden ? t('dashboard.amountsAreHidden') : t('dashboard.noHistoryForThisViewYet') }}</p></div>
        </article>
        <article class="panel allocation-panel"><div class="panel-heading"><div><h2>{{ t('dashboard.assetAllocation') }}</h2><p>{{ allocations.some(item => item.amount === null) ? t('dashboard.allocationIncomplete') : t('dashboard.allocationDescription') }}</p></div>
          <select v-model="dimension" class="filter-input" :aria-label="t('dashboard.allocationDimension')">
            <option value="account_type">{{ t('common.accountType') }}</option><option value="ledger">{{ t('common.ledger') }}</option><option value="ledger_type">{{ t('common.ledgerType') }}</option><option value="account">{{ t('common.account') }}</option><option value="currency">{{ t('common.currency') }}</option><option value="institution">{{ t('dashboard.institution') }}</option><option value="investable">{{ t('dashboard.investable') }}</option>
          </select></div>
          <Chart v-if="!wallet.hidden && allocations.some(item => Number(item.amount) > 0)" class="donut" :option="pieOption" :label="t('dashboard.assetAllocation')" />
          <div v-else class="chart-empty donut-empty"><component :is="wallet.hidden ? EyeOff : Layers3" :size="28" :stroke-width="1.5" /><p>{{ wallet.hidden ? t('dashboard.amountsAreHidden') : t('dashboard.noValuedAssetsYet') }}</p></div>
          <ul v-if="allocations.length" class="allocation-list"><li v-for="(item, index) in allocations" :key="item.name"><i :style="{background: chartPalette.colors[index % chartPalette.colors.length]}"></i><span>{{ item.name }}</span><strong>{{ fmt(item.amount) }}</strong></li></ul>
        </article>
      </div>
      <article class="panel ledger-overview">
        <div class="panel-heading"><div><h2>{{ t('dashboard.ledgerBalances') }}</h2><p>{{ t('dashboard.ledgerBalancesDescription') }}</p></div><RouterLink class="button secondary compact" to="/ledgers">{{ t('dashboard.manageLedgers') }}<ArrowUpRight :size="15" /></RouterLink></div>
        <div v-if="!report.ledgers.length" class="empty"><Layers3 :size="30" :stroke-width="1.5" /><span>{{ t('dashboard.noLedgers') }}</span><RouterLink class="text-button" to="/ledgers">{{ t('common.goToLedgers') }}</RouterLink></div>
        <div v-for="ledger in report.ledgers" :key="ledger.id" class="ledger-group">
          <button class="ledger-row" :aria-expanded="openLedgerIds.includes(ledger.id)" @click="toggleLedger(ledger.id)">
            <span class="ledger-icon" :style="{color: ledger.color}"><Layers3 :size="19" /></span><span class="ledger-row-name"><strong>{{ ledger.name }}</strong><small>{{ t('common.accountCount', ledger.accounts.length) }}</small></span>
            <span class="ledger-row-amount"><strong>{{ fmt(ledger.net_worth) }}</strong><small>{{ t('common.netWorth') }}</small></span><ChevronDown :size="17" :class="{ rotated: openLedgerIds.includes(ledger.id) }" />
          </button>
          <div v-if="openLedgerIds.includes(ledger.id)" class="table-wrap nested-table">
            <table><thead><tr><th>{{ t('common.account') }}</th><th>{{ t('dashboard.originalBalance') }}</th><th>{{ t('common.converted') }}</th><th>{{ t('dashboard.snapshot') }}</th><th>{{ t('dashboard.rateSource') }}</th></tr></thead>
              <tbody><tr v-for="item in ledger.accounts" :key="item.id"><td><RouterLink :to="{ path: '/analytics', query: { account: item.id } }">{{ item.name }}</RouterLink></td><td>{{ fmt(item.original, item.currency) }}<small v-if="item.currency">{{ item.currency }}</small></td><td>{{ fmt(item.converted) }}</td><td>{{ formatDate(item.snapshot_date, wallet.language) }}<small>{{ enumLabel(item.status) }}</small></td><td><template v-if="item.rate_path.length"><div v-for="rate in item.rate_path" :key="rate.id">{{ rate.base_currency }}/{{ rate.quote_currency }} · {{ wallet.hidden ? '••••' : rate.rate }}<small>{{ formatDate(rate.rate_date, wallet.language) }} · {{ rate.source }}</small></div></template><span v-else>{{ item.issue === 'MISSING_RATE' ? enumLabel(item.issue) : '—' }}</span></td></tr></tbody>
            </table>
          </div>
        </div>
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
      <article v-if="analytics" class="panel">
        <div class="panel-heading"><div><h2>{{ t('dashboard.historicalComparison') }}</h2><p>{{ t('dashboard.netWorthGrowth') }} · {{ pct(report.growth_rate) }}</p></div></div>
        <div class="table-wrap"><table><thead><tr><th>{{ t('common.date') }}</th><th>{{ t('common.assets') }}</th><th>{{ t('common.liabilities') }}</th><th>{{ t('common.netWorth') }}</th><th>{{ t('dashboard.income') }}</th><th>{{ t('dashboard.expense') }}</th></tr></thead>
          <tbody><tr v-for="point in report.history" :key="point.date"><td>{{ formatDate(point.date, wallet.language) }}</td><td>{{ fmt(point.assets) }}</td><td>{{ fmt(point.liabilities) }}</td><td>{{ fmt(point.net_worth) }}</td><td>{{ fmt(point.recorded_income) }}</td><td>{{ fmt(point.recorded_expense) }}</td></tr></tbody></table></div>
      </article>
    </template>
  </section>
</template>
