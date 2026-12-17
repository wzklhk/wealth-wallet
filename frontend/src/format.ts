import { format } from '../../shared/domain/numeric.js'
import precision from '../../shared/domain/currencies.json'
import type { HistoryGranularity } from './analytics-query'

export function localDate(value = new Date()) {
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-')
}

export function money(value: string | null | undefined, currency: string | null | undefined, locale: string, hide = false) {
  if (value === null || value === undefined || (!currency && !/^0(?:\.0+)?$/.test(value))) return '—'
  if (hide) return '••••'
  if (!currency) return new Intl.NumberFormat(locale).format(0)
  // ECMA-402 formats decimal strings exactly in modern browsers.
  const places = precision[currency as keyof typeof precision]
  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: places, maximumFractionDigits: places })
  return (formatter.format as unknown as (decimal: string) => string)(format(value, places))
}

export function percentage(value: string | null | undefined, locale: string, hide = false) {
  if (value === null || value === undefined) return '—'
  if (hide) return '••••'
  const formatter = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  return (formatter.format as unknown as (decimal: string) => string)(format(value, 3))
}

const dateFormats = new Map<string, Intl.DateTimeFormat>()

function formatCalendarDate(value: string | null | undefined, locale: string, options: Intl.DateTimeFormatOptions) {
  if (!value) return '—'
  // Date-only values from the API refer to calendar days, independent of the browser's time zone.
  const date = new Date(value.slice(0, 10) + 'T00:00:00Z')
  const key = locale + ':' + (options.day ? 'day' : options.month ? 'month' : 'year')
  let formatter = dateFormats.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })
    dateFormats.set(key, formatter)
  }
  return formatter.format(date)
}

export function formatDate(value: string | null | undefined, locale: string, monthOnly = false) {
  return formatCalendarDate(value, locale, { year: 'numeric', month: 'short', day: monthOnly ? undefined : 'numeric' })
}

export function formatHistoryDate(value: string, locale: string, granularity: HistoryGranularity) {
  if (granularity === 'quarter') {
    const number = Math.ceil(Number(value.slice(5,7))/3)
    return value.slice(0,4) + (locale.startsWith('zh') ? '年第' + number + '季度' : ' Q' + number)
  }
  return granularity === 'year' ? formatCalendarDate(value, locale, { year: 'numeric' })
    : formatDate(value, locale, granularity === 'month')
}
