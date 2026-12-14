import { createRepository } from '../repositories/factory'
import Excel from 'exceljs'
import type { Report } from '../types'
import { describe, expect, it, vi } from 'vitest'
import { readWorkbook, workbook } from '../../../shared/domain/workbook-format.js'
import cases from '../../../shared/tests/numeric-cases.json'
import { emptyWallet } from './model'
import { chooseWallet, FileOpenError, saveExcel } from './save'
import { createSession } from './session'
import { openWorkbook, saveWorkbook, writeFile } from './workbook'

const day = '2024-01-02'
const first = { account_id: 1, balance: '10.25', currency: 'USD', snapshot_date: day, notes: 'a\nb' }
const second = { account_id: 2, balance: '-5', currency: 'CNY', snapshot_date: '2024-01-03' }
const quote = { base_currency: 'USD', quote_currency: 'CNY', rate: '7.2', rate_date: day, source: 'manual' }
const file = (bytes: ArrayBuffer | Uint8Array) => new File([new Uint8Array(bytes)], 'Wallet.xlsx')

async function fixture() {
  const session = createSession()
  session.reset(emptyWallet(), true)
  const api = createRepository({ execute: session.execute })
  await api.post('/ledgers', { name: 'My ledger' })
  for (const name of ['Cash', 'Cash', 'Empty']) await api.post('/accounts', { ledger_id: 1, name })
  return { ...session, api }
}

