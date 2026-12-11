import { describe, expect, it } from 'vitest'
import { balanceTrendAmount } from './balance-trend'
import type { HistoricalBalance } from './types'

const missing: HistoricalBalance = {
  assets: null, liabilities: null, net_worth: null, complete: false,
  known_assets: '0.00', known_liabilities: '0.00', known_net_worth: '0.00',
  account_count: 2, valued_account_count: 0, estimated: false,
}

describe('balance trend', () => {
  it('plots zero when no account could be valued or a ledger has no point', () => {
    expect(Number(balanceTrendAmount(missing, 'net_worth'))).toBe(0)
    expect(Number(balanceTrendAmount(undefined, 'net_worth'))).toBe(0)
  })

  it('includes known balances when some account values are missing', () => {
    const partial = { ...missing, known_liabilities: '40.00', known_net_worth: '-40.00', valued_account_count: 1 }
    expect(balanceTrendAmount(partial, 'liabilities')).toBe('40.00')
    expect(balanceTrendAmount(partial, 'net_worth')).toBe('-40.00')
  })
})
