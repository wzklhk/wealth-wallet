export function localDate(value = new Date()) {
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-')
}

export function money(value: string | null | undefined, currency: string, locale: string, hide = false) {
  if (value === null || value === undefined) return '—'
  if (hide) return '••••'
  // ECMA-402 formats decimal strings exactly in modern browsers.
  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
  return (formatter.format as unknown as (decimal: string) => string)(value)
}

export function percentage(value: string | null | undefined, locale: string, hide = false) {
  if (value === null || value === undefined) return '—'
  return hide ? '••••' : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(Number(value))
}

const labels: Record<string, [string, string]> = {
  ASSET: ['Asset', '资产'], LIABILITY: ['Liability', '负债'], OWNER: ['Owner', '所有者'],
  EDITOR: ['Editor', '编辑者'], VIEWER: ['Viewer', '查看者'], UPDATED: ['Updated', '已更新'],
  CARRIED_FORWARD: ['Carried forward', '沿用旧余额'], MISSING: ['Missing balance', '缺少余额'],
  MISSING_SNAPSHOT: ['Missing snapshot', '缺少快照'], MISSING_RATE: ['Missing exchange rate', '缺少汇率'],
  INCOME: ['Income', '收入'], EXPENSE: ['Expense', '支出'], INVESTMENT_GAIN: ['Investment gain', '投资盈利'],
  INVESTMENT_LOSS: ['Investment loss', '投资亏损'], TRANSFER_IN: ['Transfer in', '资金转入'],
  TRANSFER_OUT: ['Transfer out', '资金转出'], ADJUSTMENT: ['Adjustment', '其他调整'],
  TRANSACTION: ['Transaction', '单笔'], MONTHLY: ['Monthly summary', '月度汇总'],
  INVESTABLE: ['Investable', '可投资'], NON_INVESTABLE: ['Non-investable', '非可投资'],
}

export function label(value: string, english: boolean) {
  return labels[value]?.[english ? 0 : 1] || value
}
