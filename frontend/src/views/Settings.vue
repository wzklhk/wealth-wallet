<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { defineAsyncComponent, computed, reactive, ref, shallowRef, watch } from 'vue'
import { ArrowDownUp, DatabaseBackup, Download, FolderOpen, Pencil, Plus, Upload } from 'lucide-vue-next'
import { ElMessage } from 'element-plus'
import { confirm } from '../confirm'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
import CurrencySelect from '../components/CurrencySelect.vue'
import AccountProfile from '../components/AccountProfile.vue'
import UserManagement from '../components/UserManagement.vue'
import { translateImportError } from '../api-errors'
import { formatDate, localDate } from '../format'
import { importSheetLabel } from '../i18n'
import { useWallet } from '../store'
import type { Rate } from '../types'

interface ImportResult {
  preview: boolean; saved: boolean; counts: Record<string,{created:number; existing:number}>
  errors: Array<{sheet:string; row:number; column?:string; message:string}>
}
const { t } = useI18n()
const wallet = useWallet()
const tab = ref(wallet.capabilities.files ? 'rates' : 'accounts')
const accountTab = ref<'profile' | 'users'>('profile')
const tabs = computed(() => [
  ['accounts',t('settings.users')],['rates',t('settings.exchangeRates')],
  ['data',t('settings.importExport')],['backup',t('settings.backup')],
])
const error = shallowRef<unknown>()
const errorText = computed(() => error.value === undefined ? '' : errorMessage(error.value))
const busy = ref(false)
const rates = ref<Rate[]>([])
const rateDay = ref('')
const rateCurrency = ref('')
const rateOffset = ref(0)
const rateLimit = 100
const rateDialog = ref(false)
const correction = ref<Rate>()
const fetchingRate = ref(false)
const rateBusy = computed(() => busy.value || fetchingRate.value)
let rateFormVersion = 0
const rate = reactive({base_currency:'USD',quote_currency:'CNY',rate:'',rate_date:localDate(),source:''})
const currencyName = (code: string) => wallet.currencyNames[code]?.[wallet.language] ?? code
const file = ref<File>()
const SourcePanel = import.meta.env.WALLET_ANDROID === 'true' ? defineAsyncComponent(()=>import('../components/SourcePanel.vue')) : null
async function chooseFile() {
  if (import.meta.env.WALLET_ANDROID !== 'true') return fileInput.value?.click()
  try {
    file.value = await (await import('../platform/native')).pickFile()
    invalidate()
  } catch(err) { error.value=err }
}
const fileInput = ref<HTMLInputElement>()
const mapping = ref('{}')
const importLedgerId = ref<number>()
const writableLedgers = computed(() => wallet.ledgers.filter(row => row.role !== 'VIEWER'))
const result = ref<ImportResult>()
const dataScopes = ['all', 'catalog', 'rates', 'snapshots', 'records', 'templates'] as const
const scope = ref('all')
const importScope = ref('all')
const replace = ref(false)
watch(importScope,()=>{replace.value=false;invalidate()})
watch(replace,invalidate)
const exportIds = ref<number[]>([])

