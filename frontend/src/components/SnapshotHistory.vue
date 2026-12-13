<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { ChevronRight, Eye, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
import { confirm } from '../confirm'
import { formatDate, localDate, money } from '../format'
import { useWallet } from '../store'
import type { Snapshot } from '../types'
import CurrencySelect from './CurrencySelect.vue'

interface SnapshotAccount {
  id: number; name: string; currency: string; ledger_id: number; ledger_name: string
  can_write: boolean; opened_on: string | null; archived_at: string | null; ledger_archived_at: string | null
}
interface SnapshotDetails extends Snapshot { creator_name: string; created_at: string; updated_at: string }

const { t } = useI18n()
const wallet = useWallet()
const history = ref<Array<{ date: string; rows: Snapshot[] }>>([])
const accounts = ref<SnapshotAccount[]>([])
const ledgerId = ref<number | ''>('')
const accountId = ref<number | ''>('')
const offset = ref(0)
const pageSize = 20
const hasNext = ref(false)
const loading = ref(false)
const refsFailed = ref(false)
const busy = ref(false)
const error = shallowRef<unknown>()
const formError = shallowRef<unknown>()
const dialog = ref(false)
const editing = ref<Snapshot>()
const details = ref<SnapshotDetails>()
const form = reactive({ account_id: undefined as number | undefined, snapshot_date: '', balance: '', currency: '', notes: '' })
const accountMap = computed(() => new Map(accounts.value.map(row => [row.id, row])))
const ledgers = computed(() => new Map(accounts.value.map(row => [row.ledger_id, row.ledger_name])))
const filterAccounts = computed(() => accounts.value.filter(row => !ledgerId.value || row.ledger_id === ledgerId.value))
const writableAccounts = computed(() => accounts.value.filter(row => row.can_write))
const selectedAccount = computed(() => form.account_id === undefined ? undefined : accountMap.value.get(form.account_id))
const keepsDate = computed(() => editing.value?.account_id === form.account_id && editing.value?.snapshot_date === form.snapshot_date)
const maxDate = computed(() => {
  const archiveDate = [selectedAccount.value?.archived_at, selectedAccount.value?.ledger_archived_at]
    .filter((value): value is string => !!value).sort()[0]
  if (!archiveDate) return localDate()
  const day = new Date(archiveDate + 'T00:00:00Z')
  day.setUTCDate(day.getUTCDate() - 1)
  return day.toISOString().slice(0, 10)
})
const valid = computed(() => form.account_id && /^-?\d+(?:\.\d+)?$/.test(form.balance) && form.snapshot_date)
let requestId = 0

const accountLabel = (row: SnapshotAccount, includeLedger = true) =>
  `${includeLedger ? row.ledger_name + ' / ' : ''}${row.name} · ${row.currency}`
const amount = (row: Snapshot) => money(row.balance, row.currency, wallet.language, wallet.hidden)
const timestamp = (value: string) => new Intl.DateTimeFormat(wallet.language, {
  dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value + 'Z'))

async function loadAccounts() {
  refsFailed.value = false
  try { accounts.value = (await service.snapshotAccounts<SnapshotAccount[]>()).data }
  catch (err) { refsFailed.value = true; error.value = err }
}

async function loadHistory() {
  const id = ++requestId
  loading.value = true
  error.value = undefined
  try {
    const { data } = await service.snapshots<Snapshot[]>({ params: {
      ledger_id: ledgerId.value || undefined, account_id: accountId.value || undefined,
      paginate_by_date: true, offset: offset.value, limit: pageSize + 1,
    } })
    if (id !== requestId) return
    if (!data.length && offset.value) {
      offset.value = Math.max(0, offset.value - pageSize)
      return
    }
    const dates = new Map<string, Snapshot[]>()
    for (const row of data) {
      const rows = dates.get(row.snapshot_date)
      if (rows) rows.push(row)
      else dates.set(row.snapshot_date, [row])
    }
    history.value = [...dates].slice(0, pageSize).map(([date, rows]) => ({ date, rows }))
    hasNext.value = dates.size > pageSize
  } catch (err) { if (id === requestId) error.value = err }
  finally { if (id === requestId) loading.value = false }
}

function reload() { return Promise.all([loadHistory(), loadAccounts()]) }
onMounted(reload)
watch([ledgerId, accountId], () => {
  if (offset.value) offset.value = 0
  else loadHistory()
})
watch(offset, loadHistory)

function changeLedger(value: number | '') {
  ledgerId.value = value
  accountId.value = ''
}

function selectAccount(id: number) {
  form.account_id = id
  if (!editing.value) {
    form.currency = selectedAccount.value?.currency ?? wallet.baseCurrency
    form.snapshot_date = maxDate.value
  }
}

function openForm(row?: Snapshot) {
  details.value = undefined
  editing.value = row
  formError.value = undefined
  Object.assign(form, { account_id: row?.account_id, snapshot_date: row?.snapshot_date ?? localDate(),
    balance: row?.balance ?? '', currency: row?.currency ?? wallet.baseCurrency, notes: row?.notes ?? '' })
  if (!row && accountId.value && accountMap.value.get(accountId.value)?.can_write) selectAccount(accountId.value)
  dialog.value = true
}

async function view(row: Snapshot) {
  busy.value = true
  error.value = undefined
  try {
    details.value = (await service.details<SnapshotDetails>(row.id)).data
    dialog.value = true
  } catch (err) { error.value = err }
  finally { busy.value = false }
}

async function save() {
  if (!valid.value || busy.value) return
  busy.value = true
  formError.value = undefined
  try {
    if (editing.value) {
      try { await confirm(t('snapshots.confirmUpdate')) } catch { return }
      await service.editSnapshot(editing.value.id, { ...form })
    } else await service.addSnapshot({ ...form })
    dialog.value = false
    ElMessage.success(t(wallet.capabilities.files ? 'excel.applied' : 'snapshots.snapshotSaved'))
    await loadHistory()
  } catch (err) { formError.value = err }
  finally { busy.value = false }
}

async function remove(row: Snapshot) {
  busy.value = true
  error.value = undefined
  try {
    try { await confirm(t('snapshots.confirmDelete')) } catch { return }
    await service.removeSnapshot(row.id)
    ElMessage.success(t('snapshots.snapshotDeleted'))
    await loadHistory()
  } catch (err) { error.value = err }
  finally { busy.value = false }
}
</script>

<template>
  <div class="page-heading">
    <h1>{{ t('snapshots.balanceSnapshots') }}</h1>
    <div v-if="writableAccounts.length" class="inline-actions snapshot-actions">
      <RouterLink class="button secondary" :to="{ path: '/snapshots', query: { mode: 'batch' } }">
        {{ t('snapshots.batchEntry') }}
      </RouterLink>
      <button class="button primary" :disabled="busy" @click="openForm()">
        <Plus :size="17" />{{ t('snapshots.newSnapshot') }}
      </button>
    </div>
  </div>
  <div class="filter-bar">
    <el-select :model-value="ledgerId" class="filter-control" filterable :empty-values="[null, undefined]"
      :aria-label="t('common.ledger')" @change="changeLedger">
      <el-option value="" :label="t('common.allLedgers')" />
      <el-option v-for="[id, name] in ledgers" :key="id" :label="name" :value="id" />
    </el-select>
    <el-select v-model="accountId" class="filter-control" filterable :empty-values="[null, undefined]" :aria-label="t('common.account')">
      <el-option value="" :label="t('snapshots.allAccounts')" />
      <el-option v-for="row in filterAccounts" :key="row.id" :label="accountLabel(row, !ledgerId)" :value="row.id" />
    </el-select>
  </div>
  <p v-if="error" class="notice error" role="alert">{{ errorMessage(error) }}</p>
  <button v-if="error || refsFailed" class="button secondary compact" :disabled="loading || busy" @click="reload">{{ t('common.retry') }}</button>
  <div v-if="!loading && !error && !history.length" class="panel empty">{{ t('snapshots.noSnapshotsInThisView') }}</div>
  <div :aria-busy="loading">
    <details v-for="(group, index) in history" :key="group.date" class="panel snapshot-card" :open="index === 0">
      <summary class="snapshot-summary">
        <time :datetime="group.date">{{ formatDate(group.date, wallet.language) }}</time>
        <span class="muted">{{ t('common.accountCount', group.rows.length) }}</span>
        <ChevronRight :size="18" aria-hidden="true" />
      </summary>
      <div class="table-wrap"><table>
        <thead><tr>
          <th scope="col">{{ t('common.ledger') }}</th><th scope="col">{{ t('common.account') }}</th>
          <th scope="col">{{ t('common.balance') }}</th><th scope="col">{{ t('common.currency') }}</th>
          <th scope="col">{{ t('common.notes') }}</th><th scope="col">{{ t('common.actions') }}</th>
        </tr></thead>
        <tbody><tr v-for="row in group.rows" :key="row.id">
          <td>{{ accountMap.get(row.account_id)?.ledger_name }}</td>
          <td>{{ accountMap.get(row.account_id)?.name ?? row.account_id }}</td><td>{{ amount(row) }}</td>
          <td>{{ row.currency }}</td><td class="snapshot-notes">{{ row.notes || '—' }}</td>
          <td><div class="inline-actions">
            <button class="icon-button" :title="t('snapshots.viewSnapshot')" :aria-label="t('snapshots.viewSnapshot')" :disabled="busy || loading" @click="view(row)"><Eye :size="16" /></button>
            <template v-if="accountMap.get(row.account_id)?.can_write">
              <button class="icon-button" :title="t('common.edit')" :aria-label="t('common.edit')" :disabled="busy || loading" @click="openForm(row)"><Pencil :size="16" /></button>
              <button class="icon-button danger" :title="t('common.delete')" :aria-label="t('common.delete')" :disabled="busy || loading" @click="remove(row)"><Trash2 :size="16" /></button>
            </template>
          </div></td>
        </tr></tbody>
      </table></div>
    </details>
  </div>
  <div v-if="offset || hasNext" class="pagination">
    <button class="button secondary compact" :disabled="!offset || loading || busy" @click="offset -= pageSize">{{ t('common.previous') }}</button>
    <button class="button secondary compact" :disabled="!hasNext || loading || busy" @click="offset += pageSize">{{ t('common.next') }}</button>
  </div>

  <el-dialog v-model="dialog" width="min(560px, 94vw)" :show-close="!busy" :close-on-click-modal="!busy" :close-on-press-escape="!busy"
    :title="t(details ? 'snapshots.viewSnapshot' : editing ? 'snapshots.editSnapshot' : 'snapshots.newSnapshot')">
    <div v-if="details" class="data-form">
      <table><tbody>
        <tr><th scope="row">{{ t('common.ledger') }}</th><td>{{ accountMap.get(details.account_id)?.ledger_name }}</td></tr>
        <tr><th scope="row">{{ t('common.account') }}</th><td>{{ accountMap.get(details.account_id)?.name ?? details.account_id }}</td></tr>
        <tr><th scope="row">{{ t('snapshots.snapshotDate') }}</th><td>{{ formatDate(details.snapshot_date, wallet.language) }}</td></tr>
        <tr><th scope="row">{{ t('common.balance') }}</th><td>{{ amount(details) }} · {{ details.currency }}</td></tr>
        <tr><th scope="row">{{ t('common.notes') }}</th><td class="snapshot-notes">{{ details.notes || '—' }}</td></tr>
        <tr v-if="wallet.capabilities.audit"><th scope="row">{{ t('snapshots.createdBy') }}</th><td>{{ details.creator_name }}</td></tr>
        <tr v-if="wallet.capabilities.audit"><th scope="row">{{ t('snapshots.createdAt') }}</th><td>{{ timestamp(details.created_at) }}</td></tr>
        <tr v-if="wallet.capabilities.audit"><th scope="row">{{ t('snapshots.updatedAt') }}</th><td>{{ timestamp(details.updated_at) }}</td></tr>
      </tbody></table>
    </div>
    <form v-else class="data-form" @submit.prevent="save">
      <label>{{ t('common.account') }}
        <el-select :model-value="form.account_id" filterable :disabled="busy" :aria-label="t('common.account')" @change="selectAccount">
          <el-option v-for="row in writableAccounts" :key="row.id" :label="accountLabel(row)" :value="row.id" />
        </el-select>
      </label>
      <label>{{ t('snapshots.snapshotDate') }}<input v-model="form.snapshot_date" type="date" :min="keepsDate ? undefined : (selectedAccount?.opened_on ?? undefined)" :max="keepsDate ? undefined : maxDate" required :disabled="busy" /></label>
      <div class="form-grid">
        <label>{{ t('common.balance') }}<input v-model.trim="form.balance" :type="wallet.hidden ? 'password' : 'text'" inputmode="decimal" required :disabled="busy" /></label>
        <label>{{ t('common.currency') }}<CurrencySelect v-model="form.currency" :label="t('common.currency')" :disabled="busy" /></label>
      </div>
      <p v-if="form.balance && !/^-?\d+(?:\.\d+)?$/.test(form.balance)" class="notice error">{{ t('snapshots.invalidBalance') }}</p>
      <label>{{ t('common.notes') }}<textarea v-model="form.notes" rows="3" maxlength="2000" :disabled="busy" /></label>
      <p v-if="formError" class="notice error" role="alert">{{ errorMessage(formError) }}</p>
      <div class="inline-actions">
        <button type="button" class="button secondary" :disabled="busy" @click="dialog = false">{{ t('common.cancel') }}</button>
        <button class="button primary" :disabled="!valid || busy">{{ t('snapshots.saveSnapshot') }}</button>
      </div>
    </form>
  </el-dialog>
</template>

<style scoped>
.snapshot-actions { flex-wrap: wrap; }
.snapshot-card { overflow: hidden; }
.snapshot-summary {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 15px 18px;
  border-radius: inherit;
  cursor: pointer;
  list-style: none;
}
.snapshot-summary::-webkit-details-marker { display: none; }
.snapshot-summary:hover { background: var(--surface-alt); }
.snapshot-summary:focus-visible { outline: 3px solid var(--accent); outline-offset: -3px; }
.snapshot-summary time { flex: 1; font-weight: 650; }
.snapshot-summary svg { flex-shrink: 0; }
.snapshot-card[open] > .snapshot-summary svg { transform: rotate(90deg); }
.snapshot-card .table-wrap { border-top: 1px solid var(--border); border-radius: 0 0 14px 14px; }
.snapshot-card table { min-width: 580px; }
.snapshot-notes { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
