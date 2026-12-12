<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { BookmarkCheck, BookmarkPlus } from 'lucide-vue-next'
import { isSnapshotChart, readChartWorkspace, type ChartWorkspace } from '../analytics-charts'
import { analyticsQueryFromRoute, analyticsQueryParams, analyticsRangeError, snapshotAnalyticsQuery } from '../analytics-query'
import {
  copyAnalyticsSetup, hasTemplateName, readAnalyticsTemplates, replaceAnalyticsTemplate, templateNameLimit, type AnalyticsTemplate,
} from '../analytics-templates'
import { api, errorMessage } from '../api'
import AnalyticsCharts from '../components/AnalyticsCharts.vue'
import AnalyticsQueryPanel from '../components/AnalyticsQueryPanel.vue'
import AnalyticsTemplateSidebar from '../components/AnalyticsTemplateSidebar.vue'
import { confirm } from '../confirm'
import { useWallet } from '../store'
import type { Report } from '../types'

const { t } = useI18n()
const route = useRoute()
const wallet = useWallet()
const defaultCurrency = computed(() => wallet.user?.base_currency || 'CNY')
const draft = ref(analyticsQueryFromRoute(route.query))
const applied = shallowRef(snapshotAnalyticsQuery(draft.value))
const queryValidation = computed(() => analyticsRangeError(draft.value))
const expanded = ref(false)
const report = shallowRef<Report>()
const loading = ref(false)
const error = ref('')
const storageKey = computed(() => wallet.user ? `wealth-analytics-charts:${wallet.user.id}` : '')
const templatesKey = computed(() => wallet.user ? `wealth-analytics-templates:${wallet.user.id}` : '')
const workspace = shallowRef<ChartWorkspace>(readChartWorkspace(null))
const templates = shallowRef<AnalyticsTemplate[]>([])
const activeTemplateName = ref('')
const templateDialogOpen = ref(false)
const overwriteTemplate = ref(false)
const templateName = ref('')
const targetTemplate = ref('')
const templateError = ref('')
const hasCharts = computed(() => workspace.value.charts.length > 0)
const allocationHistory = computed(() =>
  workspace.value.charts.some(chart => chart.metric === 'assets' && !isSnapshotChart(chart.type)))

watch(storageKey, key => {
  try { workspace.value = readChartWorkspace(key ? localStorage.getItem(key) : null) }
  catch { workspace.value = readChartWorkspace(null) }
}, { immediate: true })
watch(templatesKey, key => {
  templateDialogOpen.value = false
  activeTemplateName.value = ''
  try { templates.value = key ? readAnalyticsTemplates(localStorage.getItem(key)) : [] }
  catch { templates.value = [] }
}, { immediate: true })

function saveWorkspace(next: ChartWorkspace) {
  workspace.value = next
  activeTemplateName.value = ''
  try {
    if (storageKey.value) localStorage.setItem(storageKey.value, JSON.stringify(next))
  } catch { /* Settings remain available for the current visit. */ }
}

function applyQuery() {
  if (queryValidation.value) return false
  applied.value = snapshotAnalyticsQuery(draft.value)
  activeTemplateName.value = ''
  expanded.value = false
  return true
}

function openTemplateDialog(overwrite: boolean) {
  overwriteTemplate.value = overwrite
  templateName.value = ''
  targetTemplate.value = ''
  templateError.value = ''
  templateDialogOpen.value = true
}

function saveTemplate() {
  const overwrite = overwriteTemplate.value
  const name = overwrite ? targetTemplate.value : templateName.value.trim()
  const key = templatesKey.value
  if (!key || !name || name.length > templateNameLimit) return
  if (queryValidation.value) {
    templateError.value = t(queryValidation.value.key, queryValidation.value.params)
    expanded.value = true
    return
  }
  const query = snapshotAnalyticsQuery(draft.value)
  try {
    const saved = readAnalyticsTemplates(localStorage.getItem(key))
    if (!overwrite && hasTemplateName(saved, name)) {
      templates.value = saved
      templateError.value = t('analytics.templateNameTaken')
      return
    }
    const snapshot = { name, ...copyAnalyticsSetup(query, workspace.value) }
    const next = overwrite ? replaceAnalyticsTemplate(saved, snapshot) : [...saved, snapshot]
    if (!next) {
      templates.value = saved
      targetTemplate.value = ''
      templateError.value = t('analytics.templateUnavailable')
      return
    }
    localStorage.setItem(key, JSON.stringify(next))
    templates.value = next
  } catch {
    templateError.value = t('analytics.templateSaveFailed')
    return
  }
  templateDialogOpen.value = false
  if (JSON.stringify(analyticsQueryParams(query)) === JSON.stringify(analyticsQueryParams(applied.value))) {
    activeTemplateName.value = name
  } else if (activeTemplateName.value === name) activeTemplateName.value = ''
  ElMessage.success(t(overwrite ? 'analytics.templateUpdated' : 'analytics.templateSaved'))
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
    const saved = readAnalyticsTemplates(localStorage.getItem(key))
    const next = saved.filter(template => template.name !== name)
    if (next.length < saved.length) localStorage.setItem(key, JSON.stringify(next))
    templates.value = next
    if (activeTemplateName.value === name) activeTemplateName.value = ''
    if (targetTemplate.value === name) targetTemplate.value = ''
    ElMessage.success(t('analytics.templateDeleted'))
  } catch {
    ElMessage.error(t('analytics.templateDeleteFailed'))
  }
}

watch([() => route.query.ledger, () => route.query.account], () => {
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
    const { data } = await api.get<Report>('/analytics', { signal: controller.signal, params: {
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
          <button type="button" class="button secondary compact" @click="openTemplateDialog(false)">
            <BookmarkPlus :size="16" aria-hidden="true" />{{ t('analytics.saveAsTemplate') }}
          </button>
          <button type="button" class="button secondary compact" :disabled="templates.length === 0" @click="openTemplateDialog(true)">
            <BookmarkCheck :size="16" aria-hidden="true" />{{ t('analytics.saveToTemplate') }}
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

    <el-dialog v-model="templateDialogOpen"
      :title="t(overwriteTemplate ? 'analytics.saveToTemplate' : 'analytics.saveAsTemplate')" width="min(460px, 94vw)">
      <form class="data-form" @submit.prevent="saveTemplate">
        <p class="muted">{{ t(overwriteTemplate ? 'analytics.templateOverwriteContents' : 'analytics.templateContents') }}</p>
        <label v-if="overwriteTemplate">{{ t('analytics.targetTemplate') }}
          <el-select v-model="targetTemplate" :aria-label="t('analytics.targetTemplate')"
            :placeholder="t('analytics.selectTemplate')" filterable @change="templateError = ''">
            <el-option v-for="template in templates" :key="template.name" :label="template.name" :value="template.name" />
          </el-select>
        </label>
        <label v-else>{{ t('analytics.templateName') }}
          <input v-model="templateName" :maxlength="templateNameLimit" required @input="templateError = ''" />
        </label>
        <p v-if="templateError" class="notice error" role="alert">{{ templateError }}</p>
        <div class="query-actions">
          <button type="button" class="button secondary" @click="templateDialogOpen = false">{{ t('common.cancel') }}</button>
          <button type="submit" class="button primary" :disabled="overwriteTemplate ? !targetTemplate : !templateName.trim()">
            {{ t(overwriteTemplate ? 'analytics.overwriteTemplate' : 'common.save') }}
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
