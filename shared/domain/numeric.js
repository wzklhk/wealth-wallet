import Decimal from 'decimal.js'
import policy from './numeric.json' with { type: 'json' }

export { policy }
export const D = Decimal.clone({ precision: policy.precision, rounding: Decimal[policy.rounding] })
export const FX = D.clone({ precision: policy.fxPrecision })
const literal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

export function parse(value) {
  if (Decimal.isDecimal(value)) {
    if (value.isFinite() && Math.abs(value.e) <= 10000) return new D(value)
  } else if (typeof value === 'string' || typeof value === 'number') {
    const text = String(value).trim()
    if (text.length <= 10000 && literal.test(text)) {
      const n = new D(text)
      if (n.isFinite() && Math.abs(n.e) <= 10000 && (!n.isZero() || !/[1-9]/.test(text.split(/e/i)[0]))) return n
    }
  }
  throw new RangeError('Input should be a valid decimal')
}

// Only callers that retained the original JSON number token may mark a string as numeric.
const corrections = { amount: 0, rate: 0 }
export const normalizationCounts = () => ({ ...corrections })
export function normalize(value, field, numericToken = false) {
  if (typeof value !== 'number' && !numericToken) return value
  const kind = field === 'rate' ? 'rate' : 'amount'
  const { whole, places } = policy[kind]
  const { tail } = policy
  if (typeof value === 'string' && value.length > 100) return value
  const n = parse(value)
  if (n.e >= whole || n.dp() <= places || n.sd() <= tail.digits || n.sd() > tail.maxDigits) return value
  const candidate = n.toSignificantDigits(tail.digits)
  const delta = n.minus(candidate).abs()
  if (candidate.e >= whole || candidate.dp() > places || delta.gt(tail.absolute) ||
      delta.gt(n.abs().mul(tail.relative)) || delta.gt(new D(10).pow(-places).div(2))) return value
  corrections[kind]++
  return candidate.toFixed()
}

export function validate(value, field) {
  if (typeof value === 'string' && value.trim().length > 100) throw new RangeError('Input should be a valid decimal')
  const n = parse(normalize(value, field))
  const { whole, places } = field === 'rate' ? policy.rate : policy.amount
  if (n.e >= whole) throw new RangeError('Decimal input should have no more than ' + whole + ' digits before the decimal point')
  if (n.dp() > places) throw new RangeError('Decimal input should have no more than ' + places + ' decimal places')
  if (field === 'rate' && !n.gt(0)) throw new RangeError('Input should be greater than 0')
  return n
}

export const add = (a, b) => parse(a).plus(parse(b))
export const subtract = (a, b) => parse(a).minus(parse(b))
export const multiply = (a, b) => parse(a).times(parse(b))
export function divide(a, b) {
  const divisor = parse(b)
  if (divisor.isZero()) throw new RangeError('Division by zero')
  return parse(a).div(divisor)
}
export const sum = values => values.reduce(add, new D(0))
export const average = values => divide(sum(values), values.length)
export const compare = (a, b) => parse(a).cmp(parse(b))
export const equals = (a, b) => compare(a, b) === 0
export const min = (a, b) => D.min(parse(a), parse(b))
export const max = (a, b) => D.max(parse(a), parse(b))
export const abs = value => parse(value).abs()
export const round = (value, places) => parse(value).toDecimalPlaces(places)
export const format = (value, places) => round(value, places).toFixed(places)
export const serialize = value => parse(value).toFixed()
export const deserialize = parse
