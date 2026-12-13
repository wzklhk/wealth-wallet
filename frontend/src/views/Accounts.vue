<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, reactive, ref, watch } from 'vue'
import { Archive, ArrowDown, ArrowDownUp, ArrowUp, Filter, Landmark, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import { emptyAccountFilters, selectAccountRows, snapshotStatus, validateAmountRange } from '../account-table'
import type { AccountColumn, AccountRange, AccountSort } from '../account-table'
import { confirm } from '../confirm'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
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
const page = ref(0)
const pageSize = 100
const requestSize = 500
const filtersOpen = ref(false)
const draft = ref(emptyAccountFilters())
const filters = ref(emptyAccountFilters())
const filterError = ref('')
const sort = ref<AccountSort>()
const columns = [
  { key: 'name', label: 'common.account' },
  { key: 'type', label: 'common.type' },
  { key: 'currency', label: 'accounts.currency' },
  { key: 'balance', label: 'accounts.latestBalance' },
  { key: 'converted', label: 'common.converted' },
  { key: 'snapshot', label: 'accounts.lastSnapshot' },
] as const
const available = computed(() => wallet.ledgers.filter(row => row.role !== 'VIEWER' && !row.is_archived))
const positions = computed(() => new Map(report.value?.accounts.map(row => [row.id, row])))
const accountTypes = computed(() => [...new Set(rows.value.map(row => row.type))]
  .sort(new Intl.Collator(wallet.language).compare))
const accountStatus = (row: Account) => snapshotStatus(row, positions.value.get(row.id))
const statusLabel = (status: string) => status === 'ARCHIVED' ? t('common.archived') : enumLabel(status)
const sortAvailable = (column: AccountColumn) => !wallet.hidden || (column !== 'balance' && column !== 'converted')
const activeSort = computed(() => sort.value && sortAvailable(sort.value.column) ? sort.value : undefined)
const activeFilters = computed(() => wallet.hidden ? { ...filters.value, balance: { from: '', to: '' }, converted: { from: '', to: '' } }
  : filters.value)
const filtersApplied = computed(() => {
  const { name, type, currency, balance, converted, snapshot, snapshotStatus } = filters.value
  return Boolean(name || type !== null || currency || snapshotStatus ||
    [balance, converted, snapshot].some(({ from, to }) => from || to))
})
const matchingRows = computed(() => selectAccountRows(rows.value, positions.value, activeFilters.value, activeSort.value, wallet.language))
const lastPage = computed(() => Math.max(0, Math.ceil(matchingRows.value.length / pageSize) - 1))
watch(lastPage, value => { page.value = Math.min(page.value, value) })
const groups = computed(() => {
  const ledgerNames = new Map(wallet.ledgers.map(ledger => [ledger.id, ledger.name]))
  const pageGroups = new Map<number, Account[]>()
  const from = page.value * pageSize
  for (const row of matchingRows.value.slice(from, from + pageSize)) {
    const group = pageGroups.get(row.ledger_id)
    if (group) group.push(row)
    else pageGroups.set(row.ledger_id, [row])
  }
  return [...pageGroups].map(([id, rows]) => ({ id, name: ledgerNames.get(id) || String(id), rows }))
})

function toggleSort(column: AccountColumn) {
  if (sort.value?.column !== column) sort.value = { column, direction: 'ascending' }
  else if (sort.value.direction === 'ascending') sort.value = { column, direction: 'descending' }
  else sort.value = undefined
  page.value = 0
}

function applyFilters() {
  const trim = ({ from, to }: AccountRange) => ({ from: from.trim(), to: to.trim() })
  const balance = wallet.hidden ? filters.value.balance : trim(draft.value.balance)
  const converted = wallet.hidden ? filters.value.converted : trim(draft.value.converted)
  const snapshot = { ...draft.value.snapshot }
  const invalid = !wallet.hidden && (validateAmountRange(balance) || validateAmountRange(converted))
  if (invalid || (snapshot.from && snapshot.to && snapshot.from > snapshot.to)) {
    filterError.value = invalid || 'accounts.invalidSnapshotRange'
    return
  }
  filterError.value = ''
  filters.value = { ...draft.value, name: draft.value.name.trim(), balance, converted, snapshot }
  page.value = 0
}

function clearFilters() {
  draft.value = emptyAccountFilters()
  filters.value = emptyAccountFilters()
  filterError.value = ''
  page.value = 0
}

const fmt = (value: string | null | undefined, code: string | undefined) => money(value, code, wallet.language, wallet.hidden)
const fields = reactive<AccountFields>({name:'',currency:'',type:'',institution:'',description:'',
  icon:'',color:'',sort_order:0,is_investable:false,opened_on:null})
const defaultCurrency = (ledgerId: number | '') => wallet.ledgers.find(row => row.id === ledgerId)?.base_currency || wallet.baseCurrency
let epoch = 0
async function load() {
  const id = ++epoch
  error.value = ''; loading.value = true
  try {
    const params = { ledger_id: filter.value || undefined, include_archived: archived.value, limit: requestSize }
    const accounts: Account[] = []
    for (let offset = 0; ; offset += requestSize) {
      const { data } = await service.accounts<Account[]>({ params: { ...params, offset } })
      if (id !== epoch) return
      accounts.push(...data)
      if (data.length < requestSize) break
    }

    let valuation: Report | undefined
    try {
      const ledgerIds = [...new Set(accounts.map(row => row.ledger_id))]
      if (ledgerIds.length) {
        const result = await service.balanceSheet<Report>({ params: { ledger_id: ledgerIds, currency: wallet.baseCurrency } })
        valuation = result.data
      }
    } finally {
      if (id === epoch) {
        rows.value = accounts
        report.value = valuation
      }
    }
  } catch (err) { if (id === epoch) error.value = errorMessage(err) }
  finally { if (id === epoch) loading.value = false }
}
watch([filter, archived], () => { page.value = 0; load() }, { immediate: true })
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
    if (editing.value) await service.editAccount(editing.value.id,data)
    else { await service.createAccount({...data,ledger_id:target.value}); await wallet.refreshLedgers() }
    open.value = false; await load()
  } catch (err) { formError.value = errorMessage(err) }
  finally { busy.value = false }
}
async function archive(row: Account) {
  try { await confirm(t('accounts.confirmArchive')) }
  catch { return }
  try { await service.archiveAccount(row.id); await load() }
  catch (err) { error.value = errorMessage(err) }
}
async function remove(row: Account) {
  try { await confirm(t('accounts.confirmDelete', { name: row.name }), t('common.delete')) }
  catch { return }
  busy.value = true; error.value = ''
  try {
    await service.removeAccount(row.id)
    await load()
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
    <label v-if="wallet.capabilities.archive" class="check-label"><input v-model="archived" type="checkbox" />{{ t('accounts.showArchivedAccounts') }}</label>
    <button class="button secondary compact" type="button" :aria-expanded="filtersOpen" aria-controls="account-filters" @click="filtersOpen = !filtersOpen">
      <Filter :size="15" />{{ t('accounts.filterAccounts') }}
    </button>
    <button v-if="filtersApplied || filtersOpen" class="button subtle compact" type="button" @click="clearFilters">
      {{ t('analytics.resetQuery') }}
    </button>
  </div>
  <form v-show="filtersOpen" id="account-filters" class="panel account-filters" @submit.prevent="applyFilters">
    <div class="account-filter-grid">
      <label>{{ t('common.account') }}<input v-model="draft.name" type="search" :placeholder="t('accounts.accountSearch')" /></label>
      <label>{{ t('common.type') }}
        <el-select v-model="draft.type" :aria-label="t('common.type')" :placeholder="t('accounts.anyType')" filterable clearable
          :empty-values="[null, undefined]" :value-on-clear="null">
          <el-option v-for="type in accountTypes" :key="type" :label="type || t('accounts.noType')" :value="type" />
        </el-select>
      </label>
      <label>{{ t('accounts.currency') }}
        <CurrencySelect v-model="draft.currency" :label="t('accounts.currency')" :placeholder="t('common.allCurrencies')" clearable />
      </label>
      <template v-if="!wallet.hidden">
        <fieldset v-for="column in (['balance', 'converted'] as const)" :key="column">
          <legend>{{ t(column === 'balance' ? 'accounts.latestBalance' : 'common.converted') }}</legend>
          <div class="account-filter-range">
            <label>{{ t('accounts.minimum') }}<input v-model.trim="draft[column].from" inputmode="decimal" maxlength="400" /></label>
            <label>{{ t('accounts.maximum') }}<input v-model.trim="draft[column].to" inputmode="decimal" maxlength="400" /></label>
          </div>
        </fieldset>
      </template>
      <fieldset>
        <legend>{{ t('accounts.lastSnapshot') }}</legend>
        <div class="account-filter-range">
          <label>{{ t('analytics.startDate') }}<input v-model="draft.snapshot.from" type="date" /></label>
          <label>{{ t('analytics.endDate') }}<input v-model="draft.snapshot.to" type="date" /></label>
        </div>
        <el-select v-model="draft.snapshotStatus" :aria-label="t('accounts.snapshotStatus')" :empty-values="[null, undefined]">
          <el-option value="" :label="t('accounts.anySnapshotStatus')" />
          <el-option v-for="status in ['UPDATED', 'CARRIED_FORWARD', 'MISSING', 'ARCHIVED']" :key="status" :value="status" :label="statusLabel(status)" />
        </el-select>
      </fieldset>
    </div>
    <p v-if="wallet.hidden" class="muted">{{ t('analytics.amountsAreHidden') }}</p>
    <p v-if="filterError" class="notice error" role="alert">{{ t(filterError) }}</p>
    <button class="button primary compact" type="submit">{{ t('analytics.applyQuery') }}</button>
  </form>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  <div v-if="!groups.length" class="panel empty"><Landmark :size="34" /><p>{{ loading ? t('accounts.loadingAccounts') : t('accounts.noAccountsInThisView') }}</p><RouterLink v-if="!available.length" class="text-button" to="/ledgers">{{ t('common.goToLedgers') }}</RouterLink></div>
  <article v-for="group in groups" :key="group.id" class="panel">
    <div class="panel-heading"><div><h2>{{ group.name }}</h2><p>{{ t('common.accountCount', group.rows.length) }}</p></div></div>
    <div class="table-wrap"><table><thead><tr>
      <th v-for="column in columns" :key="column.key" scope="col" :aria-sort="activeSort?.column === column.key ? activeSort.direction : undefined">
        <button v-if="sortAvailable(column.key)" class="account-sort" type="button" @click="toggleSort(column.key)">
          {{ t(column.label) }}
          <component :is="activeSort?.column !== column.key ? ArrowDownUp : activeSort.direction === 'ascending' ? ArrowUp : ArrowDown"
            :size="14" aria-hidden="true" />
        </button>
        <template v-else>{{ t(column.label) }}</template>
      </th>
      <th scope="col">{{ t('common.actions') }}</th>
    </tr></thead>
    <tbody><tr v-for="row in group.rows" :key="row.id">
      <td><RouterLink :to="{path:'/analytics',query:{account:row.id}}">{{ row.name }}</RouterLink><small>{{ row.institution }}</small></td>
      <td>{{ row.type || '—' }}</td><td>{{ row.currency }}</td>
      <td>{{ fmt(row.latest?.balance ?? '0', row.latest?.currency) }}<small v-if="row.latest && row.latest.currency !== row.currency">{{ row.latest.currency }}</small></td>
      <td>{{ fmt(positions.get(row.id)?.converted, report?.currency || wallet.baseCurrency) }}</td>
      <td>{{ formatDate(row.latest?.snapshot_date, wallet.language) }}
        <small>{{ statusLabel(accountStatus(row)) }}</small>
      </td>
      <td><div v-if="row.role !== 'VIEWER'" class="inline-actions">
        <template v-if="!row.is_archived">
          <button class="icon-button" :title="t('common.edit')" @click="edit(row)"><Pencil :size="16" /></button>
          <button v-if="wallet.capabilities.archive" class="icon-button" :title="t('common.archive')" @click="archive(row)"><Archive :size="17" /></button>
        </template>
        <button class="icon-button danger" :title="t('common.delete')" :aria-label="t('common.delete')" :disabled="busy || loading" @click="remove(row)"><Trash2 :size="16" /></button>
      </div></td>
    </tr></tbody></table></div>
  </article>
  <div v-if="lastPage > 0" class="pagination">
    <button class="button secondary compact" :disabled="page === 0" @click="page--">{{ t('common.previous') }}</button>
    <button class="button secondary compact" :disabled="page === lastPage" @click="page++">{{ t('common.next') }}</button>
  </div>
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

<style scoped>
.account-filters { display: grid; justify-items: start; gap: 12px; padding: 16px 18px; }
.account-filter-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 14px; width: 100%; }
.account-filter-grid label { display: grid; align-content: start; gap: 5px; min-width: 0; }
.account-filter-grid fieldset { display: grid; min-width: 0; margin: 0; gap: 7px; border: 0; padding: 0; }
.account-filter-grid legend { padding: 0; }
.account-filter-range { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 112px), 1fr)); gap: 7px; }
.account-filter-range label { color: var(--muted); font-size: 12px; }
.account-filter-range input { width: 100%; min-height: 36px; font-size: 14px; }
.account-sort {
  display: inline-flex; align-items: center; gap: 6px; text-align: start; white-space: nowrap;
  color: inherit; background: none; border: 0; border-radius: 4px; padding: 0; font-weight: inherit;
}
.account-sort:hover, [aria-sort] .account-sort { color: var(--accent); }
</style>
