import { describe, expect, it } from 'vitest'
import { formatDate, formatHistoryDate, localDate, money, percentage } from './format'

describe('financial display', () => {
  it('keeps missing values and zero visually distinct', () => {
    expect(money(null, 'CNY', 'en-US')).toBe('—')
    expect(money('0.00', 'CNY', 'en-US')).toContain('0.00')
    expect(money('0', null, 'zh-CN')).toBe('0')
    expect(money('0', null, 'zh-CN', true)).toBe('••••')
    expect(money('1', null, 'zh-CN')).toBe('—')
  })
  it('hides money and percentages without fabricating missing values', () => {
    expect(money('3995.10', 'USD', 'en-US', true)).toBe('••••')
    expect(percentage('0.12', 'en-US', true)).toBe('••••')
    expect(percentage(null, 'en-US', true)).toBe('—')
  })
  it('formats JPY and local dates with the correct precision', () => {
    expect(money('120', 'JPY', 'en-US')).toBe('¥120')
    expect(localDate(new Date(2026, 0, 2))).toBe('2026-01-02')
  })
  it('localizes calendar dates and month summaries without shifting the day', () => {
    expect(formatDate('2026-01-02', 'en')).toBe('Jan 2, 2026')
    expect(formatDate('2026-01-02', 'zh-CN')).toBe('2026年1月2日')
    expect(formatDate('2026-01-02', 'en', true)).toBe('Jan 2026')
    expect(formatDate('2026-01-02', 'zh-CN', true)).toBe('2026年1月')
    expect(formatHistoryDate('2025-12-31', 'en', 'year')).toBe('2025')
    expect(formatHistoryDate('2026-01-02', 'zh-CN', 'year')).toBe('2026年')
    expect(formatDate(null, 'zh-CN')).toBe('—')
  })
})
