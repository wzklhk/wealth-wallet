<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import en from 'element-plus/es/locale/lang/en'
import zh from 'element-plus/es/locale/lang/zh-cn'
import { api, errorMessage } from './api'
import { useWallet } from './store'
import Shell from './components/Shell.vue'
import Login from './views/Login.vue'

const { t } = useI18n()
const wallet = useWallet()
const elementLocales = { en, 'zh-CN': zh }
const router = useRouter()
const busy = ref(true)
const error = ref('')
async function load() {
  busy.value = true
  error.value = ''
  try { await wallet.bootstrap() } catch (err) { error.value = errorMessage(err) }
  finally { busy.value = false }
}
api.interceptors.response.use(response => response, err => {
  if (err.response?.status === 401 && wallet.user && err.config?.url !== '/auth/login') {
    wallet.user = null
    wallet.ledgers = []
  }
  return Promise.reject(err)
})
watch(() => wallet.user?.id, id => {
  if (id) wallet.refreshLedgers().catch(err => { error.value = errorMessage(err) })
})
onMounted(load)
</script>

<template>
  <el-config-provider :locale="elementLocales[wallet.language]" size="large">
    <div v-if="busy || error && !wallet.user" class="loading-screen">
      <span v-if="busy" class="spinner"></span>
      <template v-else><p>{{ error }}</p><button class="button primary" @click="load">{{ t('common.retry') }}</button></template>
    </div>
    <Login v-else-if="!wallet.user" @authenticated="router.replace('/')" />
    <Shell v-else><RouterView :key="$route.path" /></Shell>
  </el-config-provider>
</template>
