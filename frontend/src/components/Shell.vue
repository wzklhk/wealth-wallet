<script setup lang="ts">
import { android, source } from "../config/capabilities"
import { useI18n } from 'vue-i18n'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { WalletCards, LayoutDashboard, Layers3, Landmark, CalendarClock, ArrowDownUp,
  ChartNoAxesCombined, Settings, Eye, EyeOff, Moon, Sun, LogOut, Menu, X, ChevronRight } from 'lucide-vue-next'
import { ElMessage } from 'element-plus'
import { errorMessage } from '../api'
import LanguageMenu from './LanguageMenu.vue'
import { useWallet } from '../store'
import type { Language } from '../types'

const { t } = useI18n()
const wallet = useWallet()
const route = useRoute()
const router = useRouter()
const open = ref(false)
const items = computed(() => [
  ['/', LayoutDashboard, t('navigation.overview')],
  ['/ledgers', Layers3, t('common.ledgers')],
  ['/accounts', Landmark, t('common.accounts')],
  ['/snapshots', CalendarClock, t('navigation.snapshots')],
  ['/finance', ArrowDownUp, t('common.financialRecords')],
  ['/analytics', ChartNoAxesCombined, t('common.analytics')],
  ['/settings', Settings, t('common.settings')],
] as const)
const activeTitle = computed(() => items.value.find(item => item[0] === route.path)?.[2])
watch(() => route.path, () => { open.value = false })
async function switchLanguage(language: Language) {
  if (wallet.capabilities.files) { wallet.guestLanguage = language; return }
  try { await wallet.saveProfile({ language }) }
  catch (err) { ElMessage.error(errorMessage(err)) }
}
async function logout() {
  try { await wallet.logout(); await router.replace('/') }
  catch (err) { ElMessage.error(errorMessage(err)) }
}
</script>

<template>
  <div class="app-shell">
    <button v-if="open" class="mobile-scrim" :aria-label="t('navigation.closeNavigation')" @click="open = false"></button>
    <aside class="sidebar" :class="{ 'mobile-open': open }">
      <RouterLink to="/" class="brand"><span class="brand-mark"><WalletCards :size="22" /></span><span>{{ t('common.appName') }}</span></RouterLink>
      <nav class="main-nav" :aria-label="t('navigation.mainNavigation')">
        <RouterLink v-for="[path, Icon, title] in items.slice(0, -1)" :key="path" :to="path" class="nav-item">
          <component :is="Icon" :size="18" /><span>{{ title }}</span>
        </RouterLink>
      </nav>
      <div class="sidebar-bottom">
        <RouterLink to="/settings" class="nav-item"><Settings :size="18" />{{ items[6][2] }}</RouterLink>
        <div v-if="wallet.capabilities.accounts" class="sidebar-user"><span class="avatar">{{ wallet.user?.display_name.slice(0, 1) }}</span>
          <div><strong>{{ wallet.user?.display_name }}</strong><small>{{ wallet.user?.username }}</small></div>
          <button class="icon-button" :title="t('navigation.signOut')" :aria-label="t('navigation.signOut')" @click="logout"><LogOut :size="17" /></button>
        </div>
      </div>
    </aside>
    <div class="workspace">
      <header class="topbar" :class="{ 'excel-bar': wallet.capabilities.files }">
        <div class="breadcrumbs">
          <button class="icon-button mobile-menu" :aria-label="t('navigation.toggleNavigation')" @click="open = !open"><component :is="open ? X : Menu" :size="21" /></button>
          <span class="breadcrumb-root">{{ t('navigation.workspace') }}</span><ChevronRight class="breadcrumb-root" :size="14" /><strong>{{ activeTitle }}</strong>
        </div>
        <RouterLink v-if="android" to="/settings" class="muted">{{ source.mode === 'local' ? 'SQLite' : 'Remote' }}</RouterLink>
        <slot name="file" />
        <div class="top-actions">
          <LanguageMenu :model-value="wallet.language"
            :disabled="wallet.savingProfile" @update:model-value="switchLanguage" />
          <button class="icon-button" :title="t('navigation.amountPrivacy')" :aria-label="t('navigation.amountPrivacy')" :aria-pressed="wallet.hidden" @click="wallet.hidden = !wallet.hidden"><component :is="wallet.hidden ? EyeOff : Eye" :size="19" /></button>
          <button class="icon-button" :title="t('navigation.switchAppearance')" :aria-label="t('navigation.switchAppearance')" :aria-pressed="wallet.dark" @click="wallet.dark = !wallet.dark"><component :is="wallet.dark ? Sun : Moon" :size="18" /></button>
          <RouterLink v-if="wallet.capabilities.accounts" to="/settings" class="top-avatar avatar" :aria-label="t('navigation.profileSettings')">{{ wallet.user?.display_name.slice(0, 1) }}</RouterLink>
        </div>
      </header>
      <main class="page-content" :class="{ 'page-content--analytics': route.path === '/analytics' }"><slot /></main>
    </div>
  </div>
</template>

<style scoped>
.excel-bar { flex-wrap: wrap; padding-block: 8px; }
@media (max-width: 940px) {
  .excel-bar .top-actions { order: 1; }
  .excel-bar :slotted(.file-actions) { order: 2; flex-basis: 100%; }
}
</style>
