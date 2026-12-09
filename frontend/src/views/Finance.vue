<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ArrowDownUp, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import { ElMessageBox } from 'element-plus'
import { api, errorMessage } from '../api'
import { label, localDate, money } from '../format'
import { useWallet } from '../store'
import type { Account, FinancialFields, FinancialRecord } from '../types'

const wallet = useWallet()
const rows = ref<FinancialRecord[]>([])
const accounts = ref<Account[]>([])
const filter = ref<number | ''>('')
const month = ref('')
const offset = ref(0)
const limit = 100
const open = ref(false)
const editing = ref<FinancialRecord>()
const busy = ref(false)
const error = ref('')
const formError = ref('')
const writable = computed(() => wallet.ledgers.filter(row => row.role !== 'VIEWER' && !row.is_archived))
const names = computed(() => new Map(wallet.ledgers.map(row => [row.id,row])))
const kinds = ['INCOME','EXPENSE','INVESTMENT_GAIN','INVESTMENT_LOSS','TRANSFER_IN','TRANSFER_OUT','ADJUSTMENT']
const fields = reactive<FinancialFields>({ledger_id:0,account_id:null,record_date:localDate(),record_type:'INCOME',
  category:'',amount:'',currency:'CNY',granularity:'MONTHLY',description:''})
