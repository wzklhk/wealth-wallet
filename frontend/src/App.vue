<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { defineAsyncComponent, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import en from 'element-plus/es/locale/lang/en'
import zh from 'element-plus/es/locale/lang/zh-cn'
import { files, nativeLocal } from './config/capabilities'
import { errorMessage } from './api'
import { useWallet } from './store'
import Shell from './components/Shell.vue'
const Login = files ? null : defineAsyncComponent(() => import('./views/Login.vue'))

const SourcePanel = import.meta.env.WALLET_ANDROID === 'true' ? defineAsyncComponent(()=>import('./components/SourcePanel.vue')) : null
const ExcelWallet = files && !nativeLocal ? defineAsyncComponent(() => import('./views/ExcelWallet.vue')) : null
const { t } = useI18n()
const wallet = useWallet()
const elementLocales = { en, 'zh-CN': zh }
const router = useRouter()
const busy = ref(true)
const error = ref('')
async function load() {
  busy.value = true
  error.value = ''
  try {
    if (import.meta.env.WALLET_ANDROID === 'true' && nativeLocal) {
      await (await import('./repositories/android')).openLocal()
      await wallet.refreshLedgers()
    } else await wallet.bootstrap()
  } catch (err) { error.value = errorMessage(err) }
  finally { busy.value = false }
}
window.addEventListener('wallet-expired', () => {
  wallet.user = null
  wallet.ledgers = []
})
watch(() => wallet.user?.id, id => {
  if (id) wallet.refreshLedgers().catch(err => { error.value = errorMessage(err) })
})
if (!ExcelWallet) onMounted(load)
</script>

<template>
  <el-config-provider :locale="elementLocales[wallet.language]" size="large">
    <SourcePanel v-if="SourcePanel && ((!wallet.user && !nativeLocal) || error)" />
    <ExcelWallet v-if="ExcelWallet" />
    <div v-else-if="busy || error && !wallet.user" class="loading-screen">
      <span v-if="busy" class="spinner"></span>
      <template v-else><p>{{ error }}</p><button class="button primary" @click="load">{{ t('common.retry') }}</button></template>
    </div>
    <Login v-else-if="!nativeLocal && !wallet.user" @authenticated="router.replace('/')" />
    <Shell v-else><RouterView :key="$route.path" /></Shell>
  </el-config-provider>
</template>
