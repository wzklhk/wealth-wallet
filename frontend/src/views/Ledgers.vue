<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, reactive, ref, watch } from 'vue'
import { Archive, ArrowUpRight, Layers3, Pencil, Plus, Settings2, Trash2, Users } from 'lucide-vue-next'
import { ElAutocomplete } from 'element-plus'
import 'element-plus/es/components/autocomplete/style/css'
import { confirm } from '../confirm'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
import CurrencySelect from '../components/CurrencySelect.vue'
import GridLayoutPicker from '../components/GridLayoutPicker.vue'
import LedgerIcon from '../components/LedgerIcon.vue'
import { formatDate, money } from '../format'
import { isGridColumns, type GridColumns } from '../grid-layout'
import { enumLabel } from '../i18n'
import { useWallet } from '../store'
import type { Ledger, LedgerFields, Report, Role } from '../types'

const { t } = useI18n()
const wallet = useWallet()
const showArchived = ref(false)
const cards = computed(() => wallet.ledgers.filter(row => showArchived.value || !row.is_archived))
const layoutKey = computed(() => wallet.user ? `wealth-ledger-layout:${wallet.user.id}` : '')
const layout = ref<GridColumns>(2)
const estimates = ref<Record<number, Report>>({})
const error = ref('')
const mode = ref('')
const open = ref(false)
const busy = ref(false)
const selected = ref<Ledger>()
const fields = reactive<LedgerFields>({name:'', type:'', description:'', base_currency:'CNY', icon:'', color:'#5b48e6'})
const iconOptions = [
  ['', 'defaultIcon'], ['💰', 'moneyIcon'], ['🏠', 'homeIcon'], ['🏦', 'bankIcon'],
  ['💳', 'cardIcon'], ['💼', 'workIcon'], ['📈', 'investmentsIcon'], ['🎯', 'goalIcon'],
  ['🛒', 'shoppingIcon'], ['✈️', 'travelIcon'], ['🎓', 'educationIcon'], ['🎁', 'giftIcon'],
] as const
const prefs = reactive({include_in_total:true, is_hidden:false, sort_order:0})
const members = ref<Array<{username:string; display_name:string; role:Role; is_active:boolean}>>([])
const member = reactive({username:'', role:'VIEWER' as Role})
const fmt = (value: string | null | undefined, code: string) => money(value, code, wallet.language, wallet.hidden)

watch(layoutKey, key => {
  layout.value = window.matchMedia('(min-width: 1250px)').matches ? 3
    : window.matchMedia('(max-width: 470px)').matches ? 1 : 2
  try {
    const columns = Number(key ? localStorage.getItem(key) : null)
    if (isGridColumns(columns)) layout.value = columns
  } catch { /* The page uses its default layout if storage is unavailable. */ }
}, { immediate: true })

function setLayout(columns: GridColumns) {
  layout.value = columns
  try {
    if (layoutKey.value) localStorage.setItem(layoutKey.value, String(columns))
  } catch { /* Keep the selection for the current visit. */ }
}

function suggestLedgerTypes(query: string) {
  const types = new Set(wallet.ledgers.map(ledger => ledger.type).filter(Boolean))
  return [...types].filter(type => type.toLowerCase().includes(query.toLowerCase())).map(value => ({ value }))
}
let epoch = 0
watch(cards, async rows => {
  const id = ++epoch
  const result = await Promise.allSettled(rows.filter(row => !row.is_archived).map(async row =>
    [row.id, (await service.balanceSheet<Report>({params:{ledger_id:row.id}})).data] as const))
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
    base_currency:row?.base_currency || wallet.baseCurrency, icon:row?.icon || '', color:row?.color || '#5b48e6'})
  if (which === 'prefs' && row) Object.assign(prefs, {include_in_total:row.include_in_total,is_hidden:row.is_hidden,sort_order:row.sort_order})
  if (which === 'members') {
    members.value = []; member.username = ''; member.role = 'VIEWER'
    await run(loadMembers)
  }
}
async function loadMembers() { members.value = (await service.members(selected.value!.id)).data }
function save() {
  return run(async () => {
    if (mode.value === 'prefs') await service.preferences(selected.value!.id, prefs)
    else if (selected.value) await service.editLedger(selected.value.id, fields)
    else await service.createLedger(fields)
    open.value = false; await wallet.refreshLedgers()
  })
}
function saveMember() {
  return run(async () => {
    await service.grant(selected.value!.id, member.username, member.role)
    member.username = ''; await loadMembers(); await wallet.refreshLedgers()
  })
}
async function removeMember(username: string) {
  try { await confirm(t('ledgers.confirmRemoveMember')) }
  catch { return }
  await run(async () => {
    await service.revoke(selected.value!.id, username)
    if (wallet.user?.username === username) open.value = false
    else await loadMembers()
    await wallet.refreshLedgers()
  })
}
async function archive(row: Ledger) {
  try { await confirm(t('ledgers.confirmArchive')) }
  catch { return }
  await run(async () => { await service.archiveLedger(row.id); await wallet.refreshLedgers() })
}
async function remove(row: Ledger) {
  try { await confirm(t('ledgers.confirmDelete', { name: row.name }), t('common.delete')) }
  catch { return }
  await run(async () => {
    await service.removeLedger(row.id)
    await wallet.refreshLedgers()
  })
}
</script>

