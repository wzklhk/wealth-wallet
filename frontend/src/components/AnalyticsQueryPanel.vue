<script setup lang="ts">
import { computed, shallowRef, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronDown, SlidersHorizontal } from 'lucide-vue-next'
import { analyticsRangeError, defaultAnalyticsQuery, type AnalyticsQuery, type AnalyticsRange } from '../analytics-query'
import { walletService as service } from '../services/wallet'
import { formatDate } from '../format'
import { useWallet } from '../store'
import type { Account } from '../types'
import AnalyticsRangeFields from './AnalyticsRangeFields.vue'
import CurrencySelect from './CurrencySelect.vue'

const props = defineProps<{ applied: AnalyticsQuery; reportCurrency?: string }>()
const emit = defineEmits<{ apply: [] }>()
const draft = defineModel<AnalyticsQuery>({ required: true })
const expanded = defineModel<boolean>('expanded', { required: true })
const formId = useId()
const { t } = useI18n()
const wallet = useWallet()
const accounts = shallowRef<Account[]>([])
const rangeFields = computed<AnalyticsRange>({
  get: () => draft.value,
  set: range => { draft.value = { ...draft.value, ...range } },
})
const queryValidation = computed(() => analyticsRangeError(draft.value))
const ledgerTypes = computed(() => [...new Set(wallet.ledgers.map(ledger => ledger.type).filter(Boolean))].sort())
const accountTypes = computed(() => [...new Set(accounts.value.map(account => account.type).filter(Boolean))].sort())
const allowedAccounts = computed(() => {
  const { ledgerIds, ledgerType, accountType } = draft.value
  const allowedLedgers = new Set(wallet.ledgers.filter(ledger =>
    (!ledgerIds.length || ledgerIds.includes(ledger.id)) && (!ledgerType || ledger.type === ledgerType)
  ).map(ledger => ledger.id))
  return accounts.value.filter(account => allowedLedgers.has(account.ledger_id) && (!accountType || account.type === accountType))
})
const dateLabel = (date: string) => formatDate(date, wallet.language)
const periodLabel = computed(() => `${dateLabel(props.applied.start)} – ${dateLabel(props.applied.day)}`)
const scopeLabel = computed(() => {
  const { accountId, accountType, ledgerIds, ledgerType } = props.applied
  const account = accounts.value.find(item => item.id === accountId)
  const ledgers = wallet.ledgers.filter(item => ledgerIds.includes(item.id)).map(item => item.name)
  const ledgerScope = ledgerIds.length === 0 ? t('common.allLedgers')
    : ledgers.length === ledgerIds.length ? ledgers.join('、') : t('analytics.selectedLedgers', { count: ledgerIds.length })
  return [accountId ? account?.name || t('common.account') : ledgerScope,
    ledgerType, accountType].filter(Boolean).join(' · ')
})

function checkAccount() {
  if (draft.value.accountId && !allowedAccounts.value.some(account => account.id === draft.value.accountId)) {
    draft.value.accountId = undefined
  }
}

function applyQuery() {
  if (!queryValidation.value) emit('apply')
}

service.accounts<Account[]>({ params: { include_archived: true } })
  .then(({ data }) => { accounts.value = data })
  .catch(() => {})
</script>

<template>
  <section class="panel analytics-query">
    <button type="button" class="query-toggle" :aria-expanded="expanded" :aria-controls="formId" @click="expanded = !expanded">
      <SlidersHorizontal :size="17" aria-hidden="true" />
      <strong>{{ t('analytics.queryConditions') }}</strong>
      <span class="query-summary">
        <span>{{ periodLabel }}</span>
        <span>{{ t(`analytics.granularity_${applied.granularity}`) }}</span>
        <span>{{ scopeLabel }}</span>
        <span>{{ applied.currency || reportCurrency || wallet.baseCurrency }}</span>
      </span>
      <ChevronDown :size="17" class="query-chevron" aria-hidden="true" />
    </button>

    <form v-show="expanded" :id="formId" class="data-form analytics-query-form" @submit.prevent="applyQuery">
      <AnalyticsRangeFields v-model="rangeFields" />
      <div class="query-fields">
        <label>{{ t('common.ledgers') }}
          <el-select v-model="draft.ledgerIds" multiple collapse-tags :placeholder="t('common.allLedgers')"
            :aria-label="t('common.ledgers')" @change="checkAccount">
            <el-option v-for="ledger in wallet.ledgers" :key="ledger.id" :value="ledger.id" :label="ledger.name" />
          </el-select>
        </label>
        <label>{{ t('common.ledgerType') }}
          <el-select v-model="draft.ledgerType" :empty-values="[null, undefined]" :aria-label="t('common.ledgerType')" @change="checkAccount">
            <el-option value="" :label="t('dashboard.allLedgerTypes')" />
            <el-option v-for="type in ledgerTypes" :key="type" :value="type" :label="type" />
          </el-select>
        </label>
        <label>{{ t('common.accountType') }}
          <el-select v-model="draft.accountType" :empty-values="[null, undefined]" :aria-label="t('common.accountType')" @change="checkAccount">
            <el-option value="" :label="t('dashboard.allAccountTypes')" />
            <el-option v-for="type in accountTypes" :key="type" :value="type" :label="type" />
          </el-select>
        </label>
        <label>{{ t('common.account') }}
          <el-select v-model="draft.accountId" clearable :placeholder="t('analytics.allAccounts')" :aria-label="t('common.account')">
            <el-option v-for="account in allowedAccounts" :key="account.id" :value="account.id"
              :label="account.name + ' · ' + (wallet.ledgers.find(ledger => ledger.id === account.ledger_id)?.name || '')" />
          </el-select>
        </label>
        <label>{{ t('common.currency') }}
          <CurrencySelect v-model="draft.currency" :label="t('common.currency')" :placeholder="t('analytics.defaultCurrency')" clearable />
        </label>
      </div>
      <div class="query-actions">
        <button type="button" class="button secondary compact" @click="draft = defaultAnalyticsQuery()">{{ t('analytics.resetQuery') }}</button>
        <button type="submit" class="button primary compact" :disabled="!!queryValidation">{{ t('analytics.applyQuery') }}</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.analytics-query { margin-bottom: 12px; }
.query-toggle {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; width: 100%; min-height: 44px;
  padding: 8px 13px; border: 0; border-radius: inherit; background: transparent; color: var(--text); text-align: left;
}
.query-toggle > svg { color: var(--accent); }
.query-toggle[aria-expanded="true"] .query-chevron { transform: rotate(180deg); }
.query-summary { display: flex; flex: 1; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; color: var(--muted); font-size: 12px; }
.query-summary > span { padding: 2px 8px; border-radius: 5px; background: var(--surface-alt); overflow-wrap: anywhere; }
.analytics-query-form { padding: 15px 16px 16px; border-top: 1px solid var(--border); }
.query-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 195px), 1fr)); gap: 12px; }
.query-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
@media (max-width: 560px) {
  .query-summary { order: 1; flex-basis: 100%; }
  .query-chevron { margin-left: auto; }
}
</style>
