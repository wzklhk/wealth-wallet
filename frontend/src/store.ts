import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api } from './api'
import { defaultLanguage, i18n, supportedLanguage } from './i18n'
import type { Language, Ledger, User } from './types'

type ProfileFields = Pick<User, 'display_name' | 'base_currency' | 'language'>
type CurrencyNames = Record<string, Record<Language, string>>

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
  const savedLanguage = supportedLanguage(localStorage.getItem('wealth-language'))
  const guestLanguage = ref(savedLanguage ?? defaultLanguage)
  const language = computed(() => supportedLanguage(user.value?.language) ?? guestLanguage.value)
  const savingProfile = ref(false)
  const currencyNames = ref<CurrencyNames>({})
  const currencyOptions = computed(() => Object.entries(currencyNames.value).map(([code, names]) =>
    ({ value: code, label: `${code} · ${names[language.value]}` })))
  const loadingCurrencies = ref(false)
  const currencyLoadFailed = ref(false)
  let currencyRequest: Promise<void> | undefined

  watch(dark, value => {
    const root = document.documentElement
    root.classList.toggle('dark', value)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim())
    localStorage.setItem('wealth-theme', value ? 'dark' : 'light-gold')
  }, { immediate: true })
  watch(hidden, value => localStorage.setItem('wealth-hidden', String(value)))
  watch(language, (value, previous) => {
    i18n.global.locale.value = value
    guestLanguage.value = value
    document.documentElement.lang = value
    document.title = i18n.global.t('common.appName')
    if (previous !== undefined) localStorage.setItem('wealth-language', value)
  }, { immediate: true, flush: 'sync' })

  async function bootstrap() {
    const result = await api.get<{ initialized: boolean; registration_enabled: boolean; setup_token_required: boolean;
      default_language: Language; default_currency: string }>('/auth/status')
    initialized.value = result.data.initialized
    canRegister.value = result.data.registration_enabled
    setupTokenRequired.value = result.data.setup_token_required
    defaultCurrency.value = result.data.default_currency
    if (!savedLanguage) guestLanguage.value = supportedLanguage(result.data.default_language) ?? defaultLanguage
    if (!initialized.value) return
    try { user.value = (await api.get<User>('/users/me')).data }
    catch (error) {
      if ((error as {response?: {status?: number}}).response?.status !== 401) throw error
    }
  }
  async function refreshLedgers() {
    ledgers.value = (await api.get<Ledger[]>('/ledgers', { params: { include_archived: true } })).data
  }
  function loadCurrencies() {
    if (!currencyRequest) {
      loadingCurrencies.value = true
      currencyLoadFailed.value = false
      currencyRequest = api.get<CurrencyNames>('/currencies/names')
        .then(({ data }) => { currencyNames.value = data })
        .catch(() => { currencyLoadFailed.value = true })
        .finally(() => {
          if (currencyLoadFailed.value) currencyRequest = undefined
          loadingCurrencies.value = false
        })
    }
    return currencyRequest
  }
  async function saveProfile(fields: ProfileFields | Pick<ProfileFields, 'language'>) {
    const account = user.value
    if (!account || savingProfile.value) return false
    savingProfile.value = true
    try {
      let updated: User
      if ('display_name' in fields) {
        updated = (await api.put<User>('/users/me', fields)).data
      } else {
        await api.patch('/users/me/language', fields)
        updated = { ...account, language: fields.language }
      }
      if (user.value !== account) return false
      user.value = updated
      return true
    } finally {
      savingProfile.value = false
    }
  }
  async function logout() {
    await api.post('/auth/logout')
    user.value = null
    ledgers.value = []
  }
  return { user, initialized, canRegister, setupTokenRequired, defaultCurrency, ledgers, dark, hidden, language,
    guestLanguage, savingProfile, currencyNames, currencyOptions, loadingCurrencies, currencyLoadFailed,
    bootstrap, refreshLedgers, loadCurrencies, saveProfile, logout }
})
