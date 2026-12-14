import assert from 'node:assert/strict'
import cases from './numeric-cases.json' with { type: 'json' }

export function checkNumbers(n, { minor, major }) {
  const { add, subtract, multiply, divide, sum, average, equals, format, serialize, validate } = n
  assert.equal(serialize(add('0.1','0.2')), '0.3')
  assert.ok(equals(add('0.1','0.2'), '0.3'))
  assert.equal(serialize(subtract('0.3','0.1')), '0.2')
  assert.equal(serialize(multiply('0.1',3)), '0.3')
  assert.equal(serialize(divide('0.3','0.1')), '3')
  assert.equal(serialize(sum(Array(10000).fill('0.01'))), '100')
  assert.equal(serialize(average(['0.1','0.2'])), '0.15')
  assert.equal(serialize(divide(1,3)), '0.' + '3'.repeat(384))
  assert.equal(format('1.005',2), '1.00')
  assert.equal(format('-1.015',2), '-1.02')
  assert.equal(serialize(add('-0.3','0.3')), '0')
  assert.equal(serialize(add('9999999999999.99','0.01')), '10000000000000')
  assert.throws(() => divide(1,0))
  assert.throws(() => average([]))
  for (const [value, code, units, text] of cases.amounts) {
    assert.equal(minor(validate(value,'amount'),code), units)
    assert.equal(major(units,code), text)
  }
  for (const value of [...cases.invalid, NaN, Infinity, -Infinity]) assert.throws(() => validate(value,'amount'))
  for (const [value, expected] of cases.rates) assert.equal(serialize(validate(value,'rate')), expected)
  for (const value of cases.invalidRates) assert.throws(() => validate(value,'rate'))
  assert.throws(() => minor('1.001','CNY'))
  assert.throws(() => minor('9223372036854775808','JPY'))
  assert.ok(n.normalizationCounts().amount > 0)
}
