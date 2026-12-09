<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Archive, Landmark, Pencil, Plus } from 'lucide-vue-next'
import { ElMessageBox } from 'element-plus'
import { api, errorMessage } from '../api'
import { label, money } from '../format'
import { useWallet } from '../store'
import type { Account, AccountFields, Report } from '../types'

const wallet = useWallet()
const rows = ref<Account[]>([])
const report = ref<Report>()
const error = ref('')
const formError = ref('')
const busy = ref(false)
const loading = ref(false)
const archived = ref(false)
const filter = ref<number | ''>('')
const open = ref(false)
const editing = ref<Account>()
const target = ref<number | ''>('')
const offset = ref(0)
const limit = 100
const available = computed(() => wallet.ledgers.filter(row => row.role !== 'VIEWER' && !row.is_archived))
const groups = computed(() => [...new Set(rows.value.map(row => row.ledger_id))].map(id =>
  ({id, name:wallet.ledgers.find(row => row.id === id)?.name || String(id), rows:rows.value.filter(row => row.ledger_id === id)})))
const positions = computed(() => new Map(report.value?.accounts.map(row => [row.id,row])))
const fmt = (value: string | null | undefined, code: string) => money(value, code, wallet.locale, wallet.hidden)
const fields = reactive<AccountFields>({name:'', type:'', balance_type:'ASSET',currency:'CNY',institution:'',description:'',
  icon:'',color:'',sort_order:0,is_investable:false,opened_on:null})
