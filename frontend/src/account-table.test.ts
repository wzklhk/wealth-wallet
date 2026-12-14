import { describe, expect, it } from 'vitest'
import { emptyAccountFilters, selectAccountRows, validateAmountRange } from './account-table'
import type { Account } from './types'
import type { AccountColumn } from './account-table'

function account(id: number, fields: Partial<Account> = {}): Account {
  return {
    id, ledger_id: 1, name: `Account ${id}`, type: '', currency: 'USD', institution: '',
    description: '', icon: '', color: '', sort_order: 0, is_investable: false, opened_on: null,
    role: 'OWNER', is_archived: false, latest: null, ...fields,
  }
}

function snapshot(accountId: number, balance: string, day: string) {
  return { id: accountId, account_id: accountId, balance, snapshot_date: day, currency: 'USD', notes: '' }
}

function position(id: number, converted: string | null, status = 'UPDATED') {
  return {
    id, ledger_id: 1, name: '', currency: 'USD', type: '', institution: '', original: '1',
    converted, rate: null, rate_path: [], snapshot_date: null, status, issue: null,
  }
}

const accounts = [
  account(1, { name: 'Account 10', type: 'Savings', latest: snapshot(1, '9999999999999999.02', '2026-12-01') }),
  account(2, { name: 'Account 2', type: 'Brokerage', institution: 'Union Bank', currency: 'CNY',
    latest: snapshot(2, '9999999999999999.01', '2026-11-30') }),
  account(3, { latest: snapshot(3, '-25.20', '2026-12-03'), is_archived: true }),
  account(4, { ledger_id: 2 }),
]
const positions = new Map([
  [1, position(1, '19999999999999999.02')],
  [2, position(2, '19999999999999999.01', 'CARRIED_FORWARD')],
  [3, position(3, null)],
  [4, position(4, '0.00', 'MISSING')],
])

it('compares long filter decimals without changing their precision', () => {
  expect(validateAmountRange({ from: '1.' + '0'.repeat(360) + '1', to: '1' })).toBe('accounts.invalidAmountRange')
})

describe('account table', () => {
  it.each<[AccountColumn, number[], number[]]>([
    ['name', [2, 3, 1, 4], [1, 3, 2, 4]],
    ['type', [2, 1, 3, 4], [1, 2, 3, 4]],
    ['currency', [2, 1, 3, 4], [1, 3, 2, 4]],
    ['balance', [3, 2, 1, 4], [1, 2, 3, 4]],
    ['converted', [2, 1, 3, 4], [1, 2, 3, 4]],
    ['snapshot', [2, 1, 3, 4], [3, 1, 2, 4]],
  ])('sorts %s within each ledger and keeps ties in the default order', (column, ascending, descending) => {
    expect(selectAccountRows(accounts, positions, emptyAccountFilters(), { column, direction: 'ascending' }, 'en')
      .map(row => row.id)).toEqual(ascending)
    expect(selectAccountRows(accounts, positions, emptyAccountFilters(), { column, direction: 'descending' }, 'en')
      .map(row => row.id)).toEqual(descending)
    expect(accounts.map(row => row.id)).toEqual([1, 2, 3, 4])
  })

  it('combines text, category, currency, exact inclusive amounts, dates, and status', () => {
    const filters = {
      ...emptyAccountFilters(), name: ' union BANK ', type: 'Brokerage', currency: 'CNY',
      balance: { from: '9999999999999999.01', to: '9999999999999999.010' },
      converted: { from: '19999999999999999.01', to: '19999999999999999.01' },
      snapshot: { from: '2026-11-30', to: '2026-11-30' }, snapshotStatus: 'CARRIED_FORWARD',
    }
    expect(selectAccountRows(accounts, positions, filters, undefined, 'en').map(row => row.id)).toEqual([2])
    expect(selectAccountRows(accounts, positions, { ...filters, name: 'account 2' }, undefined, 'en')).toHaveLength(1)
    expect(selectAccountRows(accounts, positions, { ...filters, currency: 'USD' }, undefined, 'en')).toHaveLength(0)
  })

  it('distinguishes no type, no snapshot, converted zero, and unavailable conversion', () => {
    const defaults = emptyAccountFilters()
    const select = (filters: Partial<typeof defaults>) => selectAccountRows(accounts, positions,
      { ...defaults, ...filters }, undefined, 'en').map(row => row.id)
    expect(select({ type: '' })).toEqual([3, 4])
    expect(select({ type: '', snapshotStatus: 'ARCHIVED' })).toEqual([3])
    expect(select({ snapshotStatus: 'MISSING', balance: { from: '0', to: '0' } })).toEqual([4])
    expect(select({ converted: { from: '', to: '0' } })).toEqual([4])
    expect(select({ snapshot: { from: '', to: '2026-12-03' } })).toEqual([1, 2, 3])
  })

  it('validates exact signed decimal bounds', () => {
    expect(validateAmountRange({ from: '-.5', to: '+0.10' })).toBeUndefined()
    expect(validateAmountRange({ from: '', to: '5.' })).toBeUndefined()
    expect(validateAmountRange({ from: '', to: '1,234.56' })).toBe('accounts.invalidAmount')
    expect(validateAmountRange({ from: '9999999999999999.02', to: '9999999999999999.01' }))
      .toBe('accounts.invalidAmountRange')
  })
})
