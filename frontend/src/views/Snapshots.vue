<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { CalendarClock, Pencil, Save } from 'lucide-vue-next'
import { ElMessage, ElSelectV2 } from 'element-plus'
import 'element-plus/es/components/select-v2/style/css'
import { confirm } from '../confirm'
import { api, errorMessage } from '../api'
import { formatDate, localDate, money } from '../format'
import { enumLabel } from '../i18n'
import { useWallet } from '../store'
import type { Account, Draft, Language, LedgerTotals, Snapshot } from '../types'

const { t } = useI18n()
const wallet = useWallet()
const tab = ref('update')
const day = ref(localDate())
const draft = ref<Draft[]>([])
type CurrencyNames = Record<string, Record<Language, string>>
const currencyNames = ref<CurrencyNames>({})
const history = ref<Snapshot[]>([])
const accounts = ref<Account[]>([])
const filterAccount = ref<number | ''>('')
const offset = ref(0)
const limit = 100
const error = ref('')
const draftFailed = ref(false)
const previewError = ref('')
const busy = ref(false)
const previews = ref<Array<LedgerTotals & {currency:string}>>([])
const changes = ref<Record<number,string | null>>({})
type SnapshotFields = Pick<Snapshot, 'balance' | 'currency' | 'notes'>
const edits = reactive<Record<string,SnapshotFields>>({})
const key = (id: number) => day.value + ':' + id
const groups = computed(() => [...new Set(draft.value.map(row => row.ledger_id))].map(id =>
  ({id,name:draft.value.find(row => row.ledger_id === id)?.ledger_name,rows:draft.value.filter(row => row.ledger_id === id)})))
const currencyOptions = computed(() => Object.entries(currencyNames.value).map(([code, names]) =>
  ({ value: code, label: `${code} · ${names[wallet.language]}` })))