let epoch = 0
async function load() {
  const id = ++epoch
  error.value = ''; loading.value = true
  try {
    const result = await api.get<Account[]>('/accounts',{params:{ledger_id:filter.value || undefined,include_archived:archived.value,offset:offset.value,limit}})
    if (id !== epoch) return
    rows.value = result.data; report.value = undefined
    const ids = [...new Set(rows.value.map(row => row.ledger_id))]
    if (ids.length) {
      const result = await api.get<Report>('/analytics/balance-sheet',{params:{ledger_id:ids,currency:wallet.user?.base_currency}})
      if (id === epoch) report.value = result.data
    }
  } catch (err) { if (id === epoch) error.value = errorMessage(err) }
  finally { if (id === epoch) loading.value = false }
}
watch([filter,archived], () => { if (offset.value) offset.value = 0; else load() },{immediate:true})
watch(offset,load)
function edit(row?: Account) {
  editing.value = row
  target.value = row?.ledger_id || (available.value.some(ledger => ledger.id === filter.value) ? filter.value : available.value[0]?.id) || ''
  Object.assign(fields,{name:row?.name || '',type:row?.type || '',balance_type:row?.balance_type || 'ASSET',
    currency:row?.currency || wallet.ledgers.find(ledger => ledger.id === target.value)?.base_currency || 'CNY',
    institution:row?.institution || '',description:row?.description || '',icon:row?.icon || '',color:row?.color || '',
    sort_order:row?.sort_order || 0,is_investable:row?.is_investable || false,opened_on:row?.opened_on || null})
  formError.value = ''; open.value = true
}
async function save() {
  busy.value = true; formError.value = ''
  try {
    const data = {...fields,opened_on:fields.opened_on || null}
    if (editing.value) await api.put('/accounts/' + editing.value.id,data)
    else { await api.post('/accounts',{...data,ledger_id:target.value}); await wallet.refreshLedgers() }
    open.value = false; await load()
  } catch (err) { formError.value = errorMessage(err) }
  finally { busy.value = false }
}
async function archive(row: Account) {
  try { await ElMessageBox.confirm(wallet.tr('Archive this account and exclude any remaining balance from current valuation?', '归档账户并从当前估值中移除剩余余额？历史快照仍可查看。')) }
  catch { return }
  try { await api.post('/accounts/' + row.id + '/archive',{confirm_nonzero:true}); await load() }
  catch (err) { error.value = errorMessage(err) }
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ wallet.tr('Accounts','账户') }}</h1><p>{{ wallet.tr('Organize assets and liabilities by ledger.','按账本管理资产和负债账户。') }}</p></div><button class="button primary" :disabled="!available.length" @click="edit()"><Plus :size="18" />{{ wallet.tr('New account','新建账户') }}</button></div>
  <div class="filter-bar"><select v-model="filter" class="filter-input" :aria-label="wallet.tr('Ledger','账本')"><option value="">{{ wallet.tr('All ledgers','全部账本') }}</option><option v-for="row in wallet.ledgers" :key="row.id" :value="row.id">{{ row.name }}</option></select><label class="check-label"><input v-model="archived" type="checkbox" />{{ wallet.tr('Show archived accounts','显示已归档账户') }}</label></div>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  <div v-if="!groups.length" class="panel empty"><Landmark :size="34" /><p>{{ loading ? wallet.tr('Loading accounts…','正在读取账户…') : wallet.tr('No accounts in this view.','当前视图暂无账户。') }}</p><RouterLink v-if="!available.length" class="text-button" to="/ledgers">{{ wallet.tr('Go to ledgers','前往账本') }}</RouterLink></div>
  <article v-for="group in groups" :key="group.id" class="panel">
    <div class="panel-heading"><div><h2>{{ group.name }}</h2><p>{{ group.rows.length }} {{ wallet.tr('accounts','个账户') }}</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>{{ wallet.tr('Account','账户') }}</th><th>{{ wallet.tr('Type','类型') }}</th><th>{{ wallet.tr('Currency','原币') }}</th><th>{{ wallet.tr('Latest balance','最新余额') }}</th><th>{{ wallet.tr('Converted','折算金额') }}</th><th>{{ wallet.tr('Last snapshot','最近快照') }}</th><th>{{ wallet.tr('Actions','操作') }}</th></tr></thead>
    <tbody><tr v-for="row in group.rows" :key="row.id"><td><RouterLink :to="{path:'/analytics',query:{account:row.id}}">{{ row.name }}</RouterLink><small>{{ row.institution }}</small></td><td>{{ label(row.balance_type,wallet.english) }}<small>{{ row.type }}</small></td><td>{{ row.currency }}</td><td>{{ fmt(row.latest?.balance,row.currency) }}</td><td>{{ fmt(positions.get(row.id)?.converted,report?.currency || wallet.user!.base_currency) }}</td><td>{{ row.latest?.snapshot_date || '—' }}<small>{{ row.is_archived ? wallet.tr('Archived','已归档') : label(positions.get(row.id)?.status || 'MISSING',wallet.english) }}</small></td><td><div v-if="row.role !== 'VIEWER' && !row.is_archived" class="inline-actions"><button class="icon-button" :title="wallet.tr('Edit','编辑')" @click="edit(row)"><Pencil :size="16" /></button><button class="icon-button" :title="wallet.tr('Archive','归档')" @click="archive(row)"><Archive :size="17" /></button></div></td></tr></tbody></table></div>
  </article>
  <div v-if="offset || rows.length === limit" class="pagination"><button class="button secondary compact" :disabled="!offset" @click="offset -= limit">{{ wallet.tr('Previous','上一页') }}</button><button class="button secondary compact" :disabled="rows.length < limit" @click="offset += limit">{{ wallet.tr('Next','下一页') }}</button></div>
  <el-dialog v-model="open" :title="editing ? wallet.tr('Edit account','编辑账户') : wallet.tr('New account','新建账户')" width="min(580px, 94vw)">
    <form class="data-form" @submit.prevent="save">
      <div class="form-grid"><label>{{ wallet.tr('Ledger','账本') }}<select v-model="target" :disabled="!!editing" required><option v-for="row in wallet.ledgers.filter(item => item.id === target || available.includes(item))" :key="row.id" :value="row.id">{{ row.name }}</option></select></label><label>{{ wallet.tr('Name','名称') }}<input v-model.trim="fields.name" required maxlength="120" /></label></div>
      <div class="form-grid"><label>{{ wallet.tr('Account type','账户类型') }}<input v-model.trim="fields.type" maxlength="120" /></label><label>{{ wallet.tr('Classification','资产负债属性') }}<select v-model="fields.balance_type" :disabled="!!editing?.latest"><option value="ASSET">{{ wallet.tr('Asset','资产') }}</option><option value="LIABILITY">{{ wallet.tr('Liability','负债') }}</option></select></label></div>
      <div class="form-grid"><label>{{ wallet.tr('Currency','原始币种') }}<input v-model.trim="fields.currency" :disabled="!!editing?.latest" required pattern="[A-Za-z]{3}" maxlength="3" class="currency-input" /></label><label>{{ wallet.tr('Institution','金融机构') }}<input v-model.trim="fields.institution" maxlength="120" /></label></div>
      <div class="form-grid"><label>{{ wallet.tr('Opened on','开户日期') }}<input v-model="fields.opened_on" type="date" /></label><label>{{ wallet.tr('Sort order','排序') }}<input v-model.number="fields.sort_order" type="number" min="-32768" max="32767" required /></label></div>
      <label class="check-label"><input v-model="fields.is_investable" type="checkbox" />{{ wallet.tr('Investable asset','可投资资产') }}</label>
      <label>{{ wallet.tr('Notes','备注') }}<textarea v-model="fields.description" maxlength="2000"></textarea></label><p v-if="formError" class="notice error" role="alert">{{ formError }}</p><button class="button primary form-submit" :disabled="busy">{{ wallet.tr('Save account','保存账户') }}</button>
    </form>
  </el-dialog>
</template>
