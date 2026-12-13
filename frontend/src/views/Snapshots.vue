<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute } from 'vue-router'
import { ArrowLeft, CalendarClock, Save } from 'lucide-vue-next'
import { ElMessage } from 'element-plus'
import { confirm } from '../confirm'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
import CurrencySelect from '../components/CurrencySelect.vue'
import SnapshotHistory from '../components/SnapshotHistory.vue'
import { formatDate, localDate, money } from '../format'
import { useWallet } from '../store'
import type { Draft, LedgerTotals, Snapshot } from '../types'

const { t } = useI18n()
const wallet = useWallet()
const route = useRoute()
const batchMode = computed(() => route.query.mode === 'batch')
const day = ref(localDate())
const draft = ref<Draft[]>([])
const error = ref('')
const draftFailed = ref(false)
const draftLoading = ref(false)
const previewError = ref('')
const busy = ref(false)
const previews = ref<Array<LedgerTotals & {currency:string}>>([])
const changes = ref<Record<number,string | null>>({})
type SnapshotFields = Pick<Snapshot, 'balance' | 'currency' | 'notes'>
const edits = reactive<Record<string,SnapshotFields>>({})
const key = (id: number) => day.value + ':' + id
const groups = computed(() => [...new Set(draft.value.map(row => row.ledger_id))].map(id =>
  ({id,name:draft.value.find(row => row.ledger_id === id)?.ledger_name,rows:draft.value.filter(row => row.ledger_id === id)})))
const fmt = (value: string | null | undefined, code: string | undefined) => money(value,code,wallet.language,wallet.hidden)
const field = (row: Draft): SnapshotFields => edits[key(row.id)] || {
  balance:row.current?.balance ?? '',
  currency:row.current?.currency ?? row.currency,
  notes:row.current?.notes ?? '',
}
const changed = computed(() => draft.value.filter(row => {
  const edit = edits[key(row.id)]
  return edit && edit.balance !== '' && (!row.current || edit.balance !== row.current.balance ||
    edit.currency !== row.current.currency || edit.notes !== row.current.notes)
}))
const valid = computed(() => changed.value.every(row => /^-?\d+(?:\.\d+)?$/.test(field(row).balance)))
const items = computed(() => changed.value.map(row => ({
  account_id:row.id,snapshot_date:day.value,...field(row),
})))
if (wallet.capabilities.files) {
  watch(items, rows => { wallet.pendingBalances = rows.length > 0 })
  onBeforeUnmount(() => { wallet.pendingBalances = false })
  async function leaveBatch() {
    if (!wallet.pendingBalances) return
    try { await confirm(t('excel.leaveBatch')) } catch { return false }
    for (const id of Object.keys(edits)) delete edits[id]
  }
  onBeforeRouteLeave(leaveBatch)
  onBeforeRouteUpdate(leaveBatch)
}
let previewId = 0
let draftId = 0
let timer: ReturnType<typeof setTimeout> | undefined
function update(row: Draft, property: keyof SnapshotFields, value: string) {
  const id = key(row.id)
  if (!edits[id]) edits[id] = {...field(row)}
  edits[id][property] = property === 'balance' ? value.trim() : value
}
async function load() {
  const id = ++draftId
  draftFailed.value = false; error.value = ''
  draftLoading.value = Boolean(day.value)
  if (!day.value) return
  try {
    const result = await service.draft<Draft[]>({params:{day:day.value}})
    if (id === draftId) draft.value = result.data
  } catch (err) {
    if (id === draftId) { draftFailed.value = true; error.value = errorMessage(err) }
  } finally {
    if (id === draftId) draftLoading.value = false
  }
}
watch(day, () => { draft.value = []; if (batchMode.value) load() })
watch(batchMode, active => {
  if (active) { draft.value = []; load() }
}, { immediate: true })
watch([items,valid],() => {
  const id = ++previewId
  clearTimeout(timer); previews.value = []; changes.value = {}; previewError.value = ''
  if (!items.value.length || !valid.value) return
  timer = setTimeout(async () => {
    try {
      const result = await service.preview({items:items.value})
      if (id === previewId) {
        previews.value = result.data.ledgers
        changes.value = Object.fromEntries(result.data.changes.map((row: {id:number; change:string | null}) => [row.id,row.change]))
      }
    } catch (err) { if (id === previewId) previewError.value = errorMessage(err) }
  },250)
})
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
    await service.batch({items:payload,confirm_changes:replacing})
    for (const row of payload) delete edits[row.snapshot_date + ':' + row.account_id]
    await load()
    ElMessage.success(t(wallet.capabilities.files ? 'excel.applied' : 'snapshots.balancesSaved'))
  } catch (err) { error.value = errorMessage(err) }
  finally { busy.value = false }
}
function nextInput(event: KeyboardEvent) {
  const inputs = [...document.querySelectorAll<HTMLInputElement>('[data-balance-input]')]
  const index = inputs.indexOf(event.target as HTMLInputElement)
  const target = inputs[index + (event.shiftKey ? -1 : 1)]
  target?.focus(); target?.select()
}
</script>