function invalidate() { result.value = undefined }
watch([mapping,importLedgerId],invalidate)
async function run(action: () => Promise<void>) {
  error.value = undefined; busy.value = true
  try { await action() } catch (err) { error.value = err }
  finally { busy.value = false }
}
async function loadRates() {
  rates.value = (await service.rates<Rate[]>({params:{day:rateDay.value || undefined,
    currency:rateCurrency.value || undefined,offset:rateOffset.value,limit:rateLimit}})).data
}
watch(tab,value => {
  error.value = undefined
  if (value === 'rates') run(loadRates)
}, { immediate: true })
watch([rateDay,rateCurrency],() => { if (rateOffset.value) rateOffset.value = 0; else run(loadRates) })
watch(rateOffset,() => run(loadRates))
function openRate(row?: Rate) {
  rateFormVersion += 1
  error.value = undefined; correction.value = row
  Object.assign(rate,{base_currency:row?.base_currency || 'USD',quote_currency:row?.quote_currency || wallet.baseCurrency,
    rate:row?.rate || '',rate_date:row?.rate_date || localDate(),source:row?.source || ''})
  rateDialog.value = true
}
function swapRateCurrencies() {
  const base = rate.base_currency
  rate.base_currency = rate.quote_currency
  rate.quote_currency = base
  rate.rate = ''
  error.value = undefined
}
async function fetchRate() {
  if (rateBusy.value || correction.value || rate.base_currency === rate.quote_currency || !rate.rate_date) return
  const version = rateFormVersion
  const { base_currency, quote_currency, rate_date } = rate
  fetchingRate.value = true
  error.value = undefined
  try {
    const { data } = await service.quote<Pick<Rate, 'rate' | 'rate_date' | 'source'>>({
      params: { base_currency, quote_currency, day: rate_date },
    })
    if (!rateDialog.value || version !== rateFormVersion) return
    Object.assign(rate, { rate: data.rate, rate_date: data.rate_date, source: data.source })
    if (data.rate_date !== rate_date) {
      ElMessage.info(t('settings.fetchedRateDate', { date: formatDate(data.rate_date, wallet.language) }))
    }
  } catch (err) {
    if (rateDialog.value && version === rateFormVersion) error.value = err
  } finally {
    fetchingRate.value = false
  }
}
async function saveRate() {
  if (rateBusy.value) return
  if (correction.value) {
    try { await confirm(t(wallet.capabilities.files ? 'excel.correct' : 'settings.confirmRateCorrection')) }
    catch { return }
  }
  await run(async () => {
    await service.addRate({...rate,correct_id:correction.value?.id,confirm_history_change:!!correction.value})
    rateDialog.value = false; await loadRates()
  })
}
function selectFile(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const selected = input.files?.[0]
  if (!selected) return
  file.value = selected
  input.value = ''
  invalidate()
}
function downloadTemplate() {
  return run(() => service.template(importLedgerId.value))
}
function importFile(preview: boolean) {
  if (!file.value) return
  const form = new FormData()
  form.set('scope',importScope.value)
  form.set('file',file.value); form.set('preview',String(preview)); form.set('mapping',mapping.value)
  if (importLedgerId.value) form.set('ledger_id',String(importLedgerId.value))
  return run(async () => {
    if (replace.value) {
      if (!preview) await confirm(t('local.replace'))
      form.set('replace','true')
    }
    result.value = (await service.importFile<ImportResult>(form)).data
    if (result.value.saved) {
      await wallet.refreshLedgers()
      ElMessage.success(t('settings.importSaved'))
    }
  })
}
function exportFile(format: string) {
  return run(() => service.exportFile(format, scope.value==='all' ? exportIds.value : [],scope.value))
}
</script>