<template>
  <div class="page-heading"><div><h1>{{ t('common.ledgers') }}</h1><p>{{ t(wallet.capabilities.files ? 'excel.ledgers' : 'ledgers.description') }}</p></div><button class="button primary" @click="show('form')"><Plus :size="18" />{{ t('ledgers.newLedger') }}</button></div>
  <div class="filter-bar ledger-toolbar">
    <label v-if="wallet.capabilities.sharing" class="check-label"><input v-model="showArchived" type="checkbox" />{{ t('ledgers.showArchivedLedgers') }}</label>
    <GridLayoutPicker :model-value="layout" :label="t('ledgers.layout')" @update:model-value="setLayout" />
  </div>
  <p v-if="!open && error" class="notice error" role="alert">{{ error }}</p>
  <div v-if="!cards.length" class="panel empty"><Layers3 :size="34" /><p>{{ t('ledgers.noLedgers') }}</p></div>
  <div v-else class="layout-grid ledger-grid" :data-columns="layout">
    <article v-for="row in cards" :key="row.id" class="panel ledger-card">
      <div class="ledger-card-top"><LedgerIcon :icon="row.icon" :color="row.color" /><div><h2>{{ row.name }}</h2><p>{{ row.type || t('common.unclassified') }} · {{ row.base_currency }}</p></div><span v-if="wallet.capabilities.sharing" class="tag">{{ row.is_archived ? t('common.archived') : enumLabel(row.role) }}</span></div>
      <p v-if="row.description">{{ row.description }}</p>
      <div class="ledger-value"><small>{{ t('common.netWorth') }}</small><strong>{{ fmt(estimates[row.id]?.net_worth,row.base_currency) }}</strong></div>
      <div class="ledger-comparison"><span>{{ t('common.assets') }} <strong>{{ fmt(estimates[row.id]?.assets,row.base_currency) }}</strong></span><span>{{ t('common.liabilities') }} <strong>{{ fmt(estimates[row.id]?.liabilities,row.base_currency) }}</strong></span></div>
      <div v-if="wallet.capabilities.files" class="ledger-meta">{{ t('common.accountCount', row.account_count) }}</div>
      <div v-else class="ledger-meta">{{ t('common.memberCount', row.member_count) }} · {{ t('common.accountCount', row.account_count) }} · {{ formatDate(row.updated_at, wallet.language) }}</div>
      <div class="card-actions">
        <RouterLink class="button subtle compact" :to="{path:'/analytics',query:{ledger:row.id}}">{{ t('ledgers.details') }}<ArrowUpRight :size="15" /></RouterLink>
        <button v-if="wallet.capabilities.sharing" class="icon-button" :title="t('ledgers.preferences')" @click="show('prefs',row)"><Settings2 :size="17" /></button>
        <button v-if="wallet.capabilities.sharing" class="icon-button" :title="t('ledgers.members')" @click="show('members',row)"><Users :size="17" /></button>
        <template v-if="row.role === 'OWNER'">
          <button class="icon-button" :title="t('common.edit')" @click="show('form',row)"><Pencil :size="16" /></button>
          <button v-if="wallet.capabilities.sharing && !row.is_archived" class="icon-button" :title="t('common.archive')" @click="archive(row)"><Archive :size="17" /></button>
          <button class="icon-button danger" :title="t('common.delete')" :aria-label="t('common.delete')" :disabled="busy" @click="remove(row)"><Trash2 :size="16" /></button>
        </template>
      </div>
    </article>
  </div>
  <el-dialog v-model="open" :title="mode === 'prefs' ? t('ledgers.ledgerPreferences') : mode === 'members' ? t('ledgers.ledgerMembers') : selected ? t('ledgers.editLedger') : t('ledgers.newLedger')" width="min(540px, 94vw)">
    <form v-if="mode === 'form'" class="data-form" @submit.prevent="save">
      <label>{{ t('common.name') }}<input v-model.trim="fields.name" required maxlength="120" /></label>
      <div class="form-grid">
        <label>{{ t('common.ledgerType') }}
          <ElAutocomplete v-model.trim="fields.type" :fetch-suggestions="suggestLedgerTypes" fit-input-width
            :aria-label="t('common.ledgerType')" maxlength="120" />
        </label>
        <label>{{ t('ledgers.baseCurrency') }}<CurrencySelect v-model="fields.base_currency" :label="t('ledgers.baseCurrency')" /></label>
      </div>
      <div class="form-grid ledger-icon-fields">
        <label for="ledger-icon-input">{{ t('ledgers.iconLabel') }}
          <span class="ledger-icon-input">
            <LedgerIcon :icon="fields.icon" :color="fields.color" />
            <input id="ledger-icon-input" v-model.trim="fields.icon" maxlength="120"
              :placeholder="t('ledgers.iconPlaceholder')" />
          </span>
        </label>
        <label>{{ t('ledgers.color') }}<input v-model="fields.color" type="color" /></label>
      </div>
      <div class="ledger-icon-options" role="group" :aria-label="t('ledgers.iconOptions')">
        <button v-for="[icon, label] in iconOptions" :key="label" type="button"
          :aria-label="t(`ledgers.${label}`)" :title="t(`ledgers.${label}`)"
          :aria-pressed="fields.icon === icon" @click="fields.icon = icon">
          <span v-if="icon" aria-hidden="true">{{ icon }}</span>
          <Layers3 v-else :size="18" aria-hidden="true" />
        </button>
      </div>
      <label>{{ t('common.description') }}<textarea v-model="fields.description" maxlength="2000"></textarea></label>
      <button class="button primary form-submit" :disabled="busy">{{ t('ledgers.saveLedger') }}</button>
    </form>
    <form v-else-if="mode === 'prefs'" class="data-form" @submit.prevent="save">
      <label class="check-label"><input v-model="prefs.include_in_total" type="checkbox" />{{ t('ledgers.includeInMyOverview') }}</label><label class="check-label"><input v-model="prefs.is_hidden" type="checkbox" />{{ t('ledgers.hideDetailsByDefault') }}</label>
      <label>{{ t('common.sortOrder') }}<input v-model.number="prefs.sort_order" type="number" min="-32768" max="32767" required /></label><button class="button primary form-submit" :disabled="busy">{{ t('ledgers.savePreferences') }}</button>
    </form>
    <template v-else>
      <ul class="member-list"><li v-for="item in members" :key="item.username"><div><strong>{{ item.display_name }}</strong><small>{{ item.username }} · {{ item.is_active ? enumLabel(item.role) : t('common.disabled') }}</small></div><button v-if="selected?.role === 'OWNER'" class="text-button danger" @click="removeMember(item.username)">{{ t('common.remove') }}</button></li></ul>
      <form v-if="selected?.role === 'OWNER'" class="data-form" @submit.prevent="saveMember">
        <div class="form-grid">
          <label>{{ t('ledgers.existingUsername') }}<input v-model.trim="member.username" required /></label>
          <label>{{ t('ledgers.role') }}
            <el-select v-model="member.role" fit-input-width :aria-label="t('ledgers.role')">
              <el-option v-for="role in ['OWNER','EDITOR','VIEWER']" :key="role" :label="enumLabel(role)" :value="role" />
            </el-select>
          </label>
        </div>
        <button class="button primary form-submit" :disabled="busy">{{ t('ledgers.setMemberRole') }}</button>
      </form>
    </template>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  </el-dialog>