describe('Excel file mode', () => {
  it('applies the shared currency cases to numeric and text snapshot cells', async () => {
    const book = new Excel.Workbook()
    const sheet = book.addWorksheet('Account Snapshots')
    sheet.addRow(['Date', 'Cash'])
    const cell = sheet.addRow([day]).getCell(2)
    async function read(value: number | string) {
      cell.value = value
      return openWorkbook(file(await book.xlsx.writeBuffer()))
    }
    for (const [value, currency, units] of cases.amounts) {
      if (currency !== 'CNY') continue
      expect((await read(value)).snapshots.map(s => s.balance)).toEqual([units])
    }
    for (const value of ['0.30000000000000004', 1.001, 0.00000001]) {
      await expect(read(value)).rejects.toThrow(/Cash/)
    }
  })

  it('normalizes numeric records and rates while preserving exact decimal text through XLSX', async () => {
    const book = new Excel.Workbook()
    book.addWorksheet('Ledgers').addRows([['ledger_key','name'],['L','Family']])
    book.addWorksheet('Financial Records').addRows([
      ['ledger_key','record_date','record_type','amount','currency'],
      ['L',day,'INCOME',3704.100000000001,'CNY'],
    ])
    book.addWorksheet('Exchange Rates').addRows([
      ['base_currency','quote_currency','rate_date','source','rate'],
      ['USD','CNY',day,'test',0.30000000000000004],
      ['EUR','CNY',day,'test','7.1234567890123456'],
    ])
    const data = await openWorkbook(file(await book.xlsx.writeBuffer()))
    expect(data.records[0].amount).toBe('370410')
    expect(data.rates.map(r => r.rate)).toEqual(['0.3','7.1234567890123456'])
    const restored = await openWorkbook(file(await saveWorkbook(data, 'en')))
    expect(restored.rates).toEqual(data.rates)
    expect(restored.records[0].amount).toBe('370410')
    book.getWorksheet('Financial Records')!.getCell('D2').value = '3704.101'
    await expect(openWorkbook(file(await book.xlsx.writeBuffer()))).rejects.toThrow(/2.*amount.*CNY/)
    book.getWorksheet('Financial Records')!.getCell('D2').value = '3704.100000000001'
    await expect(openWorkbook(file(await book.xlsx.writeBuffer()))).rejects.toThrow(/2.*amount.*6/)
  })

  it('opens, reports and saves duplicate account columns without native Map.groupBy', async () => {
    const native = Map.groupBy
    try {
      Reflect.deleteProperty(Map, 'groupBy')
      const { current, api, reset } = await fixture()
      await api.post('/snapshots/batch', { items: [first, second] })
      const snapshot = current.value!
      reset(await openWorkbook(file(await saveWorkbook(snapshot, 'zh-CN'))))
      expect(current.value).toEqual(snapshot)
      const report = await api.get<Report>('/dashboard', { params: { day: second.snapshot_date } })
      expect(report.data.accounts.map(a => a.status)).toEqual(['CARRIED_FORWARD', 'UPDATED', 'MISSING'])
    } finally {
      Object.defineProperty(Map, 'groupBy', { value: native, configurable: true, writable: true })
    }
  })

  it('never opens the fallback picker after a native selection, failure or cancellation', async () => {
    const click = vi.fn()
    const input = { click } as unknown as HTMLInputElement
    const getFile = vi.fn().mockRejectedValueOnce(new DOMException('Busy', 'NotReadableError'))
    const picker = vi.fn().mockResolvedValueOnce([{ getFile }])
      .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
      .mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
    vi.stubGlobal('window', { showOpenFilePicker: picker })
    try {
      await expect(chooseWallet(input)).rejects.toThrow(/NotReadableError/)
      expect(getFile).toHaveBeenCalledOnce()
      await expect(chooseWallet(input)).rejects.toBeInstanceOf(FileOpenError)
      expect(await chooseWallet(input)).toBeUndefined()
      expect(picker).toHaveBeenCalledTimes(3)
      expect(click).not.toHaveBeenCalled()
      vi.stubGlobal('window', {})
      await chooseWallet(input)
      expect(click).toHaveBeenCalledOnce()
    } finally { vi.unstubAllGlobals() }
  })

  it('picks immediately and never writes a failed or empty export', async () => {
    const createWritable = vi.fn()
    const pick = vi.fn().mockResolvedValue({ name: 'new.xlsx', createWritable })
    const download = vi.fn()
    const encode = vi.fn().mockRejectedValueOnce(Error('Failed export')).mockResolvedValueOnce(new Uint8Array())
    const options = { name: 'wallet.xlsx', encode, pick }
    const saving = saveExcel(options, download)
    expect(pick).toHaveBeenCalledExactlyOnceWith('wallet.xlsx')
    expect(encode).not.toHaveBeenCalled()
    await expect(saving).rejects.toThrow('Failed export')
    await expect(saveExcel(options, download)).rejects.toThrow(/未生成/)
    expect(createWritable).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
    await expect(openWorkbook(file(new Uint8Array()))).rejects.toThrow(/0 字节/)
  })

  it('reports an incomplete write without opening another dialog', async () => {
    const writer = { write: vi.fn(), close: vi.fn() }
    const target = { name: 'chosen.xlsx', createWritable: async () => writer,
      getFile: async () => file(new Uint8Array()) } as unknown as FileSystemFileHandle
    const encode = vi.fn(() => saveWorkbook(emptyWallet(), 'zh-CN'))
    const download = vi.fn()
    await expect(saveExcel({ name: target.name, encode, target }, download)).rejects.toThrow(/文件大小不符/)
    expect(encode).toHaveBeenCalledOnce()
    expect(download).not.toHaveBeenCalled()
  })

  it('never starts a second save when the chosen destination rejects writes', async () => {
    const { current, dirty, api, markSaved } = await fixture()
    const snapshot = current.value!
    const encode = vi.fn(() => saveWorkbook(snapshot, 'zh-CN'))
    const target = {
      name: 'chosen.xlsx',
      createWritable: vi.fn().mockRejectedValue(new DOMException('The request is not allowed', 'NotAllowedError')),
    } as unknown as FileSystemFileHandle
    const download = vi.fn()
    await expect(saveExcel({ name: 'wallet.xlsx', pick: async () => target, encode }, download))
      .rejects.toThrow(/无法写入文件/)
    expect(encode).toHaveBeenCalledOnce()
    expect(download).not.toHaveBeenCalled()
    expect(dirty.value).toBe(true)
    await api.post('/snapshots', first)
    markSaved(snapshot)
    expect(dirty.value).toBe(true)
  })

  it('distinguishes picker cancellation from blocked access and allows normal downloads', async () => {
    const encode = vi.fn(async () => new Uint8Array([10]))
    const pick = vi.fn().mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
      .mockRejectedValueOnce(new DOMException('Blocked', 'SecurityError'))
    const download = vi.fn()
    const options = { name: 'wallet.xlsx', encode, pick }
    expect(await saveExcel(options, download)).toEqual({ kind: 'cancelled' })
    expect(encode).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
    expect(await saveExcel(options, download)).toMatchObject({ kind: 'downloaded' })
    expect(await saveExcel({ ...options, pick: undefined }, download)).toMatchObject({ kind: 'downloaded' })
    expect(download).toHaveBeenCalledTimes(2)
  })

  it('requests write access before encoding and never repicks on denial', async () => {
    const requestPermission = vi.fn().mockResolvedValue('denied')
    const target = { name: 'A.xlsx', requestPermission } as unknown as FileSystemFileHandle
    const encode = vi.fn()
    const pick = vi.fn()
    const download = vi.fn()
    await expect(saveExcel({ name: target.name, target, encode, pick }, download)).rejects.toThrow(/写入权限/)
    expect(requestPermission).toHaveBeenCalledExactlyOnceWith({ mode: 'readwrite' })
    expect(encode).not.toHaveBeenCalled()
    expect(pick).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  })

  it('reuses a chosen handle and surfaces failures without downloading', async () => {
    const writer = { write: vi.fn(), close: vi.fn(), abort: vi.fn().mockResolvedValue(undefined) }
    const createWritable = vi.fn().mockResolvedValue(writer)
    const target = { name: 'chosen.xlsx', createWritable, getFile: async () => file(new Uint8Array([1])) } as unknown as FileSystemFileHandle
    const encode = vi.fn(async () => new Uint8Array([1]))
    const download = vi.fn()
    const options = { name: target.name, target, encode, pick: vi.fn() }
    expect(await saveExcel(options, download)).toEqual({ kind: 'written', target })
    expect(options.pick).not.toHaveBeenCalled()
    writer.close.mockRejectedValueOnce(new DOMException('Disk error', 'AbortError'))
    await expect(saveExcel(options, download)).rejects.toThrow('Disk error')
    expect(writer.abort).toHaveBeenCalledOnce()
    encode.mockRejectedValueOnce(new DOMException('Encoding failed', 'NotAllowedError'))
    await expect(saveExcel(options, download)).rejects.toThrow('Encoding failed')
    expect(download).not.toHaveBeenCalled()
    createWritable.mockRejectedValueOnce(new DOMException('Revoked', 'NotAllowedError'))
    await expect(saveExcel(options, download)).rejects.toThrow(/写入权限/)
    expect(download).not.toHaveBeenCalled()
  })

  it('commits a file handle only on success and aborts a failed write', async () => {
    const writer = { write: vi.fn().mockResolvedValue(undefined), close: vi.fn(), abort: vi.fn().mockResolvedValue(undefined) }
    const handle = { name: 'local.xlsx', createWritable: async () => writer } as unknown as FileSystemFileHandle
    const bytes = await saveWorkbook(emptyWallet(), 'zh-CN')
    await writeFile(handle, bytes)
    expect(writer.write).toHaveBeenCalledWith(bytes)
    expect(writer.close).toHaveBeenCalledOnce()
    writer.write.mockRejectedValueOnce(Error('Disk full'))
    await expect(writeFile(handle, bytes)).rejects.toThrow('Disk full')
    expect(writer.abort).toHaveBeenCalledOnce()
    expect(writer.close).toHaveBeenCalledOnce()
  })

  it('loads legacy liability rows and recalculates monthly totals and corrected rates', async () => {
    const book = new Excel.Workbook()
    book.addWorksheet('Ledgers').addRows([['ledger_key', 'name'], ['home', 'Home']])
    book.addWorksheet('Accounts').addRows([['ledger_key', 'account_key', 'name', 'balance_type', 'currency'],
      ['home', 'card', 'Card', 'LIABILITY', 'USD']])
    book.addWorksheet('Account Snapshots').addRows([['account_key', 'snapshot_date', 'balance'], ['card', day, 10]])
    const { api, reset, current } = await fixture()
    reset(await openWorkbook(file(await book.xlsx.writeBuffer())))
    expect(current.value!.snapshots[0].balance).toBe('-1000')
    await api.post('/exchange-rates', quote)
    await api.post('/exchange-rates', { ...quote, rate: '7.1', correct_id: 1, confirm_history_change: true })
    const item = { ledger_id: 1, currency: 'CNY', record_date: day, record_type: 'EXPENSE', amount: '5' }
    await api.post('/financial-records', { ...item, granularity: 'TRANSACTION' })
    await api.post('/financial-records', { ...item, amount: '30' })
    const report = await api.get<Report>('/dashboard', { params: { day } })
    expect(report.data).toMatchObject({ liabilities: '71.00', recorded_expense: '30.00' })
    expect(await openWorkbook(file(await saveWorkbook(current.value!, 'zh-CN')))).toEqual(current.value)
  })

  it.each(['en', 'zh-CN'] as const)('round-trips all five sheets with %s headers and duplicate account names', async language => {
    const { api, current } = await fixture()
    await api.post('/snapshots/batch', { items: [first, second] })
    await api.post('/exchange-rates', quote)
    await api.post('/financial-records', { ledger_id: 1, account_id: 1, record_date: day, record_type: 'INCOME',
      currency: 'CNY', amount: '9999999999999.99', granularity: 'TRANSACTION' })
    expect(current.value!.snapshots[0].balance).toBe('1025')
    expect(current.value!.records[0].amount).toBe('999999999999999')
    const output = await saveWorkbook(current.value!, language)
    expect(await openWorkbook(file(output))).toEqual(current.value)
    const rows = await readWorkbook(output)
    expect(rows).toContainEqual(expect.objectContaining({ sheet: 'Account Snapshots',
      data: expect.objectContaining({ balance: '10.25', notes: 'a\nb', currency: 'USD' }) }))
  })

  it('reads the server export, ignores stale reports and recalculates after edits', async () => {
    const source = await workbook({
      Ledgers: [{ ledger_key: 'household', name: 'Home' }],
      Accounts: [{ account_key: 'bank', ledger_key: 'household', name: 'Bank', currency: 'USD' }],
      'Account Snapshots': [{ account_key: 'bank', balance: '1.00', currency: 'USD', snapshot_date: day }],
      'Exchange Rates': [quote], 'Balance Sheet': [{ original: '99' }],
    }, 'zh-CN', true)
    const { api, reset, current, dirty, markSaved } = await fixture()
    reset(await openWorkbook(file(source)))
    expect(dirty.value).toBe(false)
    const report = async () => (await api.get<Report>('/dashboard', { params: { day } })).data
    expect((await report()).net_worth).toBe('7.20')
    await api.put('/snapshots/1', first)
    const writing = current.value!
    expect((await report()).net_worth).toBe('73.80')
    await api.put('/accounts/1', { name: 'Changed', currency: 'CNY' })
    markSaved(writing)
    expect(dirty.value).toBe(true)
    const reopened = await openWorkbook(file(await saveWorkbook(current.value!, 'en')))
    expect(reopened.accounts[0]).toMatchObject({ account_key: 'bank', name: 'Changed', currency: 'CNY' })
    expect(reopened.ledgers[0].ledger_key).toBe('household')
    expect(reopened.snapshots[0]).toMatchObject({ balance: '1025', currency: 'USD' })
  })

  it('distinguishes missing, carried, recorded zero and unpriced balances in history', async () => {
    const { api } = await fixture()
    await api.post('/snapshots/batch', { items: [first, second, { ...first, account_id: 3, balance: '0' }] })
    const params = { start: day, day: second.snapshot_date, granularity: 'day', include_allocation_history: true }
    const report = async () => (await api.get<Report>('/analytics', { params })).data
    expect(await report()).toMatchObject({ net_worth: null, complete: false, known_net_worth: '-5.00' })
    await api.post('/exchange-rates', quote)
    const result = await report()
    expect(result).toMatchObject({ net_worth: '68.80', liabilities: '5.00', complete: true })
    expect(result.history.map((p) => p.net_worth)).toEqual(['73.80', '68.80'])
    expect(result.history[0].allocations!.account[0].share).toBe('1.000000000000')
    const rows = (await api.get<Report>('/dashboard', { params: { day } })).data.accounts
    expect(rows[1].status).toBe('MISSING')
    expect(rows[2]).toMatchObject({ status: 'UPDATED', original: '0.00' })
    expect(result.accounts[0].status).toBe('CARRIED_FORWARD')
    expect((await api.get('/snapshots', { params: { paginate_by_date: true, limit: 1, offset: 1 } })).data).toHaveLength(2)
  })

  it('isolates preview, failed batches, closed sessions, and unsupported requests', async () => {
    const { api, current, markSaved, dirty, reset } = await fixture()
    markSaved(current.value!)
    const response = await api.post<{changes:unknown[]}>('/snapshots/preview', { items: [first] })
    expect(response.data.changes).toEqual([{ id: 1, change: '10.25' }])
    await expect(api.post('/snapshots/batch', { items: [first, { ...second, currency: 'JPY', balance: '1.1' }] })).rejects.toThrow(/JPY/)
    await expect(api.post('/snapshots/batch', { items: [first, first] })).rejects.toThrow()
    expect(current.value!.snapshots).toEqual([])
    expect(dirty.value).toBe(false)
    await expect(api.get('/auth/status')).rejects.toThrow()
    await expect(api.post('/imports', {})).rejects.toThrow()
    reset()
    await expect(api.get('/ledgers')).rejects.toThrow('No workbook open')
    expect(await openWorkbook(file(await saveWorkbook(emptyWallet(), 'en')))).toEqual(emptyWallet())
  })

  it('rejects cross-ledger records and keeps history consistent on deletion', async () => {
    const { api, current } = await fixture()
    await api.post('/ledgers', { name: 'Other' })
    const item = { ledger_id: 1, account_id: 1, currency: 'CNY', record_date: day, record_type: 'EXPENSE',
      amount: '5', granularity: 'TRANSACTION' }
    await expect(api.post('/financial-records', { ...item, ledger_id: 2 })).rejects.toThrow()
    await api.post('/financial-records', item)
    await api.post('/snapshots', first)
    await api.delete('/accounts/1')
    expect(current.value!.records[0].account_id).toBeNull()
    expect(current.value!.snapshots).toHaveLength(0)
    await api.delete('/ledgers/1')
    expect(current.value!.records).toHaveLength(0)
    expect(current.value!.accounts).toHaveLength(0)
  })

  it('reads standalone snapshot matrices and rejects invalid files, formulas and broken references', async () => {
    const book = new Excel.Workbook()
    const sheet = book.addWorksheet('Account Snapshots')
    sheet.addRows([['时间', 'Cash', 'Debt'], ['2024/1/2', 0, '-1.25 USD']])
    const open = async () => openWorkbook(file(await book.xlsx.writeBuffer()))
    expect((await open()).snapshots.map(row => row.balance)).toEqual(['0', '-125'])
    sheet.getCell('B2').value = { formula: '1+2', result: 3 }
    await expect(open()).rejects.toThrow(/公式/)
    await expect(openWorkbook(file(new Uint8Array([1, 2])))).rejects.toThrow()
    const invalid = await workbook({ Accounts: [{ name: 'Broken', account_key: 'A', ledger_key: 'L' }] }, 'en')
    await expect(openWorkbook(file(invalid))).rejects.toThrow(/ledger_key/)
  })
})
