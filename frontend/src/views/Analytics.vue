<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { BookmarkCheck, BookmarkPlus } from 'lucide-vue-next'
import { isSnapshotChart, readChartWorkspace, type ChartWorkspace } from '../analytics-charts'
import { analyticsQueryFromRoute, analyticsQueryParams, analyticsRangeError, snapshotAnalyticsQuery } from '../analytics-query'
import {
  copyAnalyticsSetup, readAnalyticsTemplates, saveAnalyticsTemplate, templateNameLimit, type AnalyticsTemplate,
} from '../analytics-templates'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
import AnalyticsCharts from '../components/AnalyticsCharts.vue'
import AnalyticsQueryPanel from '../components/AnalyticsQueryPanel.vue'
import AnalyticsTemplateSidebar from '../components/AnalyticsTemplateSidebar.vue'
import { confirm } from '../confirm'
import { useWallet } from '../store'
import type { Report } from '../types'

const { t } = useI18n()
const route = useRoute()
const wallet = useWallet()
const defaultCurrency = computed(() => wallet.baseCurrency)
const draft = ref(analyticsQueryFromRoute(route.query))
const applied = shallowRef(snapshotAnalyticsQuery(draft.value))
const queryValidation = computed(() => analyticsRangeError(draft.value))
const expanded = ref(false)
const report = shallowRef<Report>()
const loading = ref(false)
const error = ref('')
const preferences = wallet.capabilities.sessionTemplates ? {
  getItem: (key: string) => wallet.filePreferences.get(key) ?? null,
  setItem: (key: string, value: string) => wallet.filePreferences.set(key, value),
} : localStorage
const storageKey = computed(() => wallet.user ? `wealth-analytics-charts:${wallet.user.id}` : 'excel-charts')
const templatesKey = computed(() => wallet.user ? `wealth-analytics-templates:${wallet.user.id}` : 'excel-templates')
const workspace = shallowRef<ChartWorkspace>(readChartWorkspace(null))
const templates = shallowRef<AnalyticsTemplate[]>([])
const activeTemplateName = ref('')
const templateDialogOpen = ref(false)
const templateName = ref('')
const templateError = ref('')
const hasCharts = computed(() => workspace.value.charts.length > 0)
const allocationHistory = computed(() =>
  workspace.value.charts.some(chart => chart.metric === 'assets' && !isSnapshotChart(chart.type)))

watch(storageKey, key => {
  try { workspace.value = readChartWorkspace(key ? preferences.getItem(key) : null) }
  catch { workspace.value = readChartWorkspace(null) }
}, { immediate: true })
watch(templatesKey, key => {
  templateDialogOpen.value = false
  activeTemplateName.value = ''
  try { templates.value = key ? readAnalyticsTemplates(preferences.getItem(key)) : [] }
  catch { templates.value = [] }
}, { immediate: true })

function saveWorkspace(next: ChartWorkspace) {
  workspace.value = next
  try {
    if (storageKey.value) preferences.setItem(storageKey.value, JSON.stringify(next))
  } catch { /* Settings remain available for the current visit. */ }
}

function applyQuery() {
  if (queryValidation.value) return false
  applied.value = snapshotAnalyticsQuery(draft.value)
  expanded.value = false
  return true
}

function openTemplateDialog() {
  templateName.value = ''
  templateError.value = ''
  templateDialogOpen.value = true
}

function saveTemplate(mode: 'current' | 'new') {
  const name = mode === 'current' ? activeTemplateName.value : templateName.value.trim()
  const key = templatesKey.value
  if (!key || !name || name.length > templateNameLimit) return
  function showError(message: string) {
    if (mode === 'new') templateError.value = message
    else ElMessage.error(message)
  }
  if (queryValidation.value) {
    showError(t(queryValidation.value.key, queryValidation.value.params))
    expanded.value = true
    return
  }
  const query = snapshotAnalyticsQuery(draft.value)
  try {
    const saved = readAnalyticsTemplates(preferences.getItem(key))
    const snapshot = { name, ...copyAnalyticsSetup(query, workspace.value) }
    const result = saveAnalyticsTemplate(saved, snapshot, mode)
    if ('error' in result) {
      templates.value = saved
      if (!saved.some(item => item.name === activeTemplateName.value)) activeTemplateName.value = ''
      showError(t(result.error))
      return
    }
    preferences.setItem(key, JSON.stringify(result.templates))
    templates.value = result.templates
  } catch {
    showError(t('analytics.templateSaveFailed'))
    return
  }
  templateDialogOpen.value = false
  activeTemplateName.value = name
  ElMessage.success(t(mode === 'current' ? 'analytics.templateUpdated' : 'analytics.templateSaved'))
}

