import { expect, it, vi } from 'vitest'
import { request } from './native'
import cases from '../../../shared/tests/numeric-cases.json'

const http = vi.hoisted(() => vi.fn())
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ http }) }))

it('preserves financial strings through the Android remote JSON bridge', async () => {
  const payload = {
    snapshots: cases.amounts.map(([,currency,,balance]) => ({ currency, balance })),
    rates: cases.rates.map(([,rate]) => ({ rate })),
  }
  http.mockImplementation(async ({ content }) => {
    expect(JSON.parse(atob(content))).toEqual(payload)
    return { status: 200, body: content }
  })
  expect(await request('post', '/precision-test', payload, 'https://test.invalid')).toEqual(payload)
  expect(http).toHaveBeenCalledOnce()
})
