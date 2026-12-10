<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { ArrowDownUp, DatabaseBackup, Download, FolderOpen, Pencil, Plus, Upload } from 'lucide-vue-next'
import { ElMessage } from 'element-plus'
import { confirm } from '../confirm'
import { api, download, errorMessage } from '../api'
import CurrencySelect from '../components/CurrencySelect.vue'
import LanguageSelect from '../components/LanguageSelect.vue'
import { translateImportError } from '../api-errors'
import { formatDate, localDate } from '../format'
import { defaultLanguage, importSheetLabel } from '../i18n'
import { useWallet } from '../store'
import type { Rate, User } from '../types'

interface ImportResult {
  preview: boolean; saved: boolean; counts: Record<string,{created:number; existing:number}>
  errors: Array<{sheet:string; row:number; column?:string; message:string}>
}
const { t } = useI18n()
const wallet = useWallet()
const tab = ref('profile')
const tabs = computed(() => [
  ['profile',t('settings.profile')],['rates',t('settings.exchangeRates')],
  ['data',t('settings.importExport')],['backup',t('settings.backup')],
  ...(wallet.user?.is_admin ? [['users',t('settings.users')]] : []),
])
const error = shallowRef<unknown>()
const errorText = computed(() => error.value === undefined ? '' : errorMessage(error.value))
const busy = ref(false)
const profile = reactive({display_name:wallet.user!.display_name,base_currency:wallet.user!.base_currency,language:wallet.user!.language})
watch(() => wallet.language, value => { profile.language = value })
const password = reactive({current_password:'',new_password:''})
const passwordConfirmation = ref('')
const checkedPassword = ref(false)
const mismatchedPassword = computed(() => checkedPassword.value && password.new_password !== passwordConfirmation.value)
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
const fileInput = ref<HTMLInputElement>()
const mapping = ref('{}')
const importLedgerId = ref<number>()
const writableLedgers = computed(() => wallet.ledgers.filter(row => row.role !== 'VIEWER'))
const result = ref<ImportResult>()
const users = ref<User[]>([])
const userDialog = ref(false)
const newUser = reactive({username:'',password:'',display_name:'',base_currency:'CNY',language:defaultLanguage})
const newUserPasswordConfirmation = ref('')
const checkedNewUserPassword = ref(false)
const mismatchedNewUserPassword = computed(() =>
  checkedNewUserPassword.value && newUser.password !== newUserPasswordConfirmation.value)
const exportIds = ref<number[]>([])