const fmt = (value: string | null | undefined, code: string | undefined) => money(value,code,wallet.language,wallet.hidden)
const field = (row: Draft): SnapshotFields => edits[key(row.id)] || {
  balance:row.current?.balance ?? '',
  currency:row.current?.currency ?? row.previous?.currency ?? row.ledger_base_currency,
  notes:row.current?.notes ?? '',
}
const changed = computed(() => draft.value.filter(row => {
  const edit = edits[key(row.id)]
  return edit && edit.balance !== '' && (!row.current || edit.balance !== row.current.balance ||
    edit.currency !== row.current.currency || edit.notes !== row.current.notes)
}))
const valid = computed(() => changed.value.every(row => /^\d+(?:\.\d+)?$/.test(field(row).balance)))
const items = computed(() => changed.value.map(row => ({
  account_id:row.id,snapshot_date:day.value,...field(row),
})))
const accountMap = computed(() => new Map(accounts.value.map(row => [row.id,row])))
let previewId = 0
let draftId = 0
let historyId = 0
let timer: ReturnType<typeof setTimeout> | undefined
function update(row: Draft, property: keyof SnapshotFields, value: string) {
  const id = key(row.id)
  if (!edits[id]) edits[id] = {...field(row)}
  edits[id][property] = property === 'balance' ? value.trim() : value
}
async function load() {
  const id = ++draftId
  draftFailed.value = false; error.value = ''
  if (!day.value) return
  try {
    const [result, names] = await Promise.all([
      api.get<Draft[]>('/snapshots/draft',{params:{day:day.value}}),
      Object.keys(currencyNames.value).length ? currencyNames.value :
        api.get<CurrencyNames>('/currencies/names').then(result => result.data),
    ])
    if (id === draftId) {
      currencyNames.value = names
      draft.value = result.data
    }
  } catch (err) {
    if (id === draftId) { draftFailed.value = true; error.value = errorMessage(err) }
  }
}
async function loadHistory() {
  const id = ++historyId; error.value = ''
  try {
    const [refs,result] = await Promise.all([
      api.get<Account[]>('/accounts',{params:{include_archived:true}}),
      api.get<Snapshot[]>('/snapshots',{params:{account_id:filterAccount.value || undefined,offset:offset.value,limit}}),
    ])
    if (id === historyId) { accounts.value = refs.data; history.value = result.data }
  } catch (err) { if (id === historyId) error.value = errorMessage(err) }
}
watch(day,() => { draft.value = []; load() })
watch(tab,value => { if (value === 'history') loadHistory() })
watch(filterAccount,() => { if (offset.value) offset.value = 0; else loadHistory() })
watch(offset,loadHistory)
watch([items,valid],() => {
  const id = ++previewId
  clearTimeout(timer); previews.value = []; changes.value = {}; previewError.value = ''
  if (!items.value.length || !valid.value) return
  timer = setTimeout(async () => {
    try {
      const result = await api.post('/snapshots/preview',{items:items.value})
      if (id === previewId) {
        previews.value = result.data.ledgers
        changes.value = Object.fromEntries(result.data.changes.map((row: {id:number; change:string | null}) => [row.id,row.change]))
      }
    } catch (err) { if (id === previewId) previewError.value = errorMessage(err) }
  },250)
})
onMounted(load)
onBeforeUnmount(() => clearTimeout(timer))
async function save() {
  if (!items.value.length || !valid.value) return
  const payload = [...items.value]
  const replacing = changed.value.some(row => row.current)
  if (replacing) {
    try { await confirm(t('snapshots.confirmUpdate')) }
    catch { return }
  }
  busy.value = true; error.value = ''
  try {
    await api.post('/snapshots/batch',{items:payload,confirm_changes:replacing})
    for (const row of payload) delete edits[row.snapshot_date + ':' + row.account_id]
    await load()
    ElMessage.success(t('snapshots.balancesSaved'))
  } catch (err) { error.value = errorMessage(err) }
  finally { busy.value = false }
}
function nextInput(event: KeyboardEvent) {
  const inputs = [...document.querySelectorAll<HTMLInputElement>('[data-balance-input]')]
  const index = inputs.indexOf(event.target as HTMLInputElement)
  const target = inputs[index + (event.shiftKey ? -1 : 1)]
  target?.focus(); target?.select()
}
function edit(row: Snapshot) {
  day.value = row.snapshot_date; tab.value = 'update'
  edits[row.snapshot_date + ':' + row.account_id] = {balance:row.balance,currency:row.currency,notes:row.notes}
  setTimeout(() => document.getElementById('balance-' + row.account_id)?.focus(),350)
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ t('snapshots.balanceSnapshots') }}</h1><p>{{ t('snapshots.description') }}</p></div><button v-if="tab === 'update'" class="button primary" :disabled="!items.length || !valid || busy" @click="save"><Save :size="17" />{{ t('snapshots.saveBalances') }}<span v-if="items.length">· {{ items.length }}</span></button></div>
  <div class="tabs"><button :class="{active:tab === 'update'}" @click="tab = 'update'">{{ t('common.updateBalances') }}</button><button :class="{active:tab === 'history'}" @click="tab = 'history'">{{ t('snapshots.history') }}</button></div>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  <template v-if="tab === 'update'">
    <div class="filter-bar"><label class="filter-label">{{ t('snapshots.snapshotDate') }}<input v-model="day" type="date" :max="localDate()" :disabled="busy" /></label><span class="muted">{{ t('snapshots.entryHint') }}</span></div>
    <p v-if="!valid" class="notice error">{{ t('snapshots.invalidBalance') }}</p>
    <p v-if="previewError" class="notice warning">{{ previewError }}</p>
    <button v-if="draftFailed" class="button secondary" @click="load">{{ t('common.retry') }}</button>
    <div v-else-if="!groups.length" class="panel empty"><CalendarClock :size="34" /><p>{{ t('snapshots.noEditableAccountsForThisDate') }}</p><RouterLink class="text-button" to="/accounts">{{ t('snapshots.goToAccounts') }}</RouterLink></div>
    <article v-for="group in groups" :key="group.id" class="panel">
      <div class="panel-heading"><div><h2>{{ group.name }}</h2><p>{{ t('common.accountCount', group.rows.length) }}</p></div></div>
      <div class="table-wrap"><table class="snapshot-table"><thead><tr><th>{{ t('common.account') }}</th><th>{{ t('snapshots.previousBalance') }}</th><th>{{ t('snapshots.currentBalance') }}</th><th>{{ t('common.currency') }}</th><th>{{ t('snapshots.change') }}</th><th>{{ t('common.notes') }}</th></tr></thead>
      <tbody><tr v-for="row in group.rows" :key="row.id"><td><strong>{{ row.name }}</strong><small>{{ enumLabel(row.balance_type) }}<span v-if="row.current"> · {{ t('snapshots.saved') }}</span></small></td><td>{{ fmt(row.previous?.balance,row.previous?.currency) }}<small v-if="row.previous">{{ row.previous.currency }} · {{ formatDate(row.previous.snapshot_date, wallet.language) }}</small><small v-else>{{ t('snapshots.noEarlierBalance') }}</small></td>
        <td><input :id="'balance-' + row.id" :type="wallet.hidden ? 'password' : 'text'" inputmode="decimal" data-balance-input :aria-label="t('snapshots.balanceInput', { account: row.name })" :value="field(row).balance" placeholder="—" :disabled="busy" @input="update(row,'balance',($event.target as HTMLInputElement).value)" @keydown.enter.prevent="nextInput" /></td>
        <td>
          <ElSelectV2 class="snapshot-currency" :aria-label="t('snapshots.currencyInput', { account: row.name })"
            :model-value="field(row).currency" :options="currencyOptions" :fit-input-width="300" :disabled="busy"
            filterable @update:model-value="update(row,'currency',$event)">
            <template #label="{ value }">{{ value }}</template>
          </ElSelectV2>
        </td><td>{{ fmt(changes[row.id],field(row).currency) }}</td><td><input :aria-label="t('snapshots.notesInput', { account: row.name })" :value="field(row).notes" maxlength="2000" :disabled="busy" @input="update(row,'notes',($event.target as HTMLInputElement).value)" /></td></tr></tbody></table></div>
    </article>
    <article v-if="previews.length" class="panel"><div class="panel-heading"><div><h2>{{ t('snapshots.valuationPreview') }}</h2><p>{{ formatDate(day, wallet.language) }}</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>{{ t('common.ledger') }}</th><th>{{ t('common.assets') }}</th><th>{{ t('common.liabilities') }}</th><th>{{ t('common.netWorth') }}</th></tr></thead><tbody>
        <tr v-for="row in previews" :key="row.id"><td>{{ row.name }}<small v-if="!row.complete">{{ t('snapshots.incompleteValuation') }}</small></td><td>{{ fmt(row.assets,row.currency) }}</td><td>{{ fmt(row.liabilities,row.currency) }}</td><td>{{ fmt(row.net_worth,row.currency) }}</td></tr>
      </tbody></table></div>
    </article>
  </template>
  <template v-else>
    <div class="filter-bar"><select v-model="filterAccount" class="filter-input" :aria-label="t('common.account')"><option value="">{{ t('snapshots.allAccounts') }}</option><option v-for="row in accounts" :key="row.id" :value="row.id">{{ row.name }}</option></select></div>
    <div v-if="!history.length" class="panel empty">{{ t('snapshots.noSnapshotsInThisView') }}</div>
    <article v-else class="panel table-wrap"><table><thead><tr><th>{{ t('common.date') }}</th><th>{{ t('common.account') }}</th><th>{{ t('common.balance') }}</th><th>{{ t('common.currency') }}</th><th>{{ t('common.notes') }}</th><th>{{ t('common.actions') }}</th></tr></thead>
      <tbody><tr v-for="row in history" :key="row.id"><td>{{ formatDate(row.snapshot_date, wallet.language) }}</td><td>{{ accountMap.get(row.account_id)?.name || row.account_id }}</td><td>{{ fmt(row.balance,row.currency) }}</td><td>{{ row.currency }}</td><td>{{ row.notes || '—' }}</td><td><button v-if="accountMap.has(row.account_id) && accountMap.get(row.account_id)?.role !== 'VIEWER'" class="icon-button" :title="t('common.edit')" @click="edit(row)"><Pencil :size="16" /></button></td></tr></tbody></table></article>
    <div v-if="offset || history.length === limit" class="pagination"><button class="button secondary compact" :disabled="!offset" @click="offset -= limit">{{ t('common.previous') }}</button><button class="button secondary compact" :disabled="history.length < limit" @click="offset += limit">{{ t('common.next') }}</button></div>
  </template>
</template>
