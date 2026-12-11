<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Columns2, Columns3, Rows3 } from 'lucide-vue-next'
import type { GridColumns } from '../grid-layout'

defineProps<{ label: string }>()
const columns = defineModel<GridColumns>({ required: true })
const { t } = useI18n()
const layouts = [
  { columns: 1, icon: Rows3, label: 'common.oneColumn' },
  { columns: 2, icon: Columns2, label: 'common.twoColumns' },
  { columns: 3, icon: Columns3, label: 'common.threeColumns' },
] as const
</script>

<template>
  <div class="layout-control" role="group" :aria-label="label">
    <button v-for="item in layouts" :key="item.columns" type="button" class="icon-button"
      :title="t(item.label)" :aria-label="t(item.label)" :aria-pressed="columns === item.columns"
      @click="columns = item.columns">
      <component :is="item.icon" :size="16" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.layout-control { display: flex; align-items: center; border: 1px solid var(--control-border); border-radius: 9px; padding: 2px; gap: 2px; }
.layout-control .icon-button { width: 30px; height: 28px; }
.layout-control [aria-pressed="true"] { background: var(--accent-soft); color: var(--accent); }
</style>
