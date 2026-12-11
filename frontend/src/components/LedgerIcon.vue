<script setup lang="ts">
import { Layers3 } from 'lucide-vue-next'

defineProps<{ icon: string; color: string }>()
</script>

<template>
  <span class="ledger-icon" :style="{ color }" aria-hidden="true">
    <span v-if="icon" class="ledger-icon-glyph">{{ icon }}</span>
    <Layers3 v-else :size="21" />
  </span>
</template>

<style scoped>
.ledger-icon {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: var(--accent-soft);
}
.ledger-icon-glyph {
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font: 21px/1.2 "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
}
</style>
