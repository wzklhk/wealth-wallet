import { describe, expect, it } from 'vitest'
import { label, localDate, money, percentage } from './format'

describe('financial display', () => {
  it('keeps missing values and zero visually distinct', () => {
    expect(money(null, 'CNY', 'en-US')).toBe('—')
    expect(money('0.00', 'CNY', 'en-US')).toContain('0.00')
  })
  it('hides money and percentages without fabricating missing values', () => {
    expect(money('3995.10', 'USD', 'en-US', true)).toBe('••••')
    expect(percentage('0.12', 'en-US', true)).toBe('••••')
    expect(percentage(null, 'en-US', true)).toBe('—')
  })
  it('formats JPY and local dates with the correct precision', () => {
    expect(money('120', 'JPY', 'en-US')).toBe('¥120')
    expect(localDate(new Date(2026, 0, 2))).toBe('2026-01-02')
    expect(label('CARRIED_FORWARD', false)).toBe('沿用旧余额')
  })
})
