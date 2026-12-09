import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api } from './api'
import type { Ledger, User } from './types'

export const useWallet = defineStore('wallet', () => {
  const user = ref<User | null>(null)
  const initialized = ref(true)
  const canRegister = ref(false)
  const setupTokenRequired = ref(false)
  const defaultCurrency = ref('CNY')
  const ledgers = ref<Ledger[]>([])
  // The previous theme stored light by default, so only a choice of the new light palette overrides black and gold.
  const dark = ref(localStorage.getItem('wealth-theme') !== 'light-gold')
  const hidden = ref(localStorage.getItem('wealth-hidden') === 'true')
  const savedLanguage = localStorage.getItem('wealth-language')
  const language = ref(savedLanguage === 'en' ? 'en' : 'zh-CN')
  const english = computed(() => (user.value?.language || language.value) === 'en')
  const locale = computed(() => english.value ? 'en-US' : 'zh-CN')
  const tr = (en: string, zh: string) => english.value ? en : zh

  watch(dark, value => {
    const root = document.documentElement
    root.classList.toggle('dark', value)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim())
    localStorage.setItem('wealth-theme', value ? 'dark' : 'light-gold')
  }, { immediate: true })
  watch(hidden, value => localStorage.setItem('wealth-hidden', String(value)))
  watch(english, value => {
    document.documentElement.lang = value ? 'en' : 'zh-CN'
    localStorage.setItem('wealth-language', value ? 'en' : 'zh-CN')
  }, { immediate: true })

  async function bootstrap() {
    const result = await api.get<{ initialized: boolean; registration_enabled: boolean; setup_token_required: boolean;
      default_language: 'en' | 'zh-CN'; default_currency: string }>('/auth/status')
    initialized.value = result.data.initialized
    canRegister.value = result.data.registration_enabled
    setupTokenRequired.value = result.data.setup_token_required
    defaultCurrency.value = result.data.default_currency
    if (!savedLanguage) language.value = result.data.default_language
    if (!initialized.value) return
    try { user.value = (await api.get<User>('/users/me')).data }
    catch (error) {
      if ((error as {response?: {status?: number}}).response?.status !== 401) throw error
    }
  }
  async function refreshLedgers() {
    ledgers.value = (await api.get<Ledger[]>('/ledgers', { params: { include_archived: true } })).data
  }
  async function logout() {
    await api.post('/auth/logout')
    user.value = null
    ledgers.value = []
  }
  return { user, initialized, canRegister, setupTokenRequired, defaultCurrency, ledgers, dark, hidden, language,
    english, locale, tr, bootstrap, refreshLedgers, logout }
})
