<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { DatabaseBackup, Download, Pencil, Plus, Upload } from 'lucide-vue-next'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, download, errorMessage } from '../api'
import { localDate } from '../format'
import { useWallet } from '../store'
import type { Rate, User } from '../types'

interface ImportResult {
  preview: boolean; saved: boolean; counts: Record<string,{created:number; existing:number}>
  errors: Array<{sheet:string; row:number; message:string}>
}
const wallet = useWallet()
const tab = ref('profile')
const tabs = computed(() => [
  ['profile',wallet.tr('Profile','个人资料')],['rates',wallet.tr('Exchange rates','汇率')],
  ['data',wallet.tr('Import & export','导入导出')],['backup',wallet.tr('Backup','备份恢复')],
  ...(wallet.user?.is_admin ? [['users',wallet.tr('Users','用户管理')]] : []),
])
const error = ref('')
const busy = ref(false)
const profile = reactive({display_name:wallet.user!.display_name,base_currency:wallet.user!.base_currency,language:wallet.user!.language})
const password = reactive({current_password:'',new_password:''})
const rates = ref<Rate[]>([])
const rateDay = ref('')
const rateCurrency = ref('')
const rateOffset = ref(0)
const rateLimit = 100
const rateDialog = ref(false)
const correction = ref<Rate>()
const rate = reactive({base_currency:'USD',quote_currency:'CNY',rate:'',rate_date:localDate(),source:''})
const file = ref<File>()
const mapping = ref('{}')
const result = ref<ImportResult>()
const users = ref<User[]>([])
const userDialog = ref(false)
const newUser = reactive({username:'',password:'',display_name:'',base_currency:'CNY',language:'zh-CN'})
const exportIds = ref<number[]>([])

