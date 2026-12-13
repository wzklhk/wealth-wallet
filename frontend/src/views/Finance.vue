<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, reactive, ref, watch } from 'vue'
import { ArrowDownUp, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import { confirm } from '../confirm'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
import CurrencySelect from '../components/CurrencySelect.vue'
import { formatDate, localDate, money } from '../format'
import { enumLabel } from '../i18n'
import { useWallet } from '../store'
import type { Account, FinancialFields, FinancialRecord } from '../types'

const { t } = useI18n()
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
    rows.value = (await service.records<FinancialRecord[]>({params:{ledger_id:filter.value || undefined,
      start:month.value ? month.value + '-01' : undefined,end:month.value ? localDate(new Date(year,num,0)) : undefined,
      offset:offset.value,limit}})).data
  } catch (err) { error.value = errorMessage(err) }
}
watch([filter,month],() => { if (offset.value) offset.value = 0; else load() },{immediate:true})
watch(offset,load)
watch(() => fields.ledger_id,async id => {
  if (!id) return
  try { accounts.value = (await service.accounts<Account[]>({params:{ledger_id:id,include_archived:true}})).data }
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
async function save() {
  busy.value = true; formError.value = ''
  try {
    const data = {...fields,account_id:fields.granularity === 'MONTHLY' ? null : fields.account_id,
      record_date:fields.record_date.length === 7 ? fields.record_date + '-01' : fields.record_date}
    if (editing.value) await service.editRecord(editing.value.id,data)
    else await service.addRecord(data)
    open.value = false; await load()
  } catch (err) { formError.value = errorMessage(err) }
  finally { busy.value = false }
}
async function remove(row: FinancialRecord) {
  try { await confirm(t('finance.confirmDelete')) }
  catch { return }
  try { await service.removeRecord(row.id); await load() }
  catch (err) { error.value = errorMessage(err) }
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ t('common.financialRecords') }}</h1><p>{{ t('finance.description') }}</p></div><button class="button primary" :disabled="!writable.length" @click="edit()"><Plus :size="18" />{{ t('finance.newRecord') }}</button></div>
  <div class="filter-bar">
    <el-select v-model="filter" class="filter-control" fit-input-width :empty-values="[null, undefined]" :aria-label="t('common.ledger')">
      <el-option value="" :label="t('common.allLedgers')" />
      <el-option v-for="row in wallet.ledgers" :key="row.id" :label="row.name" :value="row.id" />
    </el-select>
    <label class="filter-label filter-control">{{ t('finance.month') }}<input v-model="month" type="month" /></label>
  </div>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  <div v-if="!rows.length" class="panel empty"><ArrowDownUp :size="34" /><p>{{ t('finance.noFinancialRecordsInThisView') }}</p></div>
  <article v-else class="panel table-wrap"><table><thead><tr><th>{{ t('common.date') }}</th><th>{{ t('common.ledger') }}</th><th>{{ t('common.type') }}</th><th>{{ t('common.category') }}</th><th>{{ t('common.amount') }}</th><th>{{ t('common.actions') }}</th></tr></thead>
    <tbody><tr v-for="row in rows" :key="row.id"><td>{{ formatDate(row.record_date, wallet.language, row.granularity === 'MONTHLY') }}<small>{{ enumLabel(row.granularity) }}</small></td><td>{{ names.get(row.ledger_id)?.name }}</td><td>{{ enumLabel(row.record_type) }}</td><td>{{ row.category || '—' }}<small>{{ row.description }}</small></td><td>{{ money(row.amount,row.currency,wallet.language,wallet.hidden) }}</td>
    <td><div v-if="names.get(row.ledger_id)?.role !== 'VIEWER'" class="inline-actions"><button class="icon-button" :title="t('common.edit')" @click="edit(row)"><Pencil :size="16" /></button><button class="icon-button" :title="t('common.delete')" @click="remove(row)"><Trash2 :size="16" /></button></div></td></tr></tbody></table></article>
  <div v-if="offset || rows.length === limit" class="pagination"><button class="button secondary compact" :disabled="!offset" @click="offset -= limit">{{ t('common.previous') }}</button><button class="button secondary compact" :disabled="rows.length < limit" @click="offset += limit">{{ t('common.next') }}</button></div>
  <el-dialog v-model="open" :title="editing ? t('finance.editRecord') : t('finance.newRecord')" width="min(580px, 94vw)">
    <form class="data-form" @submit.prevent="save">
      <div class="form-grid">
        <label>{{ t('common.ledger') }}
          <el-select v-model="fields.ledger_id" fit-input-width :disabled="!!editing" :aria-label="t('common.ledger')"
            @change="fields.account_id = null; fields.currency = names.get(fields.ledger_id)?.base_currency || fields.currency">
            <el-option v-for="row in wallet.ledgers.filter(item => item.id === fields.ledger_id || writable.includes(item))" :key="row.id" :label="row.name" :value="row.id" />
          </el-select>
        </label>
        <label>{{ t('finance.mode') }}
          <el-select v-model="fields.granularity" fit-input-width :aria-label="t('finance.mode')">
            <el-option v-for="value in ['MONTHLY','TRANSACTION']" :key="value" :label="enumLabel(value)" :value="value" />
          </el-select>
        </label>
      </div>
      <div class="form-grid">
        <label>{{ t('common.date') }}<input :type="fields.granularity === 'MONTHLY' ? 'month' : 'date'" :value="fields.granularity === 'MONTHLY' ? fields.record_date.slice(0,7) : fields.record_date.length === 7 ? fields.record_date + '-01' : fields.record_date" required @input="fields.record_date = ($event.target as HTMLInputElement).value" /></label>
        <label>{{ t('common.type') }}
          <el-select v-model="fields.record_type" fit-input-width :aria-label="t('common.type')">
            <el-option v-for="type in kinds" :key="type" :label="enumLabel(type)" :value="type" />
          </el-select>
        </label>
      </div>
      <label v-if="fields.granularity === 'TRANSACTION'">{{ t('finance.optionalAccount') }}
        <el-select v-model="fields.account_id" fit-input-width :empty-values="[undefined]" placeholder="—" :aria-label="t('finance.optionalAccount')">
          <el-option :value="null" label="—" />
          <el-option v-for="row in accounts" :key="row.id" :label="row.name" :value="row.id" />
        </el-select>
      </label>
      <div class="form-grid"><label>{{ t('common.amount') }}<input v-model.trim="fields.amount" :type="wallet.hidden ? 'password' : 'text'" inputmode="decimal" required /></label><label>{{ t('common.currency') }}<CurrencySelect v-model="fields.currency" :label="t('common.currency')" /></label></div>
      <label>{{ t('common.category') }}<input v-model.trim="fields.category" maxlength="120" /></label><label>{{ t('common.notes') }}<textarea v-model="fields.description" maxlength="2000"></textarea></label>
      <p v-if="formError" class="notice error" role="alert">{{ formError }}</p><button class="button primary form-submit" :disabled="busy">{{ t('finance.saveRecord') }}</button>
    </form>
  </el-dialog>
</template>
