<script setup lang="ts">
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElSelectV2 } from 'element-plus'
import 'element-plus/es/components/select-v2/style/css'
import { useWallet } from '../store'

defineProps<{ label: string; placeholder?: string; disabled?: boolean; clearable?: boolean; compact?: boolean }>()
const currency = defineModel<string>({ required: true })
const { t } = useI18n()
const wallet = useWallet()
onMounted(wallet.loadCurrencies)
</script>

<template>
  <ElSelectV2 v-model="currency" class="currency-select" :class="{ 'currency-select-compact': compact }"
    :aria-label="label" :placeholder="placeholder" :options="wallet.currencyOptions" :loading="wallet.loadingCurrencies"
    :disabled="disabled" :clearable="clearable" value-on-clear="" :fit-input-width="compact ? 280 : true" filterable>
    <template v-if="compact" #label="{ value }">{{ value }}</template>
    <template #default="{ item }"><span :title="item.label">{{ item.label }}</span></template>
    <template v-if="wallet.currencyLoadFailed" #empty>
      <span role="alert">{{ t('common.currencyListUnavailable') }}</span>
      <button class="text-button currency-retry" type="button" @mousedown.prevent @click.stop="wallet.loadCurrencies()">{{ t('common.retry') }}</button>
    </template>
  </ElSelectV2>
</template>