function invalidate() { result.value = undefined }
watch(mapping,invalidate)
async function run(action: () => Promise<void>) {
  error.value = ''; busy.value = true
  try { await action() } catch (err) { error.value = errorMessage(err) }
  finally { busy.value = false }
}
function saveProfile() {
  return run(async () => {
    wallet.user = (await api.put<User>('/users/me',profile)).data
    ElMessage.success(wallet.tr('Profile saved','资料已保存'))
  })
}
function changePassword() {
  return run(async () => {
    await api.put('/users/me/password',password)
    password.current_password = ''; password.new_password = ''
    ElMessage.success(wallet.tr('Password changed','密码已修改'))
  })
}
async function loadRates() {
  if (rateCurrency.value && rateCurrency.value.length !== 3) return
  rates.value = (await api.get<Rate[]>('/exchange-rates',{params:{day:rateDay.value || undefined,
    currency:rateCurrency.value || undefined,offset:rateOffset.value,limit:rateLimit}})).data
}
async function loadUsers() { users.value = (await api.get<User[]>('/users')).data }
watch(tab,value => {
  error.value = ''
  if (value === 'rates') run(loadRates)
  if (value === 'users') run(loadUsers)
})
watch([rateDay,rateCurrency],() => { if (rateOffset.value) rateOffset.value = 0; else run(loadRates) })
watch(rateOffset,() => run(loadRates))
function openRate(row?: Rate) {
  error.value = ''; correction.value = row
  Object.assign(rate,{base_currency:row?.base_currency || 'USD',quote_currency:row?.quote_currency || wallet.user!.base_currency,
    rate:row?.rate || '',rate_date:row?.rate_date || localDate(),source:row?.source || ''})
  rateDialog.value = true
}
async function saveRate() {
  if (correction.value) {
    try { await ElMessageBox.confirm(wallet.tr('This correction can change historical reports. The previous quote remains in rate history.','此次修正可能影响历史报表。原汇率会保留在历史记录中。')) }
    catch { return }
  }
  await run(async () => {
    await api.post('/exchange-rates',{...rate,correct_id:correction.value?.id,confirm_history_change:!!correction.value})
    rateDialog.value = false; await loadRates()
  })
}
function selectFile(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0]
  invalidate()
}
function importFile(preview: boolean) {
  if (!file.value) return
  const form = new FormData()
  form.set('file',file.value); form.set('preview',String(preview)); form.set('mapping',mapping.value)
  return run(async () => {
    result.value = (await api.post<ImportResult>('/imports',form)).data
    if (result.value.saved) {
      await wallet.refreshLedgers()
      ElMessage.success(wallet.tr('Import saved','导入已保存'))
    }
  })
}
function exportFile(format: string) {
  const query = new URLSearchParams(exportIds.value.map(id => ['ledger_id',String(id)]))
  const path = '/exports/' + format + (query.size ? '?' + query : '')
  return run(() => download(path,'wealth-wallet.' + format))
}
function createUser() {
  return run(async () => {
    await api.post('/users',newUser)
    newUser.username = ''; newUser.password = ''; newUser.display_name = ''
    userDialog.value = false; await loadUsers()
  })
}
function setActive(user: User) {
  return run(async () => {
    await api.patch('/users/' + user.id + '/active',null,{params:{active:!user.is_active}})
    await loadUsers()
  })
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ wallet.tr('Settings','设置') }}</h1><p>{{ wallet.tr('Manage your profile, exchange rates and local data.','管理个人资料、汇率和本地数据。') }}</p></div></div>
  <div class="tabs"><button v-for="[value,title] in tabs" :key="value" :class="{active:tab === value}" @click="tab = value">{{ title }}</button></div>
  <p v-if="error && !rateDialog && !userDialog" class="notice error" role="alert">{{ error }}</p>

  <div v-if="tab === 'profile'" class="settings-grid">
    <article class="panel"><div class="panel-heading"><h2>{{ wallet.tr('Profile','个人资料') }}</h2></div><form class="data-form panel-form" @submit.prevent="saveProfile">
      <label>{{ wallet.tr('Display name','显示名称') }}<input v-model.trim="profile.display_name" maxlength="120" required /></label>
      <div class="form-grid"><label>{{ wallet.tr('Default currency','默认统计币种') }}<input v-model.trim="profile.base_currency" pattern="[A-Za-z]{3}" maxlength="3" class="currency-input" required /></label><label>{{ wallet.tr('Language','语言') }}<select v-model="profile.language"><option value="zh-CN">简体中文</option><option value="en">English</option></select></label></div>
      <label class="check-label"><input v-model="wallet.dark" type="checkbox" />{{ wallet.tr('Dark appearance','深色模式') }}</label><label class="check-label"><input v-model="wallet.hidden" type="checkbox" />{{ wallet.tr('Hide amounts','隐藏金额') }}</label>
      <button class="button primary form-submit" :disabled="busy">{{ wallet.tr('Save profile','保存资料') }}</button>
    </form></article>
    <article class="panel"><div class="panel-heading"><h2>{{ wallet.tr('Change password','修改密码') }}</h2></div><form class="data-form panel-form" @submit.prevent="changePassword">
      <label>{{ wallet.tr('Current password','当前密码') }}<input v-model="password.current_password" type="password" autocomplete="current-password" required /></label>
      <label>{{ wallet.tr('New password','新密码') }}<input v-model="password.new_password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required /></label>
      <button class="button secondary form-submit" :disabled="busy">{{ wallet.tr('Update password','更新密码') }}</button>
    </form></article>
  </div>

  <article v-else-if="tab === 'rates'" class="panel">
    <div class="panel-heading"><div><h2>{{ wallet.tr('Exchange-rate history','历史汇率') }}</h2><p>{{ wallet.tr('A quote expresses 1 unit of the base currency in the quote currency.','每条汇率表示 1 单位基础币种可兑换的报价币种数量。') }}</p></div><button v-if="wallet.user?.is_admin" class="button primary compact" @click="openRate()"><Plus :size="17" />{{ wallet.tr('New rate','录入汇率') }}</button></div>
    <div class="filter-bar panel-form"><label class="filter-label">{{ wallet.tr('Date','日期') }}<input v-model="rateDay" type="date" /></label><label class="filter-label">{{ wallet.tr('Currency','币种') }}<input v-model.trim="rateCurrency" maxlength="3" class="currency-input" /></label></div>
    <div v-if="!rates.length" class="empty">{{ wallet.tr('No rates in this view.','当前视图暂无汇率。') }}</div>
    <div v-else class="table-wrap"><table><thead><tr><th>{{ wallet.tr('Pair','币种对') }}</th><th>{{ wallet.tr('Rate','汇率') }}</th><th>{{ wallet.tr('Date','日期') }}</th><th>{{ wallet.tr('Source','来源') }}</th><th>{{ wallet.tr('Status','状态') }}</th><th>{{ wallet.tr('Actions','操作') }}</th></tr></thead><tbody><tr v-for="row in rates" :key="row.id">
      <td>{{ row.base_currency }} → {{ row.quote_currency }}</td><td>{{ wallet.hidden ? '••••' : row.rate }}</td><td>{{ row.rate_date }}</td><td>{{ row.source }}</td><td>{{ row.is_current ? wallet.tr('Effective','生效') : wallet.tr('Superseded','已修正') }}</td><td><button v-if="row.is_current && wallet.user?.is_admin" class="icon-button" :title="wallet.tr('Correct quote','修正汇率')" @click="openRate(row)"><Pencil :size="16" /></button></td>
    </tr></tbody></table></div>
    <div v-if="rateOffset || rates.length === rateLimit" class="pagination panel-form"><button class="button secondary compact" :disabled="!rateOffset" @click="rateOffset -= rateLimit">{{ wallet.tr('Previous','上一页') }}</button><button class="button secondary compact" :disabled="rates.length < rateLimit" @click="rateOffset += rateLimit">{{ wallet.tr('Next','下一页') }}</button></div>
  </article>

  <div v-else-if="tab === 'data'" class="settings-grid">
    <article class="panel"><div class="panel-heading"><div><h2>{{ wallet.tr('Import data','导入数据') }}</h2><p>{{ wallet.tr('Use the XLSX template or an exchange-rate CSV.','使用 XLSX 导入模板或汇率 CSV。') }}</p></div></div>
    <div class="data-form panel-form">
      <button class="button secondary form-submit" :disabled="busy" @click="run(() => download('/imports/template','wealth-wallet-template.xlsx'))"><Download :size="16" />{{ wallet.tr('Download template','下载模板') }}</button>
      <label>{{ wallet.tr('File','文件') }}<input type="file" accept=".xlsx,.csv" :disabled="busy" @change="selectFile" /></label>
      <details><summary>{{ wallet.tr('Field mapping','自定义字段映射') }}</summary><label class="mapping-label">{{ wallet.tr('JSON from template fields to uploaded headers','用 JSON 将模板字段映射到上传列标题') }}<textarea v-model="mapping" :disabled="busy" placeholder='{"Ledgers":{"name":"Ledger name"}}'></textarea></label></details>
      <div class="inline-actions"><button class="button secondary" :disabled="!file || busy" @click="importFile(true)"><Upload :size="16" />{{ wallet.tr('Preview import','预览导入') }}</button><button class="button primary" :disabled="busy || !result?.preview || !!result.errors.length" @click="importFile(false)">{{ wallet.tr('Save import','确认导入') }}</button></div>
      <div v-if="result" class="import-result"><strong>{{ result.saved ? wallet.tr('Import saved','已保存导入') : wallet.tr('Import validation','导入校验') }}</strong><ul><li v-for="(count,name) in result.counts" :key="name">{{ name }} · {{ count.created }} {{ wallet.tr('new','新增') }} · {{ count.existing }} {{ wallet.tr('existing','已存在') }}</li></ul>
      <ul v-if="result.errors.length" class="danger"><li v-for="(item,index) in result.errors" :key="index">{{ item.sheet }} · {{ wallet.tr('row','行') }} {{ item.row }} · {{ item.message }}</li></ul></div>
    </div></article>
    <article class="panel"><div class="panel-heading"><div><h2>{{ wallet.tr('Export ledgers','导出账本') }}</h2><p>{{ wallet.tr('Includes authorized balances, records and reports.','包含授权账本的余额、记录和报表。') }}</p></div></div><div class="data-form panel-form">
      <el-select v-model="exportIds" multiple collapse-tags :placeholder="wallet.tr('All accessible ledgers','全部有权访问的账本')" :aria-label="wallet.tr('Export ledgers','导出账本')"><el-option v-for="row in wallet.ledgers" :key="row.id" :label="row.name" :value="row.id" /></el-select>
      <div class="inline-actions"><button class="button secondary" :disabled="busy" @click="exportFile('xlsx')"><Download :size="16" />Excel</button><button class="button secondary" :disabled="busy" @click="exportFile('json')"><Download :size="16" />JSON</button></div>
    </div></article>
  </div>

  <article v-else-if="tab === 'backup'" class="panel">
    <div class="panel-heading"><div><h2>{{ wallet.tr('SQLite backup and restore','SQLite 备份和恢复') }}</h2><p>{{ wallet.tr('Full backups can contain all users’ sensitive financial data.','全量备份可能包含所有用户的敏感财务数据。') }}</p></div><DatabaseBackup :size="22" /></div>
    <div class="data-form panel-form" v-if="wallet.user?.is_admin">
      <button class="button primary form-submit" :disabled="busy" @click="run(() => download('/backups','wealth-wallet.sqlite3'))"><Download :size="17" />{{ wallet.tr('Create and download backup','创建并下载备份') }}</button>
      <p>{{ wallet.tr('Stop Wealth Wallet before restoring. From the backend directory with the project’s Python environment, run the command below. A pre-restore backup is created automatically.','恢复前请停止 Wealth Wallet。在 backend 目录使用项目的 Python 环境执行下面的命令。恢复工具会自动创建恢复前备份。') }}</p>
      <code>python -m app.maintenance restore FILE --confirm</code>
    </div>
    <p v-else class="panel-form">{{ wallet.tr('Full backups are available to the system administrator.','全量备份由系统管理员管理。') }}</p>
  </article>

  <article v-else class="panel">
    <div class="panel-heading"><h2>{{ wallet.tr('Workspace users','工作区用户') }}</h2><button class="button primary compact" @click="error = ''; userDialog = true"><Plus :size="17" />{{ wallet.tr('Add user','新增用户') }}</button></div>
    <div class="table-wrap"><table><thead><tr><th>{{ wallet.tr('Name','名称') }}</th><th>{{ wallet.tr('Username','用户名') }}</th><th>{{ wallet.tr('Status','状态') }}</th><th>{{ wallet.tr('Actions','操作') }}</th></tr></thead><tbody>
      <tr v-for="row in users" :key="row.id"><td>{{ row.display_name }}</td><td>{{ row.username }}</td><td>{{ row.is_active ? wallet.tr('Active','已启用') : wallet.tr('Disabled','已禁用') }}</td><td><button v-if="row.id !== wallet.user?.id" class="button subtle compact" :disabled="busy" @click="setActive(row)">{{ row.is_active ? wallet.tr('Disable','禁用') : wallet.tr('Enable','启用') }}</button></td></tr>
    </tbody></table></div>
  </article>

  <el-dialog v-model="rateDialog" :title="correction ? wallet.tr('Correct exchange rate','修正汇率') : wallet.tr('New exchange rate','录入汇率')" width="min(520px, 94vw)">
    <form class="data-form" @submit.prevent="saveRate">
      <div class="form-grid"><label>{{ wallet.tr('Base currency','基础币种') }}<input v-model.trim="rate.base_currency" class="currency-input" pattern="[A-Za-z]{3}" maxlength="3" :disabled="!!correction" required /></label><label>{{ wallet.tr('Quote currency','报价币种') }}<input v-model.trim="rate.quote_currency" class="currency-input" pattern="[A-Za-z]{3}" maxlength="3" :disabled="!!correction" required /></label></div>
      <div class="form-grid"><label>{{ wallet.tr('Rate','汇率') }}<input v-model.trim="rate.rate" :type="wallet.hidden ? 'password' : 'text'" inputmode="decimal" required /></label><label>{{ wallet.tr('Date','日期') }}<input v-model="rate.rate_date" type="date" :disabled="!!correction" required /></label></div>
      <label>{{ wallet.tr('Source or correction reason','来源或修正依据') }}<input v-model.trim="rate.source" maxlength="120" required /></label>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p><button class="button primary form-submit" :disabled="busy">{{ wallet.tr('Save rate','保存汇率') }}</button>
    </form>
  </el-dialog>
  <el-dialog v-model="userDialog" :title="wallet.tr('Add workspace user','新增工作区用户')" width="min(520px, 94vw)">
    <form class="data-form" @submit.prevent="createUser">
      <label>{{ wallet.tr('Username','用户名') }}<input v-model.trim="newUser.username" required autocomplete="off" /></label>
      <label>{{ wallet.tr('Display name','显示名称') }}<input v-model.trim="newUser.display_name" maxlength="120" required /></label>
      <label>{{ wallet.tr('Password','密码') }}<input v-model="newUser.password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required /></label>
      <div class="form-grid"><label>{{ wallet.tr('Base currency','默认币种') }}<input v-model.trim="newUser.base_currency" class="currency-input" maxlength="3" pattern="[A-Za-z]{3}" required /></label><label>{{ wallet.tr('Language','语言') }}<select v-model="newUser.language"><option value="zh-CN">简体中文</option><option value="en">English</option></select></label></div>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p><button class="button primary form-submit" :disabled="busy">{{ wallet.tr('Create user','创建用户') }}</button>
    </form>
  </el-dialog>
</template>
