<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { WalletCards, LayoutDashboard, Layers3, Landmark, CalendarClock, ArrowDownUp,
  ChartNoAxesCombined, Settings, Eye, EyeOff, Moon, Sun, LogOut, Menu, X, ChevronRight } from 'lucide-vue-next'
import { ElMessage } from 'element-plus'
import { errorMessage } from '../api'
import { useWallet } from '../store'

const wallet = useWallet()
const route = useRoute()
const router = useRouter()
const open = ref(false)
const items = computed(() => [
  ['/', LayoutDashboard, wallet.tr('Overview', '财富总览')],
  ['/ledgers', Layers3, wallet.tr('Ledgers', '账本')],
  ['/accounts', Landmark, wallet.tr('Accounts', '账户')],
  ['/snapshots', CalendarClock, wallet.tr('Snapshots', '余额快照')],
  ['/finance', ArrowDownUp, wallet.tr('Financial records', '收支记录')],
  ['/analytics', ChartNoAxesCombined, wallet.tr('Analytics', '财务分析')],
  ['/settings', Settings, wallet.tr('Settings', '设置')],
] as const)
const activeTitle = computed(() => items.value.find(item => item[0] === route.path)?.[2])
watch(() => route.path, () => { open.value = false })
async function logout() {
  try { await wallet.logout(); await router.replace('/') }
  catch (err) { ElMessage.error(errorMessage(err)) }
}
</script>

<template>
  <div class="app-shell">
    <button v-if="open" class="mobile-scrim" :aria-label="wallet.tr('Close navigation','关闭导航')" @click="open = false"></button>
    <aside class="sidebar" :class="{ 'mobile-open': open }">
      <RouterLink to="/" class="brand"><span class="brand-mark"><WalletCards :size="22" /></span><span>Wealth Wallet</span></RouterLink>
      <nav class="main-nav" :aria-label="wallet.tr('Main navigation','主导航')">
        <RouterLink v-for="[path, Icon, title] in items.slice(0, -1)" :key="path" :to="path" class="nav-item">
          <component :is="Icon" :size="18" /><span>{{ title }}</span>
        </RouterLink>
      </nav>
      <div class="sidebar-bottom">
        <RouterLink to="/settings" class="nav-item"><Settings :size="18" />{{ items[6][2] }}</RouterLink>
        <div class="sidebar-user"><span class="avatar">{{ wallet.user?.display_name.slice(0, 1) }}</span>
          <div><strong>{{ wallet.user?.display_name }}</strong><small>{{ wallet.user?.username }}</small></div>
          <button class="icon-button" :title="wallet.tr('Sign out', '退出登录')" :aria-label="wallet.tr('Sign out', '退出登录')" @click="logout"><LogOut :size="17" /></button>
        </div>
      </div>
    </aside>
    <div class="workspace">
      <header class="topbar">
        <div class="breadcrumbs">
          <button class="icon-button mobile-menu" :aria-label="wallet.tr('Toggle navigation','切换导航')" @click="open = !open"><component :is="open ? X : Menu" :size="21" /></button>
          <span class="breadcrumb-root">{{ wallet.tr('Workspace', '工作区') }}</span><ChevronRight class="breadcrumb-root" :size="14" /><strong>{{ activeTitle }}</strong>
        </div>
        <div class="top-actions">
          <button class="icon-button" :title="wallet.tr('Amount privacy','金额隐私')" :aria-label="wallet.tr('Amount privacy','金额隐私')" :aria-pressed="wallet.hidden" @click="wallet.hidden = !wallet.hidden"><component :is="wallet.hidden ? EyeOff : Eye" :size="19" /></button>
          <button class="icon-button" :title="wallet.tr('Switch appearance','切换外观')" :aria-label="wallet.tr('Switch appearance','切换外观')" :aria-pressed="wallet.dark" @click="wallet.dark = !wallet.dark"><component :is="wallet.dark ? Sun : Moon" :size="18" /></button>
          <RouterLink to="/settings" class="top-avatar avatar" :aria-label="wallet.tr('Profile','个人设置')">{{ wallet.user?.display_name.slice(0, 1) }}</RouterLink>
        </div>
      </header>
      <main class="page-content"><slot /></main>
    </div>
  </div>
</template>
