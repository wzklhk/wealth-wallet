import type { HistoricalBalance } from './types'

export type BalanceKey = 'net_worth' | 'assets' | 'liabilities'

export function balanceTrendAmount(point: HistoricalBalance | undefined, key: BalanceKey): string {
  return point?.[key] ?? point?.[`known_${key}`] ?? '0'
}
