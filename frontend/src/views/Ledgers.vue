<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Archive, ArrowUpRight, Layers3, Pencil, Plus, Settings2, Users } from 'lucide-vue-next'
import { ElMessageBox } from 'element-plus'
import { api, errorMessage } from '../api'
import { label, money } from '../format'
import { useWallet } from '../store'
import type { Ledger, LedgerFields, Report, Role } from '../types'

const wallet = useWallet()
const showArchived = ref(false)
const cards = computed(() => wallet.ledgers.filter(row => showArchived.value || !row.is_archived))
const estimates = ref<Record<number, Report>>({})
const error = ref('')
const mode = ref('')
const open = ref(false)
const busy = ref(false)
const selected = ref<Ledger>()
const fields = reactive<LedgerFields>({name:'', type:'', description:'', base_currency:'CNY', icon:'', color:'#5b48e6'})
const prefs = reactive({include_in_total:true, is_hidden:false, sort_order:0})
const members = ref<Array<{username:string; display_name:string; role:Role; is_active:boolean}>>([])
const member = reactive({username:'', role:'VIEWER'})
const fmt = (value: string | null | undefined, code: string) => money(value, code, wallet.locale, wallet.hidden)
let epoch = 0
watch(cards, async rows => {
  const id = ++epoch
  const result = await Promise.allSettled(rows.filter(row => !row.is_archived).map(async row =>
    [row.id, (await api.get<Report>('/analytics/balance-sheet', {params:{ledger_id:row.id}})).data] as const))
  if (id === epoch) estimates.value = Object.fromEntries(result.flatMap(value => value.status === 'fulfilled' ? [value.value] : []))
}, {immediate:true})
async function run(action: () => Promise<void>) {
  error.value = ''; busy.value = true
  try { await action() } catch (err) { error.value = errorMessage(err) }
  finally { busy.value = false }
}
async function show(which: string, row?: Ledger) {
  selected.value = row; mode.value = which; open.value = true; error.value = ''
  if (which === 'form') Object.assign(fields, {name:row?.name || '', type:row?.type || '', description:row?.description || '',
    base_currency:row?.base_currency || wallet.user?.base_currency || 'CNY', icon:row?.icon || '', color:row?.color || '#5b48e6'})
  if (which === 'prefs' && row) Object.assign(prefs, {include_in_total:row.include_in_total,is_hidden:row.is_hidden,sort_order:row.sort_order})
  if (which === 'members') {
    members.value = []; member.username = ''; member.role = 'VIEWER'
    await run(loadMembers)
  }
}
const uri = () => '/ledgers/' + selected.value?.id
async function loadMembers() { members.value = (await api.get(uri() + '/members')).data }
function save() {
  return run(async () => {
    if (mode.value === 'prefs') await api.put(uri() + '/preferences', prefs)
    else if (selected.value) await api.put(uri(), fields)
    else await api.post('/ledgers', fields)
    open.value = false; await wallet.refreshLedgers()
  })
}
function saveMember() {
  return run(async () => {
    await api.put(uri() + '/members/' + encodeURIComponent(member.username), {role:member.role})
    member.username = ''; await loadMembers(); await wallet.refreshLedgers()
  })
}
async function removeMember(username: string) {
  try { await ElMessageBox.confirm(wallet.tr('Remove this member’s ledger access?', '移除此成员的账本访问权限？')) }
  catch { return }
  await run(async () => {
    await api.delete(uri() + '/members/' + encodeURIComponent(username))
    if (wallet.user?.username === username) open.value = false
    else await loadMembers()
    await wallet.refreshLedgers()
  })
}
async function archive(row: Ledger) {
  try { await ElMessageBox.confirm(wallet.tr('Archive this ledger and exclude its remaining balances from current valuation?', '归档账本并从当前估值中移除剩余余额？归档前的历史数据仍可查看。')) }
  catch { return }
  await run(async () => { await api.post('/ledgers/' + row.id + '/archive', {confirm_nonzero:true}); await wallet.refreshLedgers() })
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ wallet.tr('Ledgers','账本') }}</h1><p>{{ wallet.tr('Manage independent and shared ledgers.','管理独立账本和共享账本。') }}</p></div><button class="button primary" @click="show('form')"><Plus :size="18" />{{ wallet.tr('New ledger','新建账本') }}</button></div>
  <div class="filter-bar"><label class="check-label"><input v-model="showArchived" type="checkbox" />{{ wallet.tr('Show archived ledgers','显示已归档账本') }}</label></div>
  <p v-if="!open && error" class="notice error" role="alert">{{ error }}</p>
  <div v-if="!cards.length" class="panel empty"><Layers3 :size="34" /><p>{{ wallet.tr('No ledgers in this view.','当前视图暂无账本。') }}</p></div>
  <div v-else class="ledger-grid">
    <article v-for="row in cards" :key="row.id" class="panel ledger-card">
      <div class="ledger-card-top"><span class="ledger-icon" :style="{color:row.color}"><Layers3 :size="22" /></span><div><h2>{{ row.name }}</h2><p>{{ row.type || wallet.tr('Unclassified','未分类') }} · {{ row.base_currency }}</p></div><span class="tag">{{ row.is_archived ? wallet.tr('Archived','已归档') : label(row.role,wallet.english) }}</span></div>
      <p v-if="row.description">{{ row.description }}</p>
      <div class="ledger-value"><small>{{ wallet.tr('Net worth','净资产') }}</small><strong>{{ fmt(estimates[row.id]?.net_worth,row.base_currency) }}</strong></div>
      <div class="ledger-comparison"><span>{{ wallet.tr('Assets','资产') }} <strong>{{ fmt(estimates[row.id]?.assets,row.base_currency) }}</strong></span><span>{{ wallet.tr('Liabilities','负债') }} <strong>{{ fmt(estimates[row.id]?.liabilities,row.base_currency) }}</strong></span></div>
      <div class="ledger-meta">{{ row.member_count }} {{ wallet.tr('members','位成员') }} · {{ row.account_count }} {{ wallet.tr('accounts','个账户') }} · {{ row.updated_at.slice(0,10) }}</div>
      <div class="card-actions">
        <RouterLink class="button subtle compact" :to="{path:'/analytics',query:{ledger:row.id}}">{{ wallet.tr('Details','查看') }}<ArrowUpRight :size="15" /></RouterLink>
        <button class="icon-button" :title="wallet.tr('Preferences','账本偏好')" @click="show('prefs',row)"><Settings2 :size="17" /></button>
        <button class="icon-button" :title="wallet.tr('Members','成员')" @click="show('members',row)"><Users :size="17" /></button>
        <template v-if="row.role === 'OWNER'"><button class="icon-button" :title="wallet.tr('Edit','编辑')" @click="show('form',row)"><Pencil :size="16" /></button><button v-if="!row.is_archived" class="icon-button" :title="wallet.tr('Archive','归档')" @click="archive(row)"><Archive :size="17" /></button></template>
      </div>
    </article>
  </div>
  <el-dialog v-model="open" :title="mode === 'prefs' ? wallet.tr('Ledger preferences','账本偏好') : mode === 'members' ? wallet.tr('Ledger members','账本成员') : selected ? wallet.tr('Edit ledger','编辑账本') : wallet.tr('New ledger','新建账本')" width="min(540px, 94vw)">
    <form v-if="mode === 'form'" class="data-form" @submit.prevent="save">
      <label>{{ wallet.tr('Name','名称') }}<input v-model.trim="fields.name" required maxlength="120" /></label>
      <div class="form-grid"><label>{{ wallet.tr('Ledger type','账本类型') }}<input v-model.trim="fields.type" maxlength="120" list="ledger-types" /><datalist id="ledger-types"><option v-for="item in [...new Set(wallet.ledgers.map(row => row.type))].filter(Boolean)" :key="item" :value="item" /></datalist></label><label>{{ wallet.tr('Base currency','统计币种') }}<input v-model.trim="fields.base_currency" required pattern="[A-Za-z]{3}" maxlength="3" class="currency-input" /></label></div>
      <div class="form-grid"><label>{{ wallet.tr('Icon label','图标标识') }}<input v-model.trim="fields.icon" maxlength="120" /></label><label>{{ wallet.tr('Color','颜色') }}<input v-model="fields.color" type="color" /></label></div>
      <label>{{ wallet.tr('Description','描述') }}<textarea v-model="fields.description" maxlength="2000"></textarea></label>
      <button class="button primary form-submit" :disabled="busy">{{ wallet.tr('Save ledger','保存账本') }}</button>
    </form>
    <form v-else-if="mode === 'prefs'" class="data-form" @submit.prevent="save">
      <label class="check-label"><input v-model="prefs.include_in_total" type="checkbox" />{{ wallet.tr('Include in my overview','纳入我的财富总览') }}</label><label class="check-label"><input v-model="prefs.is_hidden" type="checkbox" />{{ wallet.tr('Hide details by default','默认收起明细') }}</label>
      <label>{{ wallet.tr('Sort order','排序') }}<input v-model.number="prefs.sort_order" type="number" min="-32768" max="32767" required /></label><button class="button primary form-submit" :disabled="busy">{{ wallet.tr('Save preferences','保存偏好') }}</button>
    </form>
    <template v-else>
      <ul class="member-list"><li v-for="item in members" :key="item.username"><div><strong>{{ item.display_name }}</strong><small>{{ item.username }} · {{ item.is_active ? label(item.role,wallet.english) : wallet.tr('Disabled','已禁用') }}</small></div><button v-if="selected?.role === 'OWNER'" class="text-button danger" @click="removeMember(item.username)">{{ wallet.tr('Remove','移除') }}</button></li></ul>
      <form v-if="selected?.role === 'OWNER'" class="data-form" @submit.prevent="saveMember"><div class="form-grid"><label>{{ wallet.tr('Existing username','已有用户名') }}<input v-model.trim="member.username" required /></label><label>{{ wallet.tr('Role','权限') }}<select v-model="member.role"><option v-for="role in ['OWNER','EDITOR','VIEWER']" :key="role" :value="role">{{ label(role,wallet.english) }}</option></select></label></div><button class="button primary form-submit" :disabled="busy">{{ wallet.tr('Set member role','设置成员权限') }}</button></form>
    </template>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  </el-dialog>
</template>
