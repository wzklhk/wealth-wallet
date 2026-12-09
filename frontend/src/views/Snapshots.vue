<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { CalendarClock, Pencil, Save } from 'lucide-vue-next'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, errorMessage } from '../api'
import { label, localDate, money } from '../format'
import { useWallet } from '../store'
import type { Account, Draft, LedgerTotals, Snapshot } from '../types'

const wallet = useWallet()
const tab = ref('update')
const day = ref(localDate())
const draft = ref<Draft[]>([])
const history = ref<Snapshot[]>([])
const accounts = ref<Account[]>([])
const filterAccount = ref<number | ''>('')
const offset = ref(0)
const limit = 100
const error = ref('')
const previewError = ref('')
const busy = ref(false)
const previews = ref<Array<LedgerTotals & {currency:string}>>([])
const changes = ref<Record<number,string | null>>({})
const edits = reactive<Record<string,{balance:string; notes:string}>>({})
const key = (id: number) => day.value + ':' + id
const groups = computed(() => [...new Set(draft.value.map(row => row.ledger_id))].map(id =>
  ({id,name:draft.value.find(row => row.ledger_id === id)?.ledger_name,rows:draft.value.filter(row => row.ledger_id === id)})))
const fmt = (value: string | null | undefined, code: string) => money(value,code,wallet.locale,wallet.hidden)
const field = (row: Draft) => edits[key(row.id)] || {balance:row.current?.balance || '',notes:row.current?.notes || ''}
const changed = computed(() => draft.value.filter(row => {
  const edit = edits[key(row.id)]
  return edit && edit.balance !== '' && (edit.balance !== row.current?.balance || edit.notes !== (row.current?.notes || ''))
}))
const valid = computed(() => changed.value.every(row => /^\d+(?:\.\d+)?$/.test(field(row).balance)))
const items = computed(() => changed.value.map(row => ({
  account_id:row.id,snapshot_date:day.value,balance:field(row).balance,notes:field(row).notes,
})))
const accountMap = computed(() => new Map(accounts.value.map(row => [row.id,row])))
let previewId = 0
let draftId = 0
let historyId = 0
let timer: ReturnType<typeof setTimeout> | undefined
function update(row: Draft, property: 'balance' | 'notes', event: Event) {
  const id = key(row.id)
  if (!edits[id]) edits[id] = {...field(row)}
  const value = (event.target as HTMLInputElement).value
  edits[id][property] = property === 'balance' ? value.trim() : value
}
async function load() {
  if (!day.value) return
  const id = ++draftId; error.value = ''
  try {
    const result = await api.get<Draft[]>('/snapshots/draft',{params:{day:day.value}})
    if (id === draftId) draft.value = result.data
  } catch (err) { if (id === draftId) error.value = errorMessage(err) }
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
    try { await ElMessageBox.confirm(wallet.tr('Save changes to existing snapshots? Historical reports will recalculate.','确认修改已有快照？历史报表将重新计算。')) }
    catch { return }
  }
  busy.value = true; error.value = ''
  try {
    await api.post('/snapshots/batch',{items:payload,confirm_changes:replacing})
    for (const row of payload) delete edits[row.snapshot_date + ':' + row.account_id]
    await load()
    ElMessage.success(wallet.tr('Balances saved','已保存余额'))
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
  edits[row.snapshot_date + ':' + row.account_id] = {balance:row.balance,notes:row.notes}
  setTimeout(() => document.getElementById('balance-' + row.account_id)?.focus(),350)
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ wallet.tr('Balance snapshots','余额快照') }}</h1><p>{{ wallet.tr('Enter confirmed balances or review earlier snapshots.','按日期批量录入实际余额，或查看历史快照。') }}</p></div><button v-if="tab === 'update'" class="button primary" :disabled="!items.length || !valid || busy" @click="save"><Save :size="17" />{{ wallet.tr('Save balances','保存余额') }}<span v-if="items.length">· {{ items.length }}</span></button></div>
  <div class="tabs"><button :class="{active:tab === 'update'}" @click="tab = 'update'">{{ wallet.tr('Update balances','更新余额') }}</button><button :class="{active:tab === 'history'}" @click="tab = 'history'">{{ wallet.tr('History','快照历史') }}</button></div>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  <template v-if="tab === 'update'">
    <div class="filter-bar"><label class="filter-label">{{ wallet.tr('Snapshot date','快照日期') }}<input v-model="day" type="date" :max="localDate()" :disabled="busy" /></label><span class="muted">{{ wallet.tr('Press Enter for the next row. Blank balances are skipped.','按 Enter 跳到下一行。留空的余额不会保存。') }}</span></div>
    <p v-if="!valid" class="notice error">{{ wallet.tr('Enter nonnegative numbers without separators.','请输入不含分隔符的非负金额。') }}</p>
    <p v-if="previewError" class="notice warning">{{ previewError }}</p>
    <div v-if="!groups.length" class="panel empty"><CalendarClock :size="34" /><p>{{ wallet.tr('No editable accounts for this date.','该日期暂无可编辑账户。') }}</p><RouterLink class="text-button" to="/accounts">{{ wallet.tr('Go to accounts','前往账户') }}</RouterLink></div>
    <article v-for="group in groups" :key="group.id" class="panel">
      <div class="panel-heading"><div><h2>{{ group.name }}</h2><p>{{ group.rows.length }} {{ wallet.tr('accounts','个账户') }}</p></div></div>
      <div class="table-wrap"><table class="snapshot-table"><thead><tr><th>{{ wallet.tr('Account','账户') }}</th><th>{{ wallet.tr('Currency','原币') }}</th><th>{{ wallet.tr('Previous balance','上期余额') }}</th><th>{{ wallet.tr('Current balance','本期余额') }}</th><th>{{ wallet.tr('Change','原币变化') }}</th><th>{{ wallet.tr('Notes','备注') }}</th></tr></thead>
      <tbody><tr v-for="row in group.rows" :key="row.id"><td><strong>{{ row.name }}</strong><small>{{ label(row.balance_type,wallet.english) }}<span v-if="row.current"> · {{ wallet.tr('Saved','已保存') }}</span></small></td><td>{{ row.currency }}</td><td>{{ fmt(row.previous?.balance,row.currency) }}<small>{{ row.previous?.snapshot_date || wallet.tr('No earlier balance','无上期余额') }}</small></td>
        <td><input :id="'balance-' + row.id" :type="wallet.hidden ? 'password' : 'text'" inputmode="decimal" data-balance-input :aria-label="row.name + ' ' + wallet.tr('balance','余额')" :value="field(row).balance" placeholder="—" :disabled="busy" @input="update(row,'balance',$event)" @keydown.enter.prevent="nextInput" /></td><td>{{ fmt(changes[row.id],row.currency) }}</td><td><input :aria-label="row.name + ' ' + wallet.tr('notes','备注')" :value="field(row).notes" maxlength="2000" :disabled="busy" @input="update(row,'notes',$event)" /></td></tr></tbody></table></div>
    </article>
    <article v-if="previews.length" class="panel"><div class="panel-heading"><div><h2>{{ wallet.tr('Valuation preview','估值预览') }}</h2><p>{{ day }}</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>{{ wallet.tr('Ledger','账本') }}</th><th>{{ wallet.tr('Assets','资产') }}</th><th>{{ wallet.tr('Liabilities','负债') }}</th><th>{{ wallet.tr('Net worth','净资产') }}</th></tr></thead><tbody>
        <tr v-for="row in previews" :key="row.id"><td>{{ row.name }}<small v-if="!row.complete">{{ wallet.tr('Incomplete valuation','估值不完整') }}</small></td><td>{{ fmt(row.assets,row.currency) }}</td><td>{{ fmt(row.liabilities,row.currency) }}</td><td>{{ fmt(row.net_worth,row.currency) }}</td></tr>
      </tbody></table></div>
    </article>
  </template>
  <template v-else>
    <div class="filter-bar"><select v-model="filterAccount" class="filter-input" :aria-label="wallet.tr('Account','账户')"><option value="">{{ wallet.tr('All accounts','全部账户') }}</option><option v-for="row in accounts" :key="row.id" :value="row.id">{{ row.name }} · {{ row.currency }}</option></select></div>
    <div v-if="!history.length" class="panel empty">{{ wallet.tr('No snapshots in this view.','当前视图暂无快照。') }}</div>
    <article v-else class="panel table-wrap"><table><thead><tr><th>{{ wallet.tr('Date','日期') }}</th><th>{{ wallet.tr('Account','账户') }}</th><th>{{ wallet.tr('Balance','余额') }}</th><th>{{ wallet.tr('Notes','备注') }}</th><th>{{ wallet.tr('Actions','操作') }}</th></tr></thead>
      <tbody><tr v-for="row in history" :key="row.id"><td>{{ row.snapshot_date }}</td><td>{{ accountMap.get(row.account_id)?.name || row.account_id }}</td><td>{{ fmt(row.balance,row.currency) }}</td><td>{{ row.notes || '—' }}</td><td><button v-if="accountMap.has(row.account_id) && accountMap.get(row.account_id)?.role !== 'VIEWER'" class="icon-button" :title="wallet.tr('Edit','编辑')" @click="edit(row)"><Pencil :size="16" /></button></td></tr></tbody></table></article>
    <div v-if="offset || history.length === limit" class="pagination"><button class="button secondary compact" :disabled="!offset" @click="offset -= limit">{{ wallet.tr('Previous','上一页') }}</button><button class="button secondary compact" :disabled="history.length < limit" @click="offset += limit">{{ wallet.tr('Next','下一页') }}</button></div>
  </template>
</template>
