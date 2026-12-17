import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { config } from '../src/config.js'
import { today, monthStart, shift } from '../src/common.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { database } from '../src/db.js'

const password = 'testing123'
const date = '2025-01-10'
const snapshot = (account_id, balance = '0', currency = 'CNY', snapshot_date = date) => ({
  account_id,
  snapshot_date,
  balance,
  currency,
})

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ww-'))
  const cfg = config({
    WEALTH_WALLET_ENV_FILE: join(dir, '.env'),
    DATABASE_URL: 'sqlite:///:memory:',
    SQLITE_ENCRYPTION: 'false',
    ADMIN_PASSWORD: password,
  })
  let cleanup = async () => {}
  if (process.env.WEALTH_WALLET_TEST_DATABASE_URL) {
    cfg.mysqlCA = process.env.MYSQL_SSL_CA
    cfg.mysqlPublicKey = process.env.MYSQL_SERVER_PUBLIC_KEY
    const url = new URL(process.env.WEALTH_WALLET_TEST_DATABASE_URL)
    const mysql = ['mysql:', 'mysql+pymysql:'].includes(url.protocol)
    assert.ok(mysql || ['postgresql:', 'postgresql+psycopg:'].includes(url.protocol))
    const name = 'wallet_test_' + randomUUID().replaceAll('-', '')
    const server = await database(cfg, url.href)
    try {
      await server.raw(mysql ? 'CREATE DATABASE ??' : 'CREATE SCHEMA ??', [name])
    } catch (error) {
      await server.destroy()
      throw error
    }
    if (mysql) url.pathname = '/' + name
    else url.searchParams.set('options', '-csearch_path=' + name)
    cfg.url = url.href
    cleanup = async () => {
      try {
        await server.raw(mysql ? 'DROP DATABASE ??' : 'DROP SCHEMA ?? CASCADE', [name])
      } finally {
        await server.destroy()
      }
    }
  }
  let app
  t.after(async () => {
    await app?.close()
    await cleanup()
    rmSync(dir, { recursive: true, force: true })
  })
  app = await createApp(cfg)
  function client() {
    let cookie = ''
    async function request(method, url, payload, status = 200, headers = {}) {
      const res = await app.inject({
        url: '/api' + url,
        method,
        payload,
        headers: { 'x-wealth-request': '1', cookie, ...headers },
      })
      assert.equal(res.statusCode, status, method + ' ' + url + ' ' + res.payload.slice(0, 300))
      if (res.cookies.length) cookie = 'wealth_session=' + res.cookies[0].value
      return res
    }
    async function call(...args) {
      const res = await request(...args)
      return res.payload ? res.json() : undefined
    }
    const login = (username = 'admin', pw = password, status = 200) =>
      call('POST', '/auth/login', { username, password: pw }, status)
    const upload = async (file, name, fields = {}) => {
      const data = new FormData()
      data.set('file', new Blob([file]), name)
      for (const [k, v] of Object.entries(fields)) data.set(k, String(v))
      const r = new Response(data)
      return call('POST', '/imports', Buffer.from(await r.arrayBuffer()), 200, {
        'content-type': r.headers.get('content-type'),
      })
    }
    return {
      call,
      request,
      login,
      upload,
      get: (path, status) => call('GET', path, undefined, status),
      post: (path, fields, status = 201) => call('POST', path, fields, status),
      ledger: async (name = 'Family') => (await call('POST', '/ledgers', { name }, 201)).id,
      account: async (ledger_id, name = 'Cash', extra = {}) =>
        (await call('POST', '/accounts', { name, ledger_id, ...extra }, 201)).id,
    }
  }
  const admin = client()
  await admin.login()
  return { app, admin, visitor: client() }
}

