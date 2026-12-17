import { readFileSync,writeFileSync } from 'node:fs'
import { collection } from '../../../shared/domain/templates.js'
import { periods } from '../../../shared/domain/report-engine.js'
import { formatHistoryDate } from '../format'
import {it, expect} from 'vitest'
import { workspaces } from '../../../scripts/workspaces.mjs'
import { openWorkbook, saveWorkbook } from './workbook'
import { emptyWallet, ledger, account, snapshot } from './model'
import { createSession } from './session'
import { resolveTimeRange, defaultAnalyticsRange } from '../analytics-query'
import { readAnalyticsTemplates } from '../analytics-templates'
import { encodeTemplate } from '../services/templates'

it('clips partial quarters independently of the saved window',()=>{
  expect(periods('2024-12-29','2025-04-05','quarter')).toEqual([
    ['2024-12-29','2024-12-31'],['2025-01-01','2025-03-31'],['2025-04-01','2025-04-05'],
  ])
  expect(formatHistoryDate('2025-04-05','en','quarter')).toBe('2025 Q2')
  expect(formatHistoryDate('2025-12-31','zh-CN','quarter')).toBe('2025年第4季度')
})

it('uses local calendar components and clamps month and leap boundaries without mutating the rule',()=>{
  const range = {...defaultAnalyticsRange(),period:'recent' as const,recent:{unit:'months' as const,count:12}}
  for (const [day,start] of [['2026-12-14','2025-12-14'],['2027-01-14','2026-01-14'],['2024-02-29','2023-02-28']])
    expect(resolveTimeRange(range,day)).toEqual({day,start})
  range.recent.count=1
  expect(resolveTimeRange(range,'2024-03-31').start).toBe('2024-02-29')
  expect(resolveTimeRange({...range,recent:{unit:'weeks',count:1}},'2025-01-01').start).toBe('2024-12-26')
  const fixed = {...range,period:'custom' as const,start:'2024-03-01',day:'2024-03-31'}
  expect(resolveTimeRange(fixed,'2027-02-01')).toEqual(resolveTimeRange(fixed,'2028-03-30'))
  expect(()=>resolveTimeRange({...fixed,day:'2024-01-01'})).toThrow()
  range.recent.count=0
  expect(()=>resolveTimeRange(range)).toThrow()
})

it('persists complete workspaces, remaps keys and preserves long text, order and exact balances',async()=>{
  const session=createSession()
  const data=emptyWallet()
  ledger(data,{name:'家庭',base_currency:'KWD'},undefined,'0001')
  account(data,{name:'=现金'},1,undefined,'0007')
  snapshot(data,{account_id:1,snapshot_date:'2025-04-05',currency:'KWD',balance:'9007199254740.993'})
  const items=workspaces()
  const stored=readAnalyticsTemplates(JSON.stringify(items)).map(encodeTemplate)
  expect(JSON.parse(JSON.stringify(stored))).toEqual(items)
  session.reset(data)
  await session.execute('put','/analysis-templates',{revision:0,items:stored})
  await expect(session.execute('put','/analysis-templates',{revision:0,items:[]})).rejects.toThrow()
  const backup=await saveWorkbook(session.current.value!,'zh-CN')
  const file=new File([backup],'backup.xlsx')
  const restored=await openWorkbook(file)
  expect(restored.templates).toEqual(items)
  expect(restored.snapshots[0].balance).toBe('9007199254740993')
  const existing=emptyWallet()
  ledger(existing,{name:'其他'})
  account(existing,{name:'其他'},1)
  const merged=await openWorkbook(file,existing)
  expect(merged.templates?.[0].query).toMatchObject({ledgerIds:[2],accountId:2})
  expect(merged.templates?.[0].workspace.charts[1].seriesStyles).toMatchObject({
    'ledger:2': {symbolMode:'none'}, 'account:2': {lineWidth:5},
  })
  const daily = await session.execute('get','/analytics',undefined,
    {params:{start:'2025-04-05',day:'2025-05-04',granularity:'day'}})
  expect((daily.data as {history:unknown[]}).history).toHaveLength(30)
  expect(merged.templates?.[0].query).not.toHaveProperty('day')
  const next=createSession()
  next.reset(restored)
  expect((await next.execute('get','/analysis-templates')).data).toMatchObject({items})
  expect((await next.execute('get','/analytics',undefined,{params:{day:'2025-04-05',start:'2025-01-01',granularity:'week'}})).data)
    .toMatchObject({net_worth:'9007199254740.993'})
})

// The contract runner provides files from disposable Python and Node servers.
if (process.env.WALLET_CONTRACT_INPUT && process.env.WALLET_CONTRACT_OUTPUT) {
  it('exchanges server XLSX through the shared Standalone and native-local codec',async()=>{
    const bytes=new Uint8Array(readFileSync(process.env.WALLET_CONTRACT_INPUT!))
    const data=await openWorkbook(new File([bytes],'server.xlsx'))
    expect(data.templates).toEqual(workspaces())
    expect(data.snapshots[0].balance).toBe('32109')
    expect(data.records[0].amount).toBe('9007199254740993')
    expect(data.rates[0].rate).toBe('7.1234567890123456')
    const output=await saveWorkbook(data,'en')
    writeFileSync(process.env.WALLET_CONTRACT_OUTPUT!,output,{flag:'wx'})
  })
}

it('exports style-only account and ledger references and leaves legacy charts untouched', async () => {
  const data = emptyWallet()
  ledger(data, { name: 'A' }, undefined, 'L,1')
  account(data, { name: 'Cash' }, 1, undefined, '0002')
  const items = workspaces().map(item => ({ ...item, query: { ...item.query, ledgerIds: [], accountId: undefined } }))
  data.templates = collection.parse(items)
  const file = new File([await saveWorkbook(data, 'en', 'templates')], 'styles.xlsx')
  const restored = await openWorkbook(file, undefined, 'templates')
  expect(restored.templates?.[0].workspace.charts).toEqual(items[0].workspace.charts)
  expect(restored.accounts).toHaveLength(1)
})
