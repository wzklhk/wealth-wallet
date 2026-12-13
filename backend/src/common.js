import Decimal from 'decimal.js'
import precision from './currencies.json' with { type: 'json' }

Decimal.set({ precision: 384, rounding: Decimal.ROUND_HALF_EVEN })
export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
export function check(condition, status, message) {
  if (!condition) throw new ApiError(status, message)
}
export class Preview extends Error {
  constructor(data) {
    super('Discard changes')
    this.data = data
  }
}
export const pick = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k]]))
export const today = () => new Date().toLocaleDateString('sv-SE')
export const iso = (date) => date.toISOString().slice(0, 10)
export const shift = (day, n) => iso(new Date(Date.parse(day) + n * 86400000))
export const monthStart = (day) => day.slice(0, 8) + '01'
export function monthEnd(day) {
  const date = new Date(day)
  date.setUTCMonth(date.getUTCMonth() + 1, 0)
  return iso(date)
}
export const currencies = Object.keys(precision)
export function minor(amount, currency) {
  const value = new Decimal(amount).mul(10 ** precision[currency])
  check(
    value.isInteger() && value.abs().lte('9223372036854775807'),
    422,
    `Amount exceeds ${currency} precision or storage range`,
  )
  return value.toFixed(0)
}
export const show = (value, currency) => new Decimal(value).toFixed(precision[currency])
export const major = (value, currency) => show(new Decimal(value).div(10 ** precision[currency]), currency)
export function money(row) {
  if (!row) return null
  const field = 'balance' in row ? 'balance' : 'amount'
  return { ...row, [field]: major(row[field], row.currency) }
}