function restoreTemplate(name: string) {
  const template = templates.value.find(item => item.name === name)
  if (!template) return
  const saved = copyAnalyticsSetup(template.query, template.workspace)
  draft.value = saved.query
  if (!applyQuery()) {
    expanded.value = true
    return
  }
  saveWorkspace(saved.workspace)
  activeTemplateName.value = name
  ElMessage.success(t('analytics.templateRestored'))
}

async function removeTemplate(name: string) {
  const key = templatesKey.value
  if (!key) return
  try { await confirm(t('analytics.confirmDeleteTemplate', { name }), t('common.delete')) }
  catch { return }
  if (templatesKey.value !== key) return

  try {
    const saved = readAnalyticsTemplates(preferences.getItem(key))
    const next = saved.filter(template => template.name !== name)
    if (next.length < saved.length) preferences.setItem(key, JSON.stringify(next))
    templates.value = next
    if (activeTemplateName.value === name) activeTemplateName.value = ''
    ElMessage.success(t('analytics.templateDeleted'))
  } catch {
    ElMessage.error(t('analytics.templateDeleteFailed'))
  }
}

watch([() => route.query.ledger, () => route.query.account], () => {
  activeTemplateName.value = ''
  draft.value = analyticsQueryFromRoute(route.query)
  applyQuery()
})
watch([applied, hasCharts, allocationHistory, defaultCurrency], async ([query, hasCharts, includeHistory], _, onCleanup) => {
  error.value = ''
  if (!hasCharts) {
    report.value = undefined
    loading.value = false
    return
  }
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  loading.value = true
  try {
    const { data } = await service.analytics<Report>({ signal: controller.signal, params: {
      ...analyticsQueryParams(query),
      include_allocation_history: includeHistory || undefined,
    } })
    if (!controller.signal.aborted) report.value = data
  } catch (err) {
    if (!controller.signal.aborted) {
      report.value = undefined
      error.value = errorMessage(err)
    }
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}, { immediate: true })
</script>

<template>
  <section>
    <AnalyticsTemplateSidebar :templates="templates" :active-name="activeTemplateName"
      @select="restoreTemplate" @remove="removeTemplate">
      <header class="analytics-heading">
        <h1>{{ activeTemplateName || t('common.analytics') }}</h1>
        <div class="template-actions">
          <el-select class="template-picker" size="default" :model-value="undefined" :disabled="templates.length === 0"
            :aria-label="t('analytics.selectTemplate')" :placeholder="t('analytics.selectTemplate')" filterable
            @change="restoreTemplate">
            <el-option v-for="template in templates" :key="template.name" :label="template.name" :value="template.name" />
          </el-select>
          <button type="button" class="button secondary compact" :disabled="!activeTemplateName" @click="saveTemplate('current')">
            <BookmarkCheck :size="16" aria-hidden="true" />{{ t('analytics.saveTemplate') }}
          </button>
          <button type="button" class="button secondary compact" :title="t('analytics.newTemplate')" @click="openTemplateDialog">
            <BookmarkPlus :size="16" aria-hidden="true" />{{ t('analytics.saveToTemplate') }}
          </button>
        </div>
      </header>

      <AnalyticsQueryPanel v-model="draft" v-model:expanded="expanded" :applied="applied"
        :report-currency="report?.currency" @apply="applyQuery" />

      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
      <AnalyticsCharts :charts="workspace.charts" :layout="workspace.layout" :report="report" :loading="loading"
        @update:charts="saveWorkspace({ ...workspace, charts: $event })"
        @update:layout="saveWorkspace({ ...workspace, layout: $event })" />
    </AnalyticsTemplateSidebar>

    <el-dialog v-model="templateDialogOpen" :title="t('analytics.newTemplate')" width="min(460px, 94vw)">
      <form class="data-form" @submit.prevent="saveTemplate('new')">
        <p class="muted">{{ t(wallet.capabilities.sessionTemplates ? 'excel.templates' : 'analytics.templateContents') }}</p>
        <label>{{ t('analytics.templateName') }}
          <input v-model="templateName" :maxlength="templateNameLimit" required @input="templateError = ''" />
        </label>
        <p v-if="templateError" class="notice error" role="alert">{{ templateError }}</p>
        <div class="query-actions">
          <button type="button" class="button secondary" @click="templateDialogOpen = false">{{ t('common.cancel') }}</button>
          <button type="submit" class="button primary" :disabled="!templateName.trim()">
            {{ t('common.save') }}
          </button>
        </div>
      </form>
    </el-dialog>
  </section>
</template>

<style scoped>
.analytics-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 9px 16px; margin-bottom: 12px; }
.analytics-heading h1 { font-size: clamp(18px, 2vw, 23px); letter-spacing: -.02em; }
.template-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.template-picker { width: min(176px, 100%); }
.query-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
@media (max-width: 560px) {
  .template-actions { width: 100%; }
  .template-picker { flex: 1 1 100%; }
}
</style>
