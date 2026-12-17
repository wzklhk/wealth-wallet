<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import { ElInputNumber } from 'element-plus'
import 'element-plus/es/components/input-number/style/css'
import { useI18n } from 'vue-i18n'
import { chartSeries, lineTypes, modes, seriesColor, seriesStyle, symbols, type ChartSettings, type SeriesStyle } from '../analytics-charts'
import { chartPalette } from '../chart-palette'
import { enumLabel } from '../i18n'
import { useWallet } from '../store'
import type { Report } from '../types'

const props = defineProps<{ report?: Report; loading: boolean }>()
const chart = defineModel<ChartSettings>({ required: true })
const emit = defineEmits<{ prepare: [metric: 'ledgers' | 'assets'] }>()
const { t } = useI18n()
const wallet = useWallet()
const expanded = ref(false)
const opened = ref<string[]>([])
const search = ref('')
const icons = { circle: '●', emptyCircle: '○', rect: '■', diamond: '◆', triangle: '▲' }
const modeLabels = { all: 'analytics.styleAll', auto: 'analytics.styleAuto', none: 'analytics.styleNone' }
watchEffect(() => {
  const metric = chart.value.metric
  if (expanded.value && (metric === 'assets' || metric === 'ledgers')) emit('prepare', metric)
})
const series = computed(() => expanded.value ? chartSeries(chart.value, props.report, t,
  name => chart.value.dimension === 'investable' ? enumLabel(name) : name || t('common.unclassified'))
  .filter(item => item.key)
  .map(({ key, name, values }) => ({ key, name, single: values.filter(v => v !== null).length === 1 })) : [])
const visible = computed(() => series.value.filter(s => s.name.toLowerCase().includes(search.value.trim().toLowerCase()))
  .map(s => ({ ...s, style: seriesStyle(chart.value, s.key, s.single),
    autoColor: seriesColor(s.key, chartPalette(wallet.dark).colors) })))

function change(key: string, patch?: Partial<SeriesStyle>) {
  const styles = chart.value.seriesStyles ??= {}
  if (patch) styles[key] = { ...styles[key], ...patch }
  else delete styles[key]
}
</script>

<template>
  <details class="styles" @toggle="expanded = ($event.target as HTMLDetailsElement).open">
    <summary>{{ t('analytics.seriesStyles') }}</summary>
    <template v-if="expanded">
      <input v-if="series.length > 5 || search" v-model="search" type="search" :placeholder="t('analytics.searchSeries')"
        :aria-label="t('analytics.searchSeries')" @keydown.enter.prevent />
      <p v-if="loading" role="status">{{ t('dashboard.loadingBalances') }}</p>
      <p v-else-if="!visible.length">{{ t('analytics.noSeries') }}</p>
      <el-collapse v-model="opened">
        <el-collapse-item v-for="{ key, name, style, autoColor } in visible" :key="key" :name="key">
          <template #title><span class="dot" :style="{ background: style.color ?? autoColor }"></span>{{ name }}</template>
          <div v-if="opened.includes(key)" class="fields">
            <label>{{ t('analytics.symbolMode') }}
              <el-select :model-value="style.symbolMode" @change="change(key, { symbolMode: $event })">
                <el-option v-for="mode in modes" :key="mode" :value="mode" :label="t(modeLabels[mode])" />
              </el-select>
            </label>
            <label>{{ t('analytics.symbol') }}
              <el-select :model-value="style.symbol" :disabled="style.symbolMode === 'none'" @change="change(key, { symbol: $event })">
                <el-option v-for="shape in symbols" :key="shape" :value="shape" :label="icons[shape] + '  ' + t('analytics.' + shape)" />
              </el-select>
            </label>
            <label v-for="field in (['symbolSize', 'lineWidth'] as const)" :key="field">{{ t('analytics.' + field) }}
              <el-input-number :model-value="style[field]" :min="field === 'symbolSize' ? 2 : 1"
                :max="field === 'symbolSize' ? 12 : 5" :precision="0" controls-position="right"
                :disabled="field === 'symbolSize' && style.symbolMode === 'none'"
                @change="change(key, { [field]: $event })" />
            </label>
            <label>{{ t('analytics.lineType') }}
              <el-select :model-value="style.lineType" @change="change(key, { lineType: $event })">
                <el-option v-for="type in lineTypes" :key="type" :value="type" :label="t('analytics.' + type)" />
              </el-select>
            </label>
            <div>
              <label class="check-label"><input type="checkbox" :checked="!!style.color"
                @change="change(key, { color: style.color ? undefined : autoColor })" />{{ t('analytics.customColor') }}</label>
              <input type="color" :value="style.color ?? autoColor" :disabled="!style.color" :aria-label="t('analytics.customColor')"
                @input="change(key, { color: ($event.target as HTMLInputElement).value })" />
            </div>
            <label v-for="field in (['smooth', 'showLabel'] as const)" :key="field" class="check-label">
              <input type="checkbox" :checked="style[field]" @change="change(key, { [field]: !style[field] })" />{{ t('analytics.' + field) }}
            </label>
          </div>
          <button type="button" class="button secondary compact" @click="change(key)">{{ t('analytics.resetStyle') }}</button>
        </el-collapse-item>
      </el-collapse>
      <button type="button" class="button secondary compact" @click="chart.seriesStyles = {}">{{ t('analytics.resetStyles') }}</button>
    </template>
  </details>
</template>

<style scoped>
summary { font-weight: 650; cursor: pointer; padding-block: 8px; }
.styles { min-width: 0; }
.el-collapse { margin-block: 8px; }
.styles :deep(.el-collapse-item__header) { height: auto; min-height: 44px; line-height: 1.4; overflow-wrap: anywhere; text-align: left; }
.dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; margin-right: 8px; }
.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 175px), 1fr)); gap: 10px; margin: 4px 2px 12px; }
.fields > *, .fields .el-input-number { min-width: 0; width: 100%; }
</style>
