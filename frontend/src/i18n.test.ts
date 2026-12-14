import { AxiosError, AxiosHeaders } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, errorMessage } from './api'
import { translateImportError } from './api-errors'
import { enumLabel, i18n, importSheetLabel, supportedLanguage } from './i18n'
import en from './locales/en'
import { useWallet } from './store'
import type { User } from './types'

afterEach(() => {
  i18n.global.locale.value = 'zh-CN'
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('translations', () => {
  it.each([['en', 'Save'], ['zh-CN', '保存']] as const)('renders every message in %s', (language, saveLabel) => {
    i18n.global.locale.value = language
    const warn = vi.spyOn(console, 'warn')
    const error = vi.spyOn(console, 'error')
    for (const [group, entries] of Object.entries(en)) {
      for (const name of Object.keys(entries)) {
        const key = `${group}.${name}`
        expect(i18n.global.te(key, language)).toBe(true)
        expect(i18n.global.t(key, {
          count: 2, currency: 'CNY', date: '2026-01-02', account: 'Savings', status: 500,
          sheet: 'Ledgers', row: 2, message: 'Error', created: 1, existing: 0, language: 'English',
        })).not.toBe(key)
      }
    }
    expect(i18n.global.t('common.save')).toBe(saveLabel)
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('handles plural forms and translates known domain values', () => {
    expect(enumLabel('CARRIED_FORWARD')).toBe('沿用旧余额')
    expect(enumLabel('OTHER')).toBe('OTHER')
    expect(i18n.global.t('common.accountCount', 2)).toBe('2 个账户')
    i18n.global.locale.value = 'en'
    expect(enumLabel('CARRIED_FORWARD')).toBe('Carried forward')
    expect(i18n.global.t('common.accountCount', 1)).toBe('1 account')
    expect(i18n.global.t('common.accountCount', 2)).toBe('2 accounts')
  })

  it('updates API and import errors for the active language', () => {
    const config = { headers: new AxiosHeaders() }
    const response = { config, data: { detail: 'Invalid username or password' }, status: 401, statusText: '', headers: {} }
    const error = new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, undefined, response)
    expect(errorMessage(error)).toBe('用户名或密码不正确')
    expect(translateImportError('Amount exceeds JPY precision or storage range')).toBe('金额超出 JPY 的精度或存储范围')
    expect(translateImportError('name: Field required')).toBe('name: 必填字段')
    expect(translateImportError('balance: Value error, Decimal input should have no more than 6 decimal places'))
      .toBe('balance: 小数最多允许 6 位')
    i18n.global.locale.value = 'en'
    expect(errorMessage(error)).toBe('Invalid username or password')
    expect(translateImportError('name: Field required')).toBe('name: Field required')
  })

  it('localizes import sheet names in previews and validation errors', () => {
    const names = ['Ledgers', 'Accounts', 'Account Snapshots', 'Exchange Rates', 'Financial Records']
    const detail = 'Account Snapshots: account column Accounts is missing from Accounts'
    const config = { headers: new AxiosHeaders() }
    const response = { config, data: { detail }, status: 422, statusText: '', headers: {} }
    const error = new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, undefined, response)

    expect(names.map(importSheetLabel)).toEqual(['账本', '账户', '余额快照', '汇率', '财务记录'])
    expect(errorMessage(error)).toBe('余额快照中的账户列 Accounts 未在「账户」工作表中定义')
    expect(translateImportError('Exchange Rates: missing columns rate')).toBe('汇率缺少列 rate')
    expect(importSheetLabel('Custom Sheet')).toBe('Custom Sheet')

    i18n.global.locale.value = 'en'
    expect(names.map(importSheetLabel)).toEqual(names)
    expect(errorMessage(error)).toBe(detail)
  })
})

describe('language preferences', () => {
  const storage = new Map<string, string>()
  const root = { lang: '', classList: { toggle: vi.fn() } }
  const user: User = {
    id: 1, username: 'owner', display_name: 'Owner', language: 'zh-CN',
    base_currency: 'CNY', is_admin: true, is_active: true,
  }
  const authStatus = { default_language: 'en' }

  beforeEach(() => {
    storage.clear()
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key), setItem: storage.set.bind(storage) })
    vi.stubGlobal('document', { documentElement: root, querySelector: () => null })
    setActivePinia(createPinia())
  })

  it('allows local files to start and change language without browser storage', () => {
    const blocked = () => { throw new DOMException('Storage unavailable', 'SecurityError') }
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked })
    const wallet = useWallet()
    wallet.guestLanguage = 'en'
    expect(wallet.language).toBe('en')
    expect(document.title).toBe('Wealth Wallet')
  })

  it('uses the server default on first visit and honors a saved guest preference', async () => {
    vi.spyOn(api, 'get').mockImplementation(async url => {
      if (url === '/auth/status') return { data: authStatus }
      throw { response: { status: 401 } }
    })
    const wallet = useWallet()
    await wallet.bootstrap()
    expect(wallet.language).toBe('en')
    expect(root.lang).toBe('en')
    expect(document.title).toBe('Wealth Wallet')
    wallet.guestLanguage = 'zh-CN'
    expect(document.title).toBe('财富钱包')
    setActivePinia(createPinia())
    const restored = useWallet()
    await restored.bootstrap()
    expect(restored.language).toBe('zh-CN')
  })

  it('applies the profile language and keeps it after logout', async () => {
    storage.set('wealth-language', 'en')
    vi.spyOn(api, 'post').mockResolvedValue({data:undefined})
    const wallet = useWallet()
    wallet.user = user
    expect(i18n.global.locale.value).toBe('zh-CN')
    expect(root.lang).toBe('zh-CN')
    expect(storage.get('wealth-language')).toBe('zh-CN')
    wallet.user = { ...user, language: 'en' }
    expect(i18n.global.locale.value).toBe('en')
    await wallet.logout()
    expect(wallet.language).toBe('en')
    expect(root.lang).toBe('en')
  })

  it('switches the active language only after the account preference is saved', async () => {
    const wallet = useWallet()
    wallet.user = user
    const patch = vi.spyOn(api, 'patch').mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({data:undefined})
    await expect(wallet.saveProfile({ language: 'en' })).rejects.toThrow('Offline')
    expect(wallet.language).toBe('zh-CN')
    expect(wallet.savingProfile).toBe(false)

    const saving = wallet.saveProfile({ language: 'en' })
    expect(wallet.savingProfile).toBe(true)
    expect(wallet.language).toBe('zh-CN')
    await expect(wallet.saveProfile({ language: 'zh-CN' })).resolves.toBe(false)
    await expect(saving).resolves.toBe(true)
    expect(patch).toHaveBeenCalledTimes(2)
    expect(patch).toHaveBeenLastCalledWith('/users/me/language', { language: 'en' })
    expect(wallet.user).toEqual({ ...user, language: 'en' })
    expect(i18n.global.locale.value).toBe('en')
    expect(storage.get('wealth-language')).toBe('en')
    expect(wallet.savingProfile).toBe(false)
  })

  it('shares the currency list between controls, retries a failed load, and localizes the labels', async () => {
    const get = vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({
      data: { USD: { en: 'US Dollar', 'zh-CN': '美元' } },
    })
    const wallet = useWallet()

    await Promise.all([wallet.loadCurrencies(), wallet.loadCurrencies()])
    expect(get).toHaveBeenCalledTimes(1)
    expect(wallet.currencyLoadFailed).toBe(true)
    expect(wallet.loadingCurrencies).toBe(false)

    await Promise.all([wallet.loadCurrencies(), wallet.loadCurrencies()])
    expect(wallet.currencyLoadFailed).toBe(false)
    expect(wallet.currencyOptions).toEqual([{ value: 'USD', label: 'USD · 美元' }])
    wallet.guestLanguage = 'en'
    expect(wallet.currencyOptions).toEqual([{ value: 'USD', label: 'USD · US Dollar' }])
    await wallet.loadCurrencies()
    expect(get).toHaveBeenCalledTimes(2)
    expect(get).toHaveBeenLastCalledWith('/currencies/names')
  })

  it('ignores unsupported and invalid locale values', () => {
    expect(supportedLanguage('fr')).toBeUndefined()
    expect(supportedLanguage('constructor')).toBeUndefined()
    expect(supportedLanguage(null)).toBeUndefined()
  })
})