<template>
  <template v-if="batchMode">
    <div class="page-heading">
      <h1>{{ t('snapshots.batchEntry') }}</h1>
      <div class="inline-actions">
        <RouterLink class="button secondary" to="/snapshots"><ArrowLeft :size="17" />{{ t('snapshots.history') }}</RouterLink>
        <button class="button primary" :disabled="!items.length || !valid || busy" @click="save">
          <Save :size="17" />{{ t('snapshots.saveBalances') }}<span v-if="items.length">· {{ items.length }}</span>
        </button>
      </div>
    </div>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <div class="filter-bar"><label class="filter-label filter-control">{{ t('snapshots.snapshotDate') }}<input v-model="day" type="date" :max="localDate()" :disabled="busy || wallet.pendingBalances" /></label><span class="muted">{{ t(wallet.pendingBalances ? 'excel.pending' : 'snapshots.entryHint') }}</span></div>
    <p v-if="!valid" class="notice error">{{ t('snapshots.invalidBalance') }}</p>
    <p v-if="previewError" class="notice warning">{{ previewError }}</p>
    <button v-if="draftFailed" class="button secondary" @click="load">{{ t('common.retry') }}</button>
    <div v-else-if="!draftLoading && !groups.length" class="panel empty"><CalendarClock :size="34" /><p>{{ t('snapshots.noEditableAccountsForThisDate') }}</p><RouterLink class="text-button" to="/accounts">{{ t('snapshots.goToAccounts') }}</RouterLink></div>
    <article v-for="group in groups" :key="group.id" class="panel">
      <div class="panel-heading"><div><h2>{{ group.name }}</h2><p>{{ t('common.accountCount', group.rows.length) }}</p></div></div>
      <div class="table-wrap"><table class="snapshot-table"><thead><tr><th>{{ t('common.account') }}</th><th>{{ t('snapshots.previousBalance') }}</th><th>{{ t('snapshots.currentBalance') }}</th><th>{{ t('common.currency') }}</th><th>{{ t('snapshots.change') }}</th><th>{{ t('common.notes') }}</th></tr></thead>
      <tbody><tr v-for="row in group.rows" :key="row.id"><td><strong>{{ row.name }}</strong><small v-if="row.current">{{ t('snapshots.saved') }}</small></td><td>{{ fmt(row.previous?.balance ?? '0', row.previous?.currency) }}<small v-if="row.previous">{{ row.previous.currency }} · {{ formatDate(row.previous.snapshot_date, wallet.language) }}</small><small v-else>{{ t('snapshots.noEarlierSnapshot') }}</small></td>
        <td><input :id="'balance-' + row.id" :type="wallet.hidden ? 'password' : 'text'" data-balance-input :aria-label="t('snapshots.balanceInput', { account: row.name })" :value="field(row).balance" placeholder="—" :disabled="busy" @input="update(row,'balance',($event.target as HTMLInputElement).value)" @keydown.enter.prevent="nextInput" /></td>
        <td>
          <CurrencySelect :label="t('snapshots.currencyInput', { account: row.name })" compact
            :model-value="field(row).currency" :disabled="busy" @update:model-value="update(row,'currency',$event)" />
        </td><td>{{ fmt(changes[row.id],field(row).currency) }}</td><td><input :aria-label="t('snapshots.notesInput', { account: row.name })" :value="field(row).notes" maxlength="2000" :disabled="busy" @input="update(row,'notes',($event.target as HTMLInputElement).value)" /></td></tr></tbody></table></div>
    </article>
    <article v-if="previews.length" class="panel"><div class="panel-heading"><div><h2>{{ t('snapshots.valuationPreview') }}</h2><p>{{ formatDate(day, wallet.language) }}</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>{{ t('common.ledger') }}</th><th>{{ t('common.assets') }}</th><th>{{ t('common.liabilities') }}</th><th>{{ t('common.netWorth') }}</th></tr></thead><tbody>
        <tr v-for="row in previews" :key="row.id"><td>{{ row.name }}<small v-if="!row.complete">{{ t('snapshots.incompleteValuation') }}</small></td><td>{{ fmt(row.assets,row.currency) }}</td><td>{{ fmt(row.liabilities,row.currency) }}</td><td>{{ fmt(row.net_worth,row.currency) }}</td></tr>
      </tbody></table></div>
    </article>
  </template>
  <SnapshotHistory v-else />
</template>
