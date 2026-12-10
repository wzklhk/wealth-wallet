export function localDate(value = new Date()) {
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-')
}

export function money(value: string | null | undefined, currency: string | null | undefined, locale: string, hide = false) {
  if (value === null || value === undefined || (!currency && !/^0(?:\.0+)?$/.test(value))) return '—'
  if (hide) return '••••'
  if (!currency) return new Intl.NumberFormat(locale).format(0)
  // ECMA-402 formats decimal strings exactly in modern browsers.
  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
  return (formatter.format as unknown as (decimal: string) => string)(value)
}

export function percentage(value: string | null | undefined, locale: string, hide = false) {
  if (value === null || value === undefined) return '—'
  return hide ? '••••' : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(Number(value))
}

export function formatDate(value: string | null | undefined, locale: string, monthOnly = false) {
  if (!value) return '—'
  // Date-only values from the API refer to calendar days, independent of the browser's time zone.
  const date = new Date(value.slice(0, 10) + 'T00:00:00Z')
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC', year: 'numeric', month: 'short', day: monthOnly ? undefined : 'numeric',
  }).format(date)
}
