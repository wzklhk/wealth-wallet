import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as n from '@wallet/domain/numeric.js'
import * as money from '../src/common.js'
import { checkNumbers } from '../../../shared/tests/numeric-checks.js'

test('shared financial precision cases', () => checkNumbers(n, money))
test('keep native float conversions out of financial calculations', () => {
  for (const path of ['shared/domain/report-engine.js', 'shared/domain/common.js', 'backend/node/src/entries.js',
    'backend/node/src/snapshots.js', 'frontend/src/excel/model.ts', 'frontend/src/format.ts']) {
    const source = readFileSync(new URL('../../../' + path, import.meta.url),'utf8')
    assert.doesNotMatch(source, /parseFloat\(|\.toNumber\(|Math\.round\(|Number\([^)]*\b(?:balance|amount|share|rate|converted|original|net_worth)\b/, path)
  }
})

test('XLSX template descriptions survive UTF-16 chunk boundaries', async () => {
  const { workbook, readWorkbook } = await import('../src/workbook-format.js')
  const { workspaces } = await import('../../../scripts/workspaces.mjs')
  const items = workspaces()
  for (const name of ['a', 'aa', 'aaa', 'aaaa']) {
    const bytes = await workbook({ Ledgers: [{ledger_key: 'L', name}], FinancialAnalysisTemplates: items }, 'en')
    assert.deepEqual((await readWorkbook(bytes)).slice(1).map(row => row.data), items)
  }
})