</template>

<style scoped>
.ledger-toolbar { justify-content: space-between; }
.ledger-card { container-type: inline-size; padding: clamp(7px, 1.5vw, 17px); overflow-wrap: anywhere; }
.ledger-card-top > div { min-width: 0; }
@container (max-width: 220px) {
  .ledger-card-top { flex-wrap: wrap; gap: 5px; }
  .ledger-card-top > div { flex-basis: 48px; }
  .ledger-card-top .tag { max-width: 100%; white-space: normal; }
  .ledger-value strong { font-size: 22px; }
  .ledger-comparison { gap: 5px 10px; }
  .card-actions .button { white-space: normal; padding-inline: 4px; }
  .card-actions .icon-button { width: 28px; height: 28px; }
}
.ledger-icon-fields { grid-template-columns: minmax(0, 1fr) minmax(62px, .3fr); }
.ledger-icon-input { display: flex; align-items: center; gap: 8px; }
.ledger-icon-input input { width: 100%; }
.ledger-icon-options { display: flex; flex-wrap: wrap; gap: 6px; }
.ledger-icon-options button {
  display: inline-grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text);
  background: var(--surface);
  font: 19px/1 "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
}
.ledger-icon-options button:hover, .ledger-icon-options button[aria-pressed="true"] {
  border-color: var(--accent);
  background: var(--accent-soft);
}
</style>