async function load() {
  error.value = ''
  try {
    const [year,num] = month.value.split('-').map(Number)
    rows.value = (await api.get<FinancialRecord[]>('/financial-records',{params:{ledger_id:filter.value || undefined,
      start:month.value ? month.value + '-01' : undefined,end:month.value ? localDate(new Date(year,num,0)) : undefined,
      offset:offset.value,limit}})).data
  } catch (err) { error.value = errorMessage(err) }
}
watch([filter,month],() => { if (offset.value) offset.value = 0; else load() },{immediate:true})
watch(offset,load)
watch(() => fields.ledger_id,async id => {
  if (!id) return
  try { accounts.value = (await api.get<Account[]>('/accounts',{params:{ledger_id:id,include_archived:true}})).data }
  catch (err) { formError.value = errorMessage(err) }
})
function edit(row?: FinancialRecord) {
  editing.value = row
  const ledger = row?.ledger_id || writable.value[0]?.id || 0
  Object.assign(fields,{ledger_id:ledger,account_id:row?.account_id ?? null,record_date:row?.record_date || localDate(),
    record_type:row?.record_type || 'INCOME',category:row?.category || '',amount:row?.amount || '',
    currency:row?.currency || names.value.get(ledger)?.base_currency || 'CNY',granularity:row?.granularity || 'MONTHLY',
    description:row?.description || ''})
  formError.value = ''; open.value = true
}
function accountChanged() {
  const account = accounts.value.find(row => row.id === fields.account_id)
  if (account) fields.currency = account.currency
}
async function save() {
  busy.value = true; formError.value = ''
  try {
    const data = {...fields,account_id:fields.granularity === 'MONTHLY' ? null : fields.account_id,
      record_date:fields.record_date.length === 7 ? fields.record_date + '-01' : fields.record_date}
    if (editing.value) await api.put('/financial-records/' + editing.value.id,data)
    else await api.post('/financial-records',data)
    open.value = false; await load()
  } catch (err) { formError.value = errorMessage(err) }
  finally { busy.value = false }
}
async function remove(row: FinancialRecord) {
  try { await ElMessageBox.confirm(wallet.tr('Delete this financial record?','删除这条财务记录？')) }
  catch { return }
  try { await api.delete('/financial-records/' + row.id); await load() }
  catch (err) { error.value = errorMessage(err) }
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ wallet.tr('Financial records','收支记录') }}</h1><p>{{ wallet.tr('Capture monthly summaries or individual transactions.','登记月度汇总或单笔财务记录。') }}</p></div><button class="button primary" :disabled="!writable.length" @click="edit()"><Plus :size="18" />{{ wallet.tr('New record','新增记录') }}</button></div>
  <div class="filter-bar"><select v-model="filter" class="filter-input" :aria-label="wallet.tr('Ledger','账本')"><option value="">{{ wallet.tr('All ledgers','全部账本') }}</option><option v-for="row in wallet.ledgers" :key="row.id" :value="row.id">{{ row.name }}</option></select><label class="filter-label">{{ wallet.tr('Month','月份') }}<input v-model="month" type="month" /></label></div>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  <div v-if="!rows.length" class="panel empty"><ArrowDownUp :size="34" /><p>{{ wallet.tr('No financial records in this view.','当前视图暂无财务记录。') }}</p></div>
  <article v-else class="panel table-wrap"><table><thead><tr><th>{{ wallet.tr('Date','日期') }}</th><th>{{ wallet.tr('Ledger','账本') }}</th><th>{{ wallet.tr('Type','类型') }}</th><th>{{ wallet.tr('Category','分类') }}</th><th>{{ wallet.tr('Amount','金额') }}</th><th>{{ wallet.tr('Actions','操作') }}</th></tr></thead>
    <tbody><tr v-for="row in rows" :key="row.id"><td>{{ row.granularity === 'MONTHLY' ? row.record_date.slice(0,7) : row.record_date }}<small>{{ label(row.granularity,wallet.english) }}</small></td><td>{{ names.get(row.ledger_id)?.name }}</td><td>{{ label(row.record_type,wallet.english) }}</td><td>{{ row.category || '—' }}<small>{{ row.description }}</small></td><td>{{ money(row.amount,row.currency,wallet.locale,wallet.hidden) }}</td>
    <td><div v-if="names.get(row.ledger_id)?.role !== 'VIEWER'" class="inline-actions"><button class="icon-button" :title="wallet.tr('Edit','编辑')" @click="edit(row)"><Pencil :size="16" /></button><button class="icon-button" :title="wallet.tr('Delete','删除')" @click="remove(row)"><Trash2 :size="16" /></button></div></td></tr></tbody></table></article>
  <div v-if="offset || rows.length === limit" class="pagination"><button class="button secondary compact" :disabled="!offset" @click="offset -= limit">{{ wallet.tr('Previous','上一页') }}</button><button class="button secondary compact" :disabled="rows.length < limit" @click="offset += limit">{{ wallet.tr('Next','下一页') }}</button></div>
  <el-dialog v-model="open" :title="editing ? wallet.tr('Edit record','编辑记录') : wallet.tr('New record','新增记录')" width="min(580px, 94vw)">
    <form class="data-form" @submit.prevent="save">
      <div class="form-grid"><label>{{ wallet.tr('Ledger','账本') }}<select v-model="fields.ledger_id" :disabled="!!editing" @change="fields.account_id = null; fields.currency = names.get(fields.ledger_id)?.base_currency || fields.currency"><option v-for="row in wallet.ledgers.filter(item => item.id === fields.ledger_id || writable.includes(item))" :key="row.id" :value="row.id">{{ row.name }}</option></select></label><label>{{ wallet.tr('Mode','记录方式') }}<select v-model="fields.granularity"><option v-for="value in ['MONTHLY','TRANSACTION']" :key="value" :value="value">{{ label(value,wallet.english) }}</option></select></label></div>
      <div class="form-grid"><label>{{ wallet.tr('Date','日期') }}<input :type="fields.granularity === 'MONTHLY' ? 'month' : 'date'" :value="fields.granularity === 'MONTHLY' ? fields.record_date.slice(0,7) : fields.record_date.length === 7 ? fields.record_date + '-01' : fields.record_date" required @input="fields.record_date = ($event.target as HTMLInputElement).value" /></label><label>{{ wallet.tr('Type','类型') }}<select v-model="fields.record_type"><option v-for="type in kinds" :key="type" :value="type">{{ label(type,wallet.english) }}</option></select></label></div>
      <label v-if="fields.granularity === 'TRANSACTION'">{{ wallet.tr('Account (optional)','关联账户（可选）') }}<select v-model="fields.account_id" @change="accountChanged"><option :value="null">—</option><option v-for="row in accounts" :key="row.id" :value="row.id">{{ row.name }} · {{ row.currency }}</option></select></label>
      <div class="form-grid"><label>{{ wallet.tr('Amount','金额') }}<input v-model.trim="fields.amount" :type="wallet.hidden ? 'password' : 'text'" inputmode="decimal" required /></label><label>{{ wallet.tr('Currency','币种') }}<input v-model.trim="fields.currency" class="currency-input" pattern="[A-Za-z]{3}" maxlength="3" required /></label></div>
      <label>{{ wallet.tr('Category','分类') }}<input v-model.trim="fields.category" maxlength="120" /></label><label>{{ wallet.tr('Notes','备注') }}<textarea v-model="fields.description" maxlength="2000"></textarea></label>
      <p v-if="formError" class="notice error" role="alert">{{ formError }}</p><button class="button primary form-submit" :disabled="busy">{{ wallet.tr('Save record','保存记录') }}</button>
    </form>
  </el-dialog>
</template>
