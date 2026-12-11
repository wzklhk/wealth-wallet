<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, reactive, ref, watch } from 'vue'
import { Archive, Landmark, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import { confirm } from '../confirm'
import { api, errorMessage } from '../api'
import CurrencySelect from '../components/CurrencySelect.vue'
import { formatDate, money } from '../format'
import { enumLabel } from '../i18n'
import { useWallet } from '../store'
import type { Account, AccountFields, Report } from '../types'

const { t } = useI18n()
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
const fmt = (value: string | null | undefined, code: string | undefined) => money(value, code, wallet.language, wallet.hidden)
const fields = reactive<AccountFields>({name:'',currency:'',type:'',institution:'',description:'',
  icon:'',color:'',sort_order:0,is_investable:false,opened_on:null})
const defaultCurrency = (ledgerId: number | '') => wallet.ledgers.find(row => row.id === ledgerId)?.base_currency || wallet.user!.base_currency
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
  Object.assign(fields,{name:row?.name || '',currency:row?.currency ?? defaultCurrency(target.value),type:row?.type || '',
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
  try { await confirm(t('accounts.confirmArchive')) }
  catch { return }
  try { await api.post('/accounts/' + row.id + '/archive',{confirm_nonzero:true}); await load() }
  catch (err) { error.value = errorMessage(err) }
}
async function remove(row: Account) {
  try { await confirm(t('accounts.confirmDelete', { name: row.name }), t('common.delete')) }
  catch { return }
  busy.value = true; error.value = ''
  try {
    await api.delete('/accounts/' + row.id)
    if (offset.value && rows.value.length === 1 && rows.value[0].id === row.id) offset.value -= limit
    else await load()
    await wallet.refreshLedgers()
  } catch (err) { error.value = errorMessage(err) }
  finally { busy.value = false }
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ t('common.accounts') }}</h1><p>{{ t('accounts.description') }}</p></div><button class="button primary" :disabled="!available.length" @click="edit()"><Plus :size="18" />{{ t('accounts.newAccount') }}</button></div>
  <div class="filter-bar">
    <el-select v-model="filter" class="filter-control" fit-input-width :empty-values="[null, undefined]" :aria-label="t('common.ledger')">
      <el-option value="" :label="t('common.allLedgers')" />
      <el-option v-for="row in wallet.ledgers" :key="row.id" :label="row.name" :value="row.id" />
    </el-select>
    <label class="check-label"><input v-model="archived" type="checkbox" />{{ t('accounts.showArchivedAccounts') }}</label>
  </div>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  <div v-if="!groups.length" class="panel empty"><Landmark :size="34" /><p>{{ loading ? t('accounts.loadingAccounts') : t('accounts.noAccountsInThisView') }}</p><RouterLink v-if="!available.length" class="text-button" to="/ledgers">{{ t('common.goToLedgers') }}</RouterLink></div>
  <article v-for="group in groups" :key="group.id" class="panel">
    <div class="panel-heading"><div><h2>{{ group.name }}</h2><p>{{ t('common.accountCount', group.rows.length) }}</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>{{ t('common.account') }}</th><th>{{ t('common.type') }}</th><th>{{ t('accounts.currency') }}</th><th>{{ t('accounts.latestBalance') }}</th><th>{{ t('common.converted') }}</th><th>{{ t('accounts.lastSnapshot') }}</th><th>{{ t('common.actions') }}</th></tr></thead>
    <tbody><tr v-for="row in group.rows" :key="row.id">
      <td><RouterLink :to="{path:'/analytics',query:{account:row.id}}">{{ row.name }}</RouterLink><small>{{ row.institution }}</small></td>
      <td>{{ row.type || '—' }}</td><td>{{ row.currency }}</td>
      <td>{{ fmt(row.latest?.balance ?? '0', row.latest?.currency) }}<small v-if="row.latest && row.latest.currency !== row.currency">{{ row.latest.currency }}</small></td>
      <td>{{ fmt(positions.get(row.id)?.converted, report?.currency || wallet.user!.base_currency) }}</td>
      <td>{{ formatDate(row.latest?.snapshot_date, wallet.language) }}
        <small v-if="row.is_archived">{{ t('common.archived') }}</small>
        <small v-else-if="positions.has(row.id) || !row.latest">{{ enumLabel(positions.get(row.id)?.status || 'MISSING') }}</small>
      </td>
      <td><div v-if="row.role !== 'VIEWER'" class="inline-actions">
        <template v-if="!row.is_archived">
          <button class="icon-button" :title="t('common.edit')" @click="edit(row)"><Pencil :size="16" /></button>
          <button class="icon-button" :title="t('common.archive')" @click="archive(row)"><Archive :size="17" /></button>
        </template>
        <button class="icon-button danger" :title="t('common.delete')" :aria-label="t('common.delete')" :disabled="busy || loading" @click="remove(row)"><Trash2 :size="16" /></button>
      </div></td>
    </tr></tbody></table></div>
  </article>
  <div v-if="offset || rows.length === limit" class="pagination"><button class="button secondary compact" :disabled="!offset" @click="offset -= limit">{{ t('common.previous') }}</button><button class="button secondary compact" :disabled="rows.length < limit" @click="offset += limit">{{ t('common.next') }}</button></div>
  <el-dialog v-model="open" :title="editing ? t('accounts.editAccount') : t('accounts.newAccount')" width="min(580px, 94vw)">
    <form class="data-form" @submit.prevent="save">
      <div class="form-grid">
        <label>{{ t('common.ledger') }}
          <el-select v-model="target" fit-input-width :disabled="!!editing" :aria-label="t('common.ledger')" aria-required="true" @change="fields.currency = defaultCurrency(target)">
            <el-option v-for="row in wallet.ledgers.filter(item => item.id === target || available.includes(item))" :key="row.id" :label="row.name" :value="row.id" />
          </el-select>
        </label>
        <label>{{ t('common.name') }}<input v-model.trim="fields.name" required maxlength="120" /></label>
      </div>
      <div class="form-grid"><label>{{ t('accounts.currency') }}<CurrencySelect v-model="fields.currency" :label="t('accounts.currency')" /></label><label>{{ t('common.accountType') }}<input v-model.trim="fields.type" maxlength="120" /></label></div>
      <label>{{ t('accounts.financialInstitution') }}<input v-model.trim="fields.institution" maxlength="120" /></label>
      <div class="form-grid"><label>{{ t('accounts.openedOn') }}<input v-model="fields.opened_on" type="date" /></label><label>{{ t('common.sortOrder') }}<input v-model.number="fields.sort_order" type="number" min="-32768" max="32767" required /></label></div>
      <label class="check-label"><input v-model="fields.is_investable" type="checkbox" />{{ t('accounts.investableAsset') }}</label>
      <label>{{ t('common.notes') }}<textarea v-model="fields.description" maxlength="2000"></textarea></label><p v-if="formError" class="notice error" role="alert">{{ formError }}</p><button class="button primary form-submit" :disabled="busy || !target || !fields.currency">{{ t('accounts.saveAccount') }}</button>
    </form>
  </el-dialog>
</template>
