<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { WalletCards, LayoutDashboard, Layers3, Landmark, CalendarClock, ArrowDownUp,
  ChartNoAxesCombined, Settings, Eye, EyeOff, Moon, Sun, LogOut, Menu, X, ChevronRight, Languages } from 'lucide-vue-next'
import { ElMessage } from 'element-plus'
import { errorMessage } from '../api'
import { languageNames } from '../i18n'
import { useWallet } from '../store'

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
const nextLanguage = computed(() => wallet.language === 'en' ? 'zh-CN' : 'en')
const languageAction = computed(() => t('navigation.switchLanguage', { language: languageNames[nextLanguage.value] }))
watch(() => route.path, () => { open.value = false })
async function switchLanguage() {
  try { await wallet.saveProfile({ language: nextLanguage.value }) }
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
        <div class="sidebar-user"><span class="avatar">{{ wallet.user?.display_name.slice(0, 1) }}</span>
          <div><strong>{{ wallet.user?.display_name }}</strong><small>{{ wallet.user?.username }}</small></div>
          <button class="icon-button" :title="t('navigation.signOut')" :aria-label="t('navigation.signOut')" @click="logout"><LogOut :size="17" /></button>
        </div>
      </div>
    </aside>
    <div class="workspace">
      <header class="topbar">
        <div class="breadcrumbs">
          <button class="icon-button mobile-menu" :aria-label="t('navigation.toggleNavigation')" @click="open = !open"><component :is="open ? X : Menu" :size="21" /></button>
          <span class="breadcrumb-root">{{ t('navigation.workspace') }}</span><ChevronRight class="breadcrumb-root" :size="14" /><strong>{{ activeTitle }}</strong>
        </div>
        <div class="top-actions">
          <button type="button" class="button subtle compact" :title="languageAction" :aria-label="languageAction"
            :disabled="wallet.savingProfile" @click="switchLanguage">
            <Languages :size="17" aria-hidden="true" /><span :lang="nextLanguage">{{ nextLanguage === 'en' ? 'EN' : '中文' }}</span>
          </button>
          <button class="icon-button" :title="t('navigation.amountPrivacy')" :aria-label="t('navigation.amountPrivacy')" :aria-pressed="wallet.hidden" @click="wallet.hidden = !wallet.hidden"><component :is="wallet.hidden ? EyeOff : Eye" :size="19" /></button>
          <button class="icon-button" :title="t('navigation.switchAppearance')" :aria-label="t('navigation.switchAppearance')" :aria-pressed="wallet.dark" @click="wallet.dark = !wallet.dark"><component :is="wallet.dark ? Sun : Moon" :size="18" /></button>
          <RouterLink to="/settings" class="top-avatar avatar" :aria-label="t('navigation.profileSettings')">{{ wallet.user?.display_name.slice(0, 1) }}</RouterLink>
        </div>
      </header>
      <main class="page-content"><slot /></main>
    </div>
  </div>
</template>
