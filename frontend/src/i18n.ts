import { createI18n } from 'vue-i18n'
import en from './locales/en'
import zhCN from './locales/zh-CN'
import type { Language } from './types'

export const defaultLanguage: Language = 'zh-CN'
export const languageNames: Record<Language, string> = { 'zh-CN': '简体中文', en: 'English' }

export function supportedLanguage(value: unknown): Language | undefined {
  if (typeof value === 'string' && Object.hasOwn(languageNames, value)) return value as Language
}

export const i18n = createI18n<[typeof en], Language, false>({
  legacy: false,
  globalInjection: false,
  locale: defaultLanguage,
  fallbackLocale: 'en',
  messages: { en, 'zh-CN': zhCN },
})

export function enumLabel(value: string) {
  return Object.hasOwn(en.enums, value) ? i18n.global.t(`enums.${value}`) : value
}

const importSheetKeys = new Map<string, keyof typeof en.importSheets>([
  ['Ledgers', 'ledgers'],
  ['Accounts', 'accounts'],
  ['Account Snapshots', 'snapshots'],
  ['Exchange Rates', 'exchangeRates'],
  ['Financial Records', 'financialRecords'],
])

export function importSheetLabel(name: string) {
  const key = importSheetKeys.get(name)
  return key ? i18n.global.t(`importSheets.${key}`) : name
}
