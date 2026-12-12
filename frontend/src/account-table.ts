import type { Account, Position } from './types'

export type AccountColumn = 'name' | 'type' | 'currency' | 'balance' | 'converted' | 'snapshot'
export type AccountSort = { column: AccountColumn; direction: 'ascending' | 'descending' }
export type AccountRange = { from: string; to: string }

export function emptyAccountFilters() {
  return {
    name: '',
    type: null as string | null,
    currency: '',
    balance: { from: '', to: '' },
    converted: { from: '', to: '' },
    snapshot: { from: '', to: '' },
    snapshotStatus: '',
  }
}

const decimalPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

function decimalParts(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return { units: BigInt(whole + fraction), scale: fraction.length }
}

function compareDecimal(left: string, right: string) {
  const a = decimalParts(left)
  const b = decimalParts(right)
  const scale = Math.max(a.scale, b.scale)
  const leftUnits = a.units * 10n ** BigInt(scale - a.scale)
  const rightUnits = b.units * 10n ** BigInt(scale - b.scale)
  return leftUnits < rightUnits ? -1 : leftUnits > rightUnits ? 1 : 0
}

export function validateAmountRange({ from, to }: AccountRange) {
  if ([from, to].some(value => value && !decimalPattern.test(value))) return 'accounts.invalidAmount'
  if (from && to && compareDecimal(from, to) > 0) return 'accounts.invalidAmountRange'
}

export function snapshotStatus(account: Account, position: Position | undefined) {
  if (account.is_archived) return 'ARCHIVED'
  return position?.status || (!account.latest ? 'MISSING' : '')
}

function withinRange(value: string | null | undefined, { from, to }: AccountRange, compare: (a: string, b: string) => number) {
  if (!from && !to) return true
  return value != null && (!from || compare(value, from) >= 0) && (!to || compare(value, to) <= 0)
}

function compareText(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0
}

export function selectAccountRows(
  accounts: Account[],
  positions: ReadonlyMap<number, Position>,
  filters: ReturnType<typeof emptyAccountFilters>,
  sort: AccountSort | undefined,
  locale: string,
) {
  const query = filters.name.trim().toLocaleLowerCase(locale)
  const matches = accounts.filter(account => {
    const position = positions.get(account.id)
    return (!query || [account.name, account.institution].some(text => text.toLocaleLowerCase(locale).includes(query))) &&
      (filters.type === null || account.type === filters.type) &&
      (!filters.currency || account.currency === filters.currency) &&
      withinRange(account.latest?.balance ?? '0', filters.balance, compareDecimal) &&
      withinRange(position?.converted, filters.converted, compareDecimal) &&
      withinRange(account.latest?.snapshot_date, filters.snapshot, compareText) &&
      (!filters.snapshotStatus || snapshotStatus(account, position) === filters.snapshotStatus)
  })
  if (!sort) return matches

  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
  const value = (account: Account) => {
    switch (sort.column) {
      case 'balance': return account.latest?.balance ?? '0'
      case 'converted': return positions.get(account.id)?.converted
      case 'snapshot': return account.latest?.snapshot_date
      default: return account[sort.column] || null
    }
  }
  const compare = sort.column === 'balance' || sort.column === 'converted' ? compareDecimal
    : sort.column === 'snapshot' ? compareText : collator.compare

  return matches.sort((left, right) => {
    if (left.ledger_id !== right.ledger_id) return left.ledger_id - right.ledger_id
    const a = value(left)
    const b = value(right)
    if (a == null) return b == null ? 0 : 1
    if (b == null) return -1
    return sort.direction === 'ascending' ? compare(a, b) : compare(b, a)
  })
}
