import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { capabilities } from './config/capabilities'
import { repository as api } from './repositories/factory'
import { defaultLanguage, i18n, supportedLanguage } from './i18n'
import type { Language, Ledger, User } from './types'

type ProfileFields = Pick<User, 'display_name' | 'base_currency' | 'language'>
type CurrencyNames = Record<string, Record<Language, string>>

// Browsers may disable storage for documents opened directly from disk.
function preference(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}
function remember(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* Keep the in-memory preference. */ }
}

export const useWallet = defineStore('wallet', () => {
  const filePreferences = new Map<string, string>()
  const pendingBalances = ref(false)
  const user = ref<User | null>(null)
  const sqliteBackupsAvailable = ref(true)
  const ledgers = ref<Ledger[]>([])
  const baseCurrency = computed(() => user.value?.base_currency || ledgers.value[0]?.base_currency || 'CNY')
  // The previous theme stored light by default, so only a choice of the new light palette overrides black and gold.
  const dark = ref(preference('wealth-theme') !== 'light-gold')
  const hidden = ref(preference('wealth-hidden') === 'true')
  const savedLanguage = supportedLanguage(preference('wealth-language'))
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
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      const background = getComputedStyle(root).getPropertyValue('--bg').trim()
      meta.setAttribute('content', background)
      if (import.meta.env.WALLET_ANDROID === 'true') {
        root.classList.add('native-insets')
        void import('./platform/native').then(({ native }) => native.setBarTheme({ dark: value, background }))
          .catch(error => console.warn('System bar theme update failed', error))
      }
    }
    remember('wealth-theme', value ? 'dark' : 'light-gold')
  }, { immediate: true })
  watch(hidden, value => remember('wealth-hidden', String(value)))
  watch(language, (value, previous) => {
    i18n.global.locale.value = value
    guestLanguage.value = value
    document.documentElement.lang = value
    document.title = i18n.global.t('common.appName')
    if (previous !== undefined) remember('wealth-language', value)
  }, { immediate: true, flush: 'sync' })

  async function bootstrap() {
    const result = await api.get<{ default_language: Language; sqlite_backups_available: boolean }>('/auth/status')
    sqliteBackupsAvailable.value = result.data.sqlite_backups_available ?? true
    if (!savedLanguage) guestLanguage.value = supportedLanguage(result.data.default_language) ?? defaultLanguage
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
  return { user, ledgers, filePreferences, pendingBalances, baseCurrency, capabilities, dark, hidden, language, sqliteBackupsAvailable,
    guestLanguage, savingProfile, currencyNames, currencyOptions, loadingCurrencies, currencyLoadFailed,
    bootstrap, refreshLedgers, loadCurrencies, saveProfile, logout }
})