function invalidate() { result.value = undefined }
watch([mapping,importLedgerId],invalidate)
async function run(action: () => Promise<void>) {
  error.value = undefined; busy.value = true
  try { await action() } catch (err) { error.value = err }
  finally { busy.value = false }
}
function saveProfile() {
  return run(async () => {
    if (await wallet.saveProfile({ ...profile })) ElMessage.success(t('settings.profileSaved'))
  })
}
function changePassword() {
  if (busy.value) return
  error.value = undefined
  checkedPassword.value = true
  if (mismatchedPassword.value) return
  return run(async () => {
    await api.put('/users/me/password',password)
    password.current_password = ''; password.new_password = ''
    passwordConfirmation.value = ''
    checkedPassword.value = false
    ElMessage.success(t('settings.passwordChanged'))
  })
}
async function loadRates() {
  rates.value = (await api.get<Rate[]>('/exchange-rates',{params:{day:rateDay.value || undefined,
    currency:rateCurrency.value || undefined,offset:rateOffset.value,limit:rateLimit}})).data
}
async function loadUsers() { users.value = (await api.get<User[]>('/users')).data }
watch(tab,value => {
  error.value = undefined
  if (value === 'rates') run(loadRates)
  if (value === 'users') run(loadUsers)
})
watch([rateDay,rateCurrency],() => { if (rateOffset.value) rateOffset.value = 0; else run(loadRates) })
watch(rateOffset,() => run(loadRates))
function openRate(row?: Rate) {
  rateFormVersion += 1
  error.value = undefined; correction.value = row
  Object.assign(rate,{base_currency:row?.base_currency || 'USD',quote_currency:row?.quote_currency || wallet.user!.base_currency,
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
    const { data } = await api.get<Pick<Rate, 'rate' | 'rate_date' | 'source'>>('/exchange-rates/quote', {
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
    try { await confirm(t('settings.confirmRateCorrection')) }
    catch { return }
  }
  await run(async () => {
    await api.post('/exchange-rates',{...rate,correct_id:correction.value?.id,confirm_history_change:!!correction.value})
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
  const target = importLedgerId.value ? `?ledger_id=${importLedgerId.value}` : ''
  return run(() => download(`/imports/template${target}`,'wealth-wallet-template.xlsx'))
}
function importFile(preview: boolean) {
  if (!file.value) return
  const form = new FormData()
  form.set('file',file.value); form.set('preview',String(preview)); form.set('mapping',mapping.value)
  if (importLedgerId.value) form.set('ledger_id',String(importLedgerId.value))
  return run(async () => {
    result.value = (await api.post<ImportResult>('/imports',form)).data
    if (result.value.saved) {
      await wallet.refreshLedgers()
      ElMessage.success(t('settings.importSaved'))
    }
  })
}
function exportFile(format: string) {
  const query = new URLSearchParams(exportIds.value.map(id => ['ledger_id',String(id)]))
  const path = '/exports/' + format + (query.size ? '?' + query : '')
  return run(() => download(path,'wealth-wallet.' + format))
}
function createUser() {
  if (busy.value) return
  error.value = undefined
  checkedNewUserPassword.value = true
  if (mismatchedNewUserPassword.value) return
  return run(async () => {
    await api.post('/users',newUser)
    newUser.username = ''; newUser.display_name = ''
    userDialog.value = false; await loadUsers()
  })
}
function clearNewUserPasswords() {
  newUser.password = ''
  newUserPasswordConfirmation.value = ''
  checkedNewUserPassword.value = false
}
function setActive(user: User) {
  return run(async () => {
    await api.patch('/users/' + user.id + '/active',null,{params:{active:!user.is_active}})
    await loadUsers()
  })
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ t('common.settings') }}</h1><p>{{ t('settings.description') }}</p></div></div>
  <div class="tabs"><button v-for="[value,title] in tabs" :key="value" :class="{active:tab === value}" @click="tab = value">{{ title }}</button></div>
  <p v-if="errorText && !rateDialog && !userDialog" class="notice error" role="alert">{{ errorText }}</p>

  <div v-if="tab === 'profile'" class="settings-grid">
    <article class="panel"><div class="panel-heading"><h2>{{ t('settings.profile') }}</h2></div><form class="data-form panel-form" @submit.prevent="saveProfile">
      <label>{{ t('common.displayName') }}<input v-model.trim="profile.display_name" maxlength="120" required /></label>
      <div class="form-grid">
        <label>{{ t('settings.defaultCurrency') }}<CurrencySelect v-model="profile.base_currency" :label="t('settings.defaultCurrency')" /></label>
        <label>{{ t('common.language') }}<LanguageSelect v-model="profile.language" /></label>
      </div>
      <label class="check-label"><input v-model="wallet.dark" type="checkbox" />{{ t('settings.darkAppearance') }}</label><label class="check-label"><input v-model="wallet.hidden" type="checkbox" />{{ t('settings.hideAmounts') }}</label>
      <button class="button primary form-submit" :disabled="busy || wallet.savingProfile">{{ t('settings.saveProfile') }}</button>
    </form></article>
    <article class="panel"><div class="panel-heading"><h2>{{ t('settings.changePassword') }}</h2></div><form class="data-form panel-form" @submit.prevent="changePassword">
      <label>{{ t('settings.currentPassword') }}<input v-model="password.current_password" type="password" autocomplete="current-password" :placeholder="t('auth.passwordHint')" maxlength="128" required /></label>
      <label>{{ t('settings.newPassword') }}<input v-model="password.new_password" type="password" autocomplete="new-password" :placeholder="t('settings.newPasswordHint')" minlength="8" maxlength="128" required /></label>
      <label>{{ t('settings.confirmNewPassword') }}<input v-model="passwordConfirmation" type="password" autocomplete="new-password" :placeholder="t('settings.confirmNewPasswordHint')" maxlength="128" required :aria-invalid="mismatchedPassword" :aria-describedby="mismatchedPassword ? 'new-password-error' : undefined" /></label>
      <p v-if="mismatchedPassword" id="new-password-error" class="notice error" role="alert">{{ t('auth.passwordMismatch') }}</p>
      <button class="button secondary form-submit" :disabled="busy">{{ t('settings.updatePassword') }}</button>
    </form></article>
  </div>

  <article v-else-if="tab === 'rates'" class="panel">
    <div class="panel-heading"><div><h2>{{ t('settings.exchangeRateHistory') }}</h2><p>{{ t('settings.rateDescription') }}</p></div><button v-if="wallet.user?.is_admin" class="button primary compact" @click="openRate()"><Plus :size="17" />{{ t('settings.newRate') }}</button></div>
    <div class="filter-bar panel-form">
      <label class="filter-label filter-control">{{ t('common.date') }}<input v-model="rateDay" type="date" /></label>
      <CurrencySelect v-model="rateCurrency" class="filter-control" :label="t('common.currency')" :placeholder="t('common.allCurrencies')" clearable />
    </div>
    <div v-if="!rates.length" class="empty">{{ t('settings.noRatesInThisView') }}</div>
    <div v-else class="table-wrap"><table><thead><tr><th>{{ t('settings.pair') }}</th><th>{{ t('settings.rate') }}</th><th>{{ t('common.date') }}</th><th>{{ t('settings.source') }}</th><th>{{ t('settings.status') }}</th><th>{{ t('common.actions') }}</th></tr></thead><tbody><tr v-for="row in rates" :key="row.id">
      <td>{{ row.base_currency }} → {{ row.quote_currency }}</td><td>{{ wallet.hidden ? '••••' : row.rate }}</td><td>{{ formatDate(row.rate_date, wallet.language) }}</td><td>{{ row.source }}</td><td>{{ row.is_current ? t('settings.effective') : t('settings.superseded') }}</td><td><button v-if="row.is_current && wallet.user?.is_admin" class="icon-button" :title="t('settings.correctQuote')" @click="openRate(row)"><Pencil :size="16" /></button></td>
    </tr></tbody></table></div>
    <div v-if="rateOffset || rates.length === rateLimit" class="pagination panel-form"><button class="button secondary compact" :disabled="!rateOffset" @click="rateOffset -= rateLimit">{{ t('common.previous') }}</button><button class="button secondary compact" :disabled="rates.length < rateLimit" @click="rateOffset += rateLimit">{{ t('common.next') }}</button></div>
  </article>

  <div v-else-if="tab === 'data'" class="settings-grid">
    <article class="panel"><div class="panel-heading"><div><h2>{{ t('settings.importData') }}</h2><p>{{ t('settings.importDescription') }}</p></div></div>
    <div class="data-form panel-form">
      <div class="import-file" role="group" aria-labelledby="import-file-label">
        <span id="import-file-label" class="import-file-label">{{ t('settings.file') }}</span>
        <input ref="fileInput" type="file" accept=".xlsx,.csv" :disabled="busy" hidden @change="selectFile" />
        <div class="inline-actions">
          <button type="button" class="button secondary" :disabled="busy" aria-describedby="import-file-name" @click="fileInput?.click()">
            <FolderOpen :size="16" aria-hidden="true" />{{ t('settings.chooseFile') }}
          </button>
          <span id="import-file-name" class="import-file-name muted" role="status" :title="file?.name">{{ file?.name ?? t('settings.noFileSelected') }}</span>
        </div>
      </div>
      <label>{{ t('settings.snapshotImportLedger') }}
        <el-select v-model="importLedgerId" :disabled="busy" clearable fit-input-width :aria-label="t('settings.snapshotImportLedger')" :placeholder="t('settings.chooseSnapshotLedger')">
          <el-option v-for="row in writableLedgers" :key="row.id" :label="row.name" :value="row.id" />
        </el-select>
      </label>
      <button class="button secondary form-submit" :disabled="busy" @click="downloadTemplate"><Download :size="16" />{{ t('settings.downloadTemplate') }}</button>
      <el-collapse>
        <el-collapse-item name="field-mapping" :title="t('settings.fieldMapping')">
          <label class="mapping-label">{{ t('settings.mappingDescription') }}<textarea v-model="mapping" :disabled="busy" placeholder='{"Ledgers":{"name":"Ledger name"}}'></textarea></label>
        </el-collapse-item>
      </el-collapse>
      <div class="inline-actions"><button class="button secondary" :disabled="!file || busy" @click="importFile(true)"><Upload :size="16" />{{ t('settings.previewImport') }}</button><button class="button primary" :disabled="busy || !result?.preview || !!result.errors.length" @click="importFile(false)">{{ t('settings.saveImport') }}</button></div>
      <div v-if="result" class="import-result"><strong>{{ result.saved ? t('settings.importSaved') : t('settings.importValidation') }}</strong><ul><li v-for="(count,name) in result.counts" :key="name">{{ importSheetLabel(name) }} · {{ t('settings.importCount', count) }}</li></ul>
      <ul v-if="result.errors.length" class="danger"><li v-for="(item,index) in result.errors" :key="index">{{ t(item.column ? 'settings.importCell' : 'settings.importRow', { ...item, sheet: importSheetLabel(item.sheet), message: translateImportError(item.message) }) }}</li></ul></div>
    </div></article>
    <article class="panel"><div class="panel-heading"><div><h2>{{ t('settings.exportLedgers') }}</h2><p>{{ t('settings.exportDescription') }}</p></div></div><div class="data-form panel-form">
      <el-select v-model="exportIds" multiple collapse-tags fit-input-width :placeholder="t('settings.allAccessibleLedgers')" :aria-label="t('settings.exportLedgers')"><el-option v-for="row in wallet.ledgers" :key="row.id" :label="row.name" :value="row.id" /></el-select>
      <div class="inline-actions"><button class="button secondary" :disabled="busy" @click="exportFile('xlsx')"><Download :size="16" />Excel</button><button class="button secondary" :disabled="busy" @click="exportFile('json')"><Download :size="16" />JSON</button></div>
    </div></article>
  </div>

  <article v-else-if="tab === 'backup'" class="panel">
    <div class="panel-heading"><div><h2>{{ t('settings.sqliteBackupAndRestore') }}</h2><p>{{ t('settings.backupDescription') }}</p></div><DatabaseBackup :size="22" /></div>
    <div class="data-form panel-form" v-if="wallet.user?.is_admin">
      <button class="button primary form-submit" :disabled="busy" @click="run(() => download('/backups','wealth-wallet.sqlite3'))"><Download :size="17" />{{ t('settings.createAndDownloadBackup') }}</button>
      <p>{{ t('settings.restoreInstructions') }}</p>
      <code>python -m app.maintenance restore FILE --confirm</code>
    </div>
    <p v-else class="panel-form">{{ t('settings.backupAdminOnly') }}</p>
  </article>

  <article v-else-if="tab === 'users' && wallet.user?.is_admin" class="panel">
    <div class="panel-heading"><h2>{{ t('settings.workspaceUsers') }}</h2><button class="button primary compact" @click="error = undefined; userDialog = true"><Plus :size="17" />{{ t('settings.addUser') }}</button></div>
    <div class="table-wrap"><table><thead><tr><th>{{ t('common.name') }}</th><th>{{ t('common.username') }}</th><th>{{ t('settings.status') }}</th><th>{{ t('common.actions') }}</th></tr></thead><tbody>
      <tr v-for="row in users" :key="row.id"><td>{{ row.display_name }}</td><td>{{ row.username }}</td><td>{{ row.is_active ? t('settings.active') : t('common.disabled') }}</td><td><button v-if="row.id !== wallet.user?.id" class="button subtle compact" :disabled="busy" @click="setActive(row)">{{ row.is_active ? t('settings.disable') : t('settings.enable') }}</button></td></tr>
    </tbody></table></div>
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
        <button v-if="!correction" type="button" class="button secondary" :aria-busy="fetchingRate"
          :disabled="rateBusy || !rate.rate_date || rate.base_currency === rate.quote_currency" @click="fetchRate">
          <Download :size="16" />{{ t(fetchingRate ? 'settings.fetchingRate' : 'settings.fetchRate') }}
        </button>
        <button class="button primary" :disabled="rateBusy">{{ t('settings.saveRate') }}</button>
      </div>
    </form>
  </el-dialog>
  <el-dialog v-if="wallet.user?.is_admin" v-model="userDialog" :title="t('settings.addWorkspaceUser')" width="min(520px, 94vw)" @closed="clearNewUserPasswords">
    <form class="data-form" @submit.prevent="createUser">
      <label>{{ t('common.username') }}<input v-model.trim="newUser.username" :placeholder="t('auth.usernameHint')" required autocomplete="off" /></label>
      <label>{{ t('common.displayName') }}<input v-model.trim="newUser.display_name" maxlength="120" required /></label>
      <label>{{ t('common.password') }}<input v-model="newUser.password" type="password" autocomplete="new-password" :placeholder="t('auth.passwordHint')" minlength="8" maxlength="128" required /></label>
      <label>{{ t('auth.confirmPassword') }}<input v-model="newUserPasswordConfirmation" type="password" autocomplete="new-password" :placeholder="t('auth.confirmPasswordHint')" maxlength="128" required :aria-invalid="mismatchedNewUserPassword" :aria-describedby="mismatchedNewUserPassword ? 'new-user-password-error' : undefined" /></label>
      <p v-if="mismatchedNewUserPassword" id="new-user-password-error" class="notice error" role="alert">{{ t('auth.passwordMismatch') }}</p>
      <div class="form-grid">
        <label>{{ t('settings.userBaseCurrency') }}<CurrencySelect v-model="newUser.base_currency" :label="t('settings.userBaseCurrency')" /></label>
        <label>{{ t('common.language') }}<LanguageSelect v-model="newUser.language" /></label>
      </div>
      <p v-if="errorText" class="notice error" role="alert">{{ errorText }}</p><button class="button primary form-submit" :disabled="busy">{{ t('settings.createUser') }}</button>
    </form>
  </el-dialog>
</template>
