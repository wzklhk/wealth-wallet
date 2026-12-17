<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChartNoAxesCombined, Plus } from 'lucide-vue-next'
import {
  copyChart, allocationDimensions, availableIndicators, availableMetrics, chartTypes, indicatorLabels,
  type ChartSettings, type SavedChart,
} from '../analytics-charts'
import type { GridColumns } from '../grid-layout'
import type { Report } from '../types'
import SeriesStyles from './SeriesStyles.vue'
import AnalyticsChart from './AnalyticsChart.vue'
import GridLayoutPicker from './GridLayoutPicker.vue'

defineEmits<{ prepare: [metric: 'ledgers' | 'assets'] }>()
defineProps<{ report?: Report; loading: boolean; pending: boolean }>()
const charts = defineModel<SavedChart[]>('charts', { required: true })
const layout = defineModel<GridColumns>('layout', { required: true })
const { t } = useI18n()
const newChart = (): ChartSettings => ({
  title: '', type: 'line', metric: 'balance', dimension: 'account_type',
  indicators: availableIndicators('balance'), showLegend: true,
})
const draft = ref(newChart())
const editingId = ref<number>()
const addButton = ref<HTMLButtonElement>()
const open = ref(false)
const metrics = computed(() => availableMetrics(draft.value.type))
const indicators = computed(() => availableIndicators(draft.value.metric))
const missingIndicators = computed(() => indicators.value.length > 0 && draft.value.indicators.length === 0)

function edit(chart?: SavedChart) {
  editingId.value = chart?.id
  draft.value = chart ? copyChart(chart) : newChart()
  open.value = true
}

function syncMetric() {
  if (metrics.value.includes(draft.value.metric)) return
  draft.value.metric = metrics.value[0]
  selectDefaultIndicators()
}

function selectDefaultIndicators() {
  draft.value.indicators = availableIndicators(draft.value.metric)
}

function save() {
  if (missingIndicators.value) return
  const settings = { ...copyChart(draft.value), title: draft.value.title.trim() }
  const id = editingId.value
  if (id === undefined) {
    const nextId = charts.value.reduce((last, chart) => Math.max(last, chart.id), 0) + 1
    charts.value = [...charts.value, { ...settings, id: nextId }]
  } else {
    charts.value = charts.value.map(chart => chart.id === id ? { ...settings, id } : chart)
  }
  open.value = false
}

async function remove(id: number) {
  charts.value = charts.value.filter(chart => chart.id !== id)
  await nextTick()
  addButton.value?.focus()
}

function move(index: number, offset: number) {
  const target = index + offset
  if (target < 0 || target >= charts.value.length) return
  const reordered = [...charts.value]
  const [chart] = reordered.splice(index, 1)
  reordered.splice(target, 0, chart)
  charts.value = reordered
}
</script>

<template>
  <section :inert="pending" class="analytics-charts" aria-labelledby="analytics-charts-title">
    <header class="analytics-charts-heading">
      <div class="workspace-actions">
        <h2 id="analytics-charts-title">{{ t('analytics.customCharts') }}</h2>
        <button ref="addButton" type="button" class="button primary compact" @click="edit()">
          <Plus :size="17" aria-hidden="true" />{{ t('analytics.addChart') }}
        </button>
      </div>
      <GridLayoutPicker v-model="layout" :label="t('analytics.layout')" />
    </header>
    <div v-if="charts.length" class="layout-grid analytics-charts-grid" :data-columns="layout" :aria-busy="loading">
      <AnalyticsChart v-for="(chart, index) in charts" :key="chart.id" :settings="chart" :report="report"
        :loading="loading" :can-move-earlier="index > 0" :can-move-later="index < charts.length - 1"
        @edit="edit(chart)" @remove="remove(chart.id)" @move="move(index, $event)" />
    </div>
    <div v-else class="panel empty chart-workspace-empty">
      <ChartNoAxesCombined :size="34" :stroke-width="1.5" aria-hidden="true" />
      <p>{{ t('analytics.emptyWorkspace') }}</p>
    </div>
  </section>

  <el-dialog v-model="open" :title="t(editingId === undefined ? 'analytics.addChart' : 'analytics.editChart')"
    width="min(540px, 94vw)" class="analytics-editor" destroy-on-close
    :style="{ marginTop: '4dvh', maxHeight: '90dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }">
    <form id="analytics-chart-form" class="data-form" @submit.prevent="save">
      <label>{{ t('analytics.chartTitle') }}
        <input v-model="draft.title" maxlength="80" :placeholder="t(`analytics.${draft.metric}`)" />
      </label>
      <label>{{ t('analytics.chartType') }}
        <el-select v-model="draft.type" :aria-label="t('analytics.chartType')" @change="syncMetric">
          <el-option v-for="type in chartTypes" :key="type" :value="type" :label="t(`analytics.${type}`)" />
        </el-select>
      </label>
      <label>{{ t('analytics.chartData') }}
        <el-select v-model="draft.metric" :disabled="metrics.length === 1" :aria-label="t('analytics.chartData')"
          @change="selectDefaultIndicators">
          <el-option v-for="metric in metrics" :key="metric" :value="metric" :label="t(`analytics.${metric}`)" />
        </el-select>
      </label>
      <label v-if="indicators.length">{{ t('analytics.indicators') }}
        <el-select v-model="draft.indicators" multiple :aria-label="t('analytics.indicators')"
          :placeholder="t('analytics.chooseIndicators')">
          <el-option v-for="indicator in indicators" :key="indicator" :value="indicator" :label="t(indicatorLabels[indicator])" />
        </el-select>
      </label>
      <label v-if="draft.metric === 'assets'">{{ t('dashboard.allocationDimension') }}
        <el-select v-model="draft.dimension" :aria-label="t('dashboard.allocationDimension')">
          <el-option v-for="(label, dimension) in allocationDimensions" :key="dimension" :value="dimension" :label="t(label)" />
        </el-select>
      </label>
      <label v-if="draft.type !== 'treemap'" class="check-label">
        <input v-model="draft.showLegend" type="checkbox" />{{ t('analytics.showLegend') }}
      </label>
      <SeriesStyles v-if="open && ['line', 'area', 'share'].includes(draft.type)" v-model="draft"
        :report="report" :loading="loading" @prepare="$emit('prepare', $event)" />
    </form>
    <template #footer>
      <div class="chart-dialog-actions">
        <button type="button" class="button secondary" @click="open = false">{{ t('common.cancel') }}</button>
        <button type="submit" form="analytics-chart-form" class="button primary" :disabled="missingIndicators">{{ t(editingId === undefined ? 'analytics.addChart' : 'common.save') }}</button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
:global(.analytics-editor .el-dialog__body) { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 3px; }
:global(.analytics-editor .el-dialog__footer) { padding-bottom: env(safe-area-inset-bottom, 0px); }
.analytics-charts { margin-bottom: 16px; }
.analytics-charts-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
.workspace-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
.analytics-charts-grid { margin-top: 12px; }
.chart-workspace-empty { min-height: 240px; margin-top: 12px; border-style: dashed; }
.chart-dialog-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
</style>
