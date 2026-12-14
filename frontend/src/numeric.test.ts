import { it, expect } from 'vitest'
import * as n from '../../shared/domain/numeric.js'
import * as money from '../../shared/domain/common.js'
import { checkNumbers } from '../../shared/tests/numeric-checks.js'
import { percentage, money as display } from './format'

it('matches shared financial rules in the WebView and standalone engine', () => checkNumbers(n, money))
it('formats exact decimal strings with half-even rounding', () => {
  expect(percentage('0.1225','en-US')).toBe('12.2%')
  expect(display('9007199254740.993','KWD','en-US')).toContain('9,007,199,254,740.993')
  expect(display('1.005','CNY','en-US')).toContain('1.00')
})