test('API boundary, sessions, CSRF header and password rotation', async (t) => {
  const { app, admin, visitor } = await setup(t)
  assert.equal((await app.inject('/api/health')).json().status, 'ok')
  assert.ok((await app.inject('/openapi.json')).json().paths['/api/snapshots'])
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/logout' })).statusCode, 403)
  assert.equal((await visitor.get('/currencies/names')).USD['zh-CN'], '美元')
  await visitor.get('/ledgers', 401)
  await visitor.login()
  const me = await admin.get('/users/me')
  assert.equal(me.display_name, 'Administrator')
  assert.equal(me.password_hash, undefined)
  await admin.call(
    'PUT',
    '/users/me/password',
    { current_password: password, new_password: 'new-password' },
    204,
  )
  await visitor.get('/users/me', 401)
  await admin.get('/users/me')
  await admin.call('POST', '/auth/logout', undefined, 204)
  await admin.get('/users/me', 401)
  await visitor.login('admin', password, 401)
  await visitor.login('admin', 'new-password')
})
test('failed login counters survive rejected credentials', async (t) => {
  const { visitor } = await setup(t)
  for (let i = 0; i < 8; i++) await visitor.login('unknown', 'wrong', 401)
  const res = await visitor.request('POST', '/auth/login', { username: 'unknown', password: 'wrong' }, 429)
  assert.ok(Number(res.headers['retry-after']) > 0)
})
test('roles, atomic grant replacement, account visibility and revocation', async (t) => {
  const { admin, visitor } = await setup(t)
  const a = await admin.ledger(),
    b = await admin.ledger('Private')
  const cash = await admin.account(a),
    hidden = await admin.account(b)
  const member = { username: 'reader', display_name: 'Reader', password }
  await admin.post('/users', { ...member, ledger_access: [{ ledger_id: 999, role: 'EDITOR' }] }, 404)
  const user = await admin.post('/users', { ...member, ledger_access: [{ ledger_id: a, role: 'VIEWER' }] })
  await visitor.login(member.username)
  await visitor.get('/users', 403)
  await visitor.get('/accounts/' + hidden, 404)
  await visitor.get('/exports/json?ledger_id=' + b, 404)
  await visitor.get('/analytics?ledger_id=' + a + '&ledger_id=' + b, 404)
  await visitor.post('/snapshots', snapshot(cash), 403)
  await admin.call(
    'PUT',
    '/users/' + user.id + '/ledger-access',
    { ledger_access: [{ ledger_id: a, role: 'EDITOR' }] },
    204,
  )
  const row = await visitor.post('/snapshots', snapshot(cash))
  await visitor.call('PUT', '/snapshots/' + row.id, snapshot(hidden), 404)
  await visitor.call('DELETE', '/ledgers/' + a, undefined, 403)
  await admin.call('DELETE', '/ledgers/' + a + '/members/admin', undefined, 409)
  await admin.call('PATCH', '/users/' + user.id + '/active?active=false')
  await visitor.get('/users/me', 401)
})
test('admin can manage snapshots outside memberships without gaining report access', async (t) => {
  const { admin, visitor } = await setup(t)
  await admin.post('/users', { username: 'other', display_name: 'Other', password })
  await visitor.login('other')
  const ledger = await visitor.ledger(),
    account = await visitor.account(ledger)
  await admin.get('/accounts/' + account, 404)
  await admin.get('/analytics?ledger_id=' + ledger, 404)
  const row = await admin.post('/snapshots', snapshot(account, '-20'))
  assert.equal((await visitor.get('/snapshots/' + row.id)).balance, '-20.00')
  await admin.call('DELETE', '/snapshots/' + row.id, undefined, 204)
  assert.deepEqual(await visitor.get('/snapshots'), [])
})
test('snapshot batches roll back, preview does not persist, history groups complete dates', async (t) => {
  const { admin: a } = await setup(t)
  const id = await a.ledger(),
    cash = await a.account(id),
    card = await a.account(id, 'Debt')
  const items = [snapshot(cash, '100.05'), snapshot(card, '-20')]
  await a.post('/snapshots/batch', { items: [items[0], snapshot(9999)] }, 404)
  await a.post('/snapshots/batch', { items: [items[0], items[0]] }, 422)
  const preview = await a.post('/snapshots/preview', { items }, 200)
  assert.equal(preview.ledgers[0].net_worth, '80.05')
  assert.deepEqual(await a.get('/snapshots'), [])
  await a.post('/snapshots/batch', { items }, 200)
  await a.post('/snapshots/batch', { items: [snapshot(cash, '101')] }, 409)
  await a.post('/snapshots', snapshot(card, '0', 'JPY', '2025-01-11'))
  assert.equal((await a.get('/snapshots?paginate_by_date=true&offset=1&limit=1')).length, 2)
  await a.post('/accounts/' + cash + '/archive', {}, 409)
  await a.post('/accounts/' + cash + '/archive', { confirm_nonzero: true }, 200)
  assert.equal((await a.get('/dashboard')).net_worth, '0.00')
  assert.equal((await a.get('/dashboard?day=' + date)).net_worth, '80.05')
  const history = await a.get('/analytics?start=' + shift(today(), -2) + '&granularity=day&include_allocation_history=true')
  assert.ok(history.allocation_accounts.some(row => row.id === cash))
  assert.ok(!history.accounts.some(row => row.id === cash))
})
test('multi-hop conversion, signed debt, incomplete totals and historical allocation', async (t) => {
  const { admin: a } = await setup(t)
  const id = await a.ledger(),
    cash = await a.account(id, 'Cash', { is_investable: true }),
    debt = await a.account(id, 'Debt')
  await a.post('/snapshots', snapshot(debt, '-1.5', 'JPY'), 422)
  await a.post('/snapshots', snapshot(debt, '-100', 'JPY'))
  await a.post('/snapshots', snapshot(cash, '10.05', 'USD'))
  const rate = (base_currency, quote_currency, rate, extra = {}) =>
    a.post('/exchange-rates', {
      base_currency,
      quote_currency,
      rate,
      rate_date: date,
      source: 'test',
      ...extra,
    })
  await rate('CNY', 'JPY', '20')
  const partial = await a.get('/dashboard?day=' + date)
  assert.equal(partial.net_worth, null)
  assert.equal(partial.known_net_worth, '-5.00')
  const first = await rate('USD', 'EUR', '0.8')
  await rate('EUR', 'CNY', '9')
  const report = await a.get(
    '/analytics?start=2025-01-09&day=2025-01-11&granularity=day&include_allocation_history=true',
  )
  assert.equal(report.net_worth, '67.36')
  assert.equal(report.history[0].net_worth, '0.00')
  assert.equal(report.history[1].allocations.account[0].share, '1.000000000000')
  assert.equal(report.accounts[0].status, 'CARRIED_FORWARD')
  assert.equal(report.accounts[1].rate_path[0].inverse, true)
  assert.equal((await a.get('/dashboard?day=2025-01-09')).accounts[0].status, 'MISSING')
  assert.equal((await a.get('/analytics/balance-sheet?day=' + date)).accounts[0].status, 'UPDATED')
  await rate('USD', 'EUR', '0.9', { correct_id: first.id, confirm_history_change: true })
  assert.equal((await a.get('/dashboard')).net_worth, '76.40')
})
test('JSON numbers retain all minor units beyond the safe integer range', async (t) => {
  const { admin: a } = await setup(t)
  const account = await a.account(await a.ledger())
  const raw = JSON.stringify(snapshot(account, 'literal', 'KWD')).replace('"literal"', '9007199254740.993')
  const saved = await a.call('POST', '/snapshots', raw, 201, { 'content-type': 'application/json' })
  assert.equal(saved.balance, '9007199254740.993')
  assert.equal((await a.get('/dashboard?currency=KWD')).net_worth, saved.balance)
  const tail = snapshot(account, 3704.099999999999, 'CNY', '2025-01-11')
  assert.equal((await a.call('POST', '/snapshots', tail, 201)).balance, '3704.10')
  await a.call('POST', '/snapshots', { ...tail, balance: '3704.099999999999' }, 422)
})
test('reference quote validates provider output without saving it', async (t) => {
  const { admin: a } = await setup(t)
  const path = '/exchange-rates/quote?base_currency=usd&quote_currency=cny&day=2025-01-04'
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('{"base":"USD","quote":"CNY","date":"2025-01-03","rate":7.1234567890123456}'),
  )
  assert.equal((await a.get(path)).rate, '7.1234567890123456')
  assert.equal(
    fetch.mock.calls[0].arguments[0],
    'https://api.frankfurter.dev/v2/rate/USD/CNY?date=2025-01-04',
  )
  fetch.mock.mockImplementation(async () => new Response('', { status: 404 }))
  await a.get(path, 404)
  fetch.mock.mockImplementation(async () => new Response('{"base":"EUR"}'))
  await a.get(path, 502)
  assert.deepEqual(await a.get('/exchange-rates'), [])
})
test('monthly totals cover only matching transactions and voided records disappear', async (t) => {
  const { admin: a } = await setup(t)
  const ledger_id = await a.ledger()
  const end = shift(monthStart(today()), -1)
  const add = (amount, category, granularity = 'TRANSACTION', record_type = 'INCOME') =>
    a.post('/financial-records', {
      ledger_id,
      category,
      amount,
      granularity,
      record_type,
      currency: 'CNY',
      record_date: end,
    })
  await add('50', 'Salary')
  const monthly = await add('100', 'Salary', 'MONTHLY')
  assert.equal((await add('100', 'Salary', 'MONTHLY')).id, monthly.id)
  await add('10', 'Gift')
  const expense = await add('20', '', 'TRANSACTION', 'EXPENSE')
  const report = await a.get('/dashboard?day=' + end)
  assert.equal(report.recorded_income, '110.00')
  assert.equal(report.savings_rate, '0.8182')
  await a.call('DELETE', '/financial-records/' + expense.id, undefined, 204)
  assert.equal((await a.get('/dashboard?day=' + end)).recorded_expense, null)
})
test('CSV preview, error rollback and literal duplicate account headers in XLSX', async (t) => {
  const { admin: a } = await setup(t)
  const ledger_id = await a.ledger()
  const data = '时间,存款,现金\n2025/1/9,0,-12.35\n2025/1/10,,15\n'
  assert.equal((await a.upload(data, 'in.csv', { ledger_id })).saved, false)
  const result = await a.upload(data.replace('15', '15.001'), 'in.csv', { ledger_id, preview: false })
  assert.equal(result.errors[0].column, '现金')
  assert.deepEqual(await a.get('/accounts'), [])
  assert.ok((await a.upload(data, 'in.csv', { ledger_id, preview: false })).saved)
  for (const balance of ['-2', '0'])
    await a.post('/snapshots', snapshot(await a.account(ledger_id, '=Cash'), balance))
  const book = await a.request('GET', '/exports/xlsx')
  const imported = await a.upload(book.rawPayload, 'in.xlsx')
  assert.deepEqual(imported.errors, [])
  assert.equal(imported.counts['Account Snapshots'].existing, 5)
  assert.equal(imported.counts.Accounts.existing, 4)
})

test('private analysis revisions, relogin, access checks and atomic import',async t=>{
  const {admin,visitor}=await setup(t)
  const {workspaces}=await import('../../../scripts/workspaces.mjs')
  const path='/analysis-templates'
  await admin.account(await admin.ledger())
  const items=workspaces()
  await admin.call('PUT',path,{revision:0,items})
  await admin.post('/users',{username:'reader',password,display_name:'Reader'})
  await visitor.login('reader')
  assert.deepEqual((await visitor.get(path)).items,[])
  await visitor.call('PUT',path,{revision:0,items},404)
  await admin.call('POST','/auth/logout',undefined,204)
  await admin.login()
  assert.deepEqual((await admin.get(path)).items,items)
  const file=(await admin.request('GET','/exports/xlsx')).rawPayload
  await admin.call('PUT',path,{revision:1,items:[]})
  assert.equal((await admin.upload(file,'backup.xlsx',{preview:false})).saved,true)
  assert.deepEqual((await admin.get(path)).items,items)
})