<template>
  <SourcePanel v-if="SourcePanel" />
  <div class="page-heading"><div><h1>{{ t('common.settings') }}</h1><p>{{ t(wallet.capabilities.files ? 'excel.rates' : 'settings.description') }}</p></div></div>
  <div class="tabs"><button v-for="[value,title] in tabs.filter(([v])=>wallet.capabilities.onlineRates || ['rates','data'].includes(v))" :key="value" :class="{active:tab === value}" @click="tab = value">{{ title }}</button></div>
  <p v-if="errorText && !rateDialog" class="notice error" role="alert">{{ errorText }}</p>

  <template v-if="tab === 'accounts'">
    <div class="account-tabs inline-actions" role="group" :aria-label="t('settings.users')">
      <button type="button" class="button compact" :class="accountTab === 'profile' ? 'secondary' : 'subtle'"
        :aria-pressed="accountTab === 'profile'" @click="accountTab = 'profile'">{{ t('settings.profile') }}</button>
      <button v-if="wallet.user?.is_admin" type="button" class="button compact" :class="accountTab === 'users' ? 'secondary' : 'subtle'"
        :aria-pressed="accountTab === 'users'" @click="accountTab = 'users'">{{ t('settings.workspaceUsers') }}</button>
    </div>
    <UserManagement v-if="accountTab === 'users' && wallet.user?.is_admin" />
    <AccountProfile v-else />
  </template>

  <article v-else-if="tab === 'rates'" class="panel">
    <div class="panel-heading"><div><h2>{{ t('settings.exchangeRateHistory') }}</h2><p v-if="wallet.capabilities.onlineRates">{{ t('settings.rateDescription') }}</p></div><button class="button primary compact" @click="openRate()"><Plus :size="17" />{{ t('settings.newRate') }}</button></div>
    <div class="filter-bar panel-form">
      <label class="filter-label filter-control">{{ t('common.date') }}<input v-model="rateDay" type="date" /></label>
      <CurrencySelect v-model="rateCurrency" class="filter-control" :label="t('common.currency')" :placeholder="t('common.allCurrencies')" clearable />
    </div>
    <div v-if="!rates.length" class="empty">{{ t('settings.noRatesInThisView') }}</div>
    <div v-else class="table-wrap"><table><thead><tr><th>{{ t('settings.pair') }}</th><th>{{ t('settings.rate') }}</th><th>{{ t('common.date') }}</th><th>{{ t('settings.source') }}</th><th>{{ t('settings.status') }}</th><th>{{ t('common.actions') }}</th></tr></thead><tbody><tr v-for="row in rates" :key="row.id">
      <td>{{ row.base_currency }} → {{ row.quote_currency }}</td><td>{{ wallet.hidden ? '••••' : row.rate }}</td><td>{{ formatDate(row.rate_date, wallet.language) }}</td><td>{{ row.source }}</td><td>{{ row.is_current ? t('settings.effective') : t('settings.superseded') }}</td><td><button v-if="row.is_current && (wallet.capabilities.files || wallet.user?.is_admin)" class="icon-button" :title="t('settings.correctQuote')" @click="openRate(row)"><Pencil :size="16" /></button></td>
    </tr></tbody></table></div>
    <div v-if="rateOffset || rates.length === rateLimit" class="pagination panel-form"><button class="button secondary compact" :disabled="!rateOffset" @click="rateOffset -= rateLimit">{{ t('common.previous') }}</button><button class="button secondary compact" :disabled="rates.length < rateLimit" @click="rateOffset += rateLimit">{{ t('common.next') }}</button></div>
  </article>

  <div v-else-if="tab === 'data'" class="settings-grid" :class="{ 'server-transfer': !wallet.capabilities.files }">
    <article class="panel"><div class="panel-heading"><div><h2>{{ t('settings.importData') }}</h2><p>{{ t(wallet.capabilities.files ? 'modules.offline' : 'settings.importDescription') }}</p></div></div>
    <div class="data-form panel-form">
      <label>{{ t('settings.scope') }}
        <el-select v-model="importScope" :disabled="busy" fit-input-width :aria-label="t('settings.scope')">
          <el-option v-for="key in dataScopes" :key="key" :value="key" :label="t('modules.' + key)" />
        </el-select>
      </label>
      <label class="check-label" v-if="wallet.capabilities.files && importScope==='all'"><input v-model="replace" type="checkbox" />{{ t('modules.replace') }}</label>
      <label v-if="!wallet.capabilities.files">{{ t('settings.snapshotImportLedger') }}
        <el-select v-model="importLedgerId" :disabled="busy" clearable fit-input-width :aria-label="t('settings.snapshotImportLedger')" :placeholder="t('settings.chooseSnapshotLedger')">
          <el-option v-for="row in writableLedgers" :key="row.id" :label="row.name" :value="row.id" />
        </el-select>
      </label>
      <div class="import-file" role="group" aria-labelledby="import-file-label">
        <span id="import-file-label" class="import-file-label">{{ t('settings.file') }}</span>
        <input ref="fileInput" type="file" :accept="wallet.capabilities.files ? '.xlsx' : '.xlsx,.csv'" :disabled="busy" hidden @change="selectFile" />
        <div class="inline-actions">
          <button type="button" class="button secondary" :disabled="busy" aria-describedby="import-file-name" @click="chooseFile">
            <FolderOpen :size="16" aria-hidden="true" />{{ t('settings.chooseFile') }}
          </button>
          <span id="import-file-name" class="import-file-name muted" role="status" :title="file?.name">{{ file?.name ?? t('settings.noFileSelected') }}</span>
        </div>
      </div>
      <button class="button secondary form-submit" :disabled="busy" @click="downloadTemplate"><Download :size="16" />{{ t('settings.downloadTemplate') }}</button>
      <el-collapse v-if="!wallet.capabilities.files">
        <el-collapse-item name="field-mapping" :title="t('settings.fieldMapping')">
          <label class="mapping-label">{{ t('settings.mappingDescription') }}<textarea v-model="mapping" :disabled="busy" placeholder='{"Ledgers":{"name":"Ledger name"}}'></textarea></label>
        </el-collapse-item>
      </el-collapse>
      <div class="inline-actions"><button class="button secondary" :disabled="!file || busy" @click="importFile(true)"><Upload :size="16" />{{ t('settings.previewImport') }}</button><button class="button primary" :disabled="busy || !result?.preview || !!result.errors.length" @click="importFile(false)">{{ t('settings.saveImport') }}</button></div>
      <div v-if="result" class="import-result"><strong>{{ result.saved ? t('settings.importSaved') : t('settings.importValidation') }}</strong><ul><li v-for="(count,name) in result.counts" :key="name">{{ importSheetLabel(name) }} · {{ t('settings.importCount', count) }}</li></ul>
      <ul v-if="result.errors.length" class="danger"><li v-for="(item,index) in result.errors" :key="index">{{ t(item.column ? 'settings.importCell' : 'settings.importRow', { ...item, sheet: importSheetLabel(item.sheet), message: translateImportError(item.message) }) }}</li></ul></div>
    </div></article>
    <article class="panel"><div class="panel-heading"><div><h2>{{ t('settings.exportLedgers') }}</h2><p>{{ t(wallet.capabilities.files ? 'modules.plain' : 'settings.exportDescription') }}</p></div></div><div class="data-form panel-form">
      <label>{{ t('settings.scope') }}
        <el-select v-model="scope" :disabled="busy" fit-input-width :aria-label="t('settings.scope')">
          <el-option v-for="key in dataScopes" :key="key" :value="key" :label="t('modules.' + key)" />
        </el-select>
      </label>
      <label v-if="!wallet.capabilities.files && scope === 'all'">{{ t('common.ledgers') }}
        <el-select v-model="exportIds" multiple collapse-tags fit-input-width :disabled="busy"
          :placeholder="t('settings.allAccessibleLedgers')" :aria-label="t('settings.exportLedgers')">
          <el-option v-for="row in wallet.ledgers" :key="row.id" :label="row.name" :value="row.id" />
        </el-select>
      </label>
      <div class="inline-actions"><button class="button secondary" :disabled="busy" @click="exportFile('xlsx')"><Download :size="16" />Excel</button><button v-if="!wallet.capabilities.files && scope==='all'" class="button secondary" :disabled="busy" @click="exportFile('json')"><Download :size="16" />JSON</button></div>
    </div></article>
  </div>

  <article v-else-if="tab === 'backup'" class="panel">
    <div class="panel-heading"><div><h2>{{ t(wallet.sqliteBackupsAvailable ? 'settings.sqliteBackupAndRestore' : 'settings.backup') }}</h2><p>{{ t('settings.backupDescription') }}</p></div><DatabaseBackup :size="22" /></div>
    <p v-if="!wallet.user?.is_admin" class="panel-form">{{ t('settings.backupAdminOnly') }}</p>
    <p v-else-if="!wallet.sqliteBackupsAvailable" class="panel-form">{{ t('settings.serverBackupInstructions') }}</p>
    <div v-else class="data-form panel-form">
      <button class="button primary form-submit" :disabled="busy" @click="run(() => service.backup())"><Download :size="17" />{{ t('settings.createAndDownloadBackup') }}</button>
      <p>{{ t('settings.restoreInstructions') }}</p>
      <code>docs/MIGRATION.md</code>
    </div>
  </article>

  <el-dialog v-model="rateDialog" :title="correction ? t('settings.correctExchangeRate') : t('settings.newRate')" width="min(520px, 94vw)">
    <form class="data-form rate-form" @submit.prevent="saveRate">
      <div class="rate-summary">
        <div>
          <p class="rate-summary-base">{{ t('settings.rateEquals', { currency: currencyName(rate.base_currency) }) }}</p>
          <p class="rate-summary-quote">
            <strong>{{ rate.rate ? (wallet.hidden ? '••••' : rate.rate) : '—' }}</strong>
            <span>{{ currencyName(rate.quote_currency) }}</span>
          </p>
        </div>
        <button v-if="!correction" type="button" class="icon-button rate-swap" :disabled="rateBusy || rate.base_currency === rate.quote_currency"
          :aria-label="t('settings.swapRateCurrencies')" :title="t('settings.swapRateCurrencies')" @click="swapRateCurrencies">
          <ArrowDownUp :size="19" />
        </button>
      </div>
      <div class="rate-rows">
        <div class="rate-row">
          <span class="rate-unit">1</span>
          <CurrencySelect v-model="rate.base_currency" :label="t('settings.baseCurrency')" :disabled="rateBusy || !!correction" />
        </div>
        <div class="rate-row">
          <input v-model.trim="rate.rate" :aria-label="t('settings.rate')" :type="wallet.hidden ? 'password' : 'text'"
            inputmode="decimal" placeholder="—" :disabled="rateBusy" required />
          <CurrencySelect v-model="rate.quote_currency" :label="t('settings.quoteCurrency')" :disabled="rateBusy || !!correction" />
        </div>
      </div>
      <div class="form-grid rate-details">
        <label>{{ t('common.date') }}<input v-model="rate.rate_date" type="date" :disabled="rateBusy || !!correction" required /></label>
        <label>{{ t('settings.sourceOrCorrectionReason') }}<input v-model.trim="rate.source" maxlength="120" :disabled="rateBusy" required /></label>
      </div>
      <p v-if="errorText" class="notice error" role="alert">{{ errorText }}</p>
      <div class="inline-actions">
        <button v-if="wallet.capabilities.onlineRates && !correction" type="button" class="button secondary" :aria-busy="fetchingRate"
          :disabled="rateBusy || !rate.rate_date || rate.base_currency === rate.quote_currency" @click="fetchRate">
          <Download :size="16" />{{ t(fetchingRate ? 'settings.fetchingRate' : 'settings.fetchRate') }}
        </button>
        <button class="button primary" :disabled="rateBusy">{{ t('settings.saveRate') }}</button>
      </div>
    </form>
  </el-dialog>
</template>

<style scoped>
.account-tabs { margin-bottom: 14px; }
@media (min-width: 761px) {
  .server-transfer > .panel {
    display: grid;
    grid-row: span 2;
    grid-template-rows: subgrid;
    row-gap: 0;
    align-self: stretch;
  }
  .server-transfer .panel-form { align-content: start; }
}
.server-transfer .inline-actions { flex-wrap: wrap; }
</style>
