import { normalize, D as Decimal } from '@wallet/domain/numeric.js'
import { z } from 'zod'
import { insert, update, now } from './db.js'
import { accountAccess, ledgerAccess, writers, requireAdmin } from './access.ts'
import { check, today, minor, money, monthStart, monthEnd, currencies, ApiError } from './common.js'
import * as s from './schemas.js'

export const superseded = (db) => db('exchange_rates').whereNotNull('supersedes_id').select('supersedes_id')
export const currentRates = (db) => db('exchange_rates').whereNotIn('id', superseded(db))
export async function saveRate(db, user, item, importing = false) {
  const { base_currency, quote_currency, source, rate_date, correct_id } = item
  if (correct_id) requireAdmin(user)
  const pair = [base_currency, quote_currency]
  check(base_currency !== quote_currency, 422, 'Choose two different currencies')
  const existing = await currentRates(db)
    .where({ rate_date })
    .whereIn('base_currency', pair)
    .whereIn('quote_currency', pair)
    .first()
  const rate = new Decimal(item.rate).toFixed()
  if (
    existing &&
    !correct_id &&
    existing.base_currency === base_currency &&
    existing.source === source &&
    existing.rate === rate
  )
    return { row: existing, existing: true }
  check(!importing || user.is_admin, 403, 'Only administrators may edit shared exchange rates')
  if (existing) {
    check(correct_id, 409, 'A quote already exists for this currency pair and date')
    check(
      existing.id === correct_id && item.confirm_history_change,
      409,
      'Confirm a correction to the current quote. Historical reports may change.',
    )
  } else check(!correct_id, 409, 'The quote to correct is unavailable')
  return {
    row: await insert(db, 'exchange_rates', {
      base_currency,
      quote_currency,
      source,
      rate_date,
      rate,
      supersedes_id: correct_id ?? null,
    }),
  }
}
async function reference({ base_currency: base, quote_currency: quote, day }) {
  check(base !== quote, 422, 'Choose two different currencies')
  check(day <= today(), 422, 'Choose a reference rate date up to today')
  let response
  const invalid = 'The reference rate provider returned an invalid quote'
  try {
    response = await fetch(`https://api.frankfurter.dev/v2/rate/${base}/${quote}?date=${day}`, {
      signal: AbortSignal.timeout(5000),
      headers: { Accept: 'application/json' },
    })
    check(
      ![404, 422].includes(response.status),
      404,
      'No reference rate available for this currency pair and date',
    )
    if (!response.ok) throw Error()
    let text = ''
    for await (const chunk of response.body) {
      text += Buffer.from(chunk).toString()
      check(Buffer.byteLength(text) <= 8192, 502, invalid)
    }
    const data = JSON.parse(text, (key, value, ctx) =>
      key === 'rate' && typeof value === 'number' ? normalize(ctx.source, key, true) : value,
    )
    const result = s.quote.safeParse({
      base_currency: data?.base,
      quote_currency: data?.quote,
      rate: data?.rate,
      rate_date: data?.date,
      source: 'Frankfurter',
    })
    check(
      result.success &&
        result.data.base_currency === base &&
        result.data.quote_currency === quote &&
        result.data.rate_date <= day,
      502,
      invalid,
    )
    return { ...result.data, rate: String(result.data.rate) }
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(
      502,
      error instanceof SyntaxError ? invalid : 'Could not reach the reference rate provider',
    )
  }
}

export async function saveRecord(db, user, item, id = null, importing = false) {
  const { ledger_id, account_id, record_date, record_type, category, currency, granularity } = item
  const ledger = await ledgerAccess(db, user, ledger_id, writers)
  check(
    !ledger.archived_at || record_date < ledger.archived_at,
    409,
    'Record date falls on or after the archive date',
  )
  if (account_id)
    check(
      (await accountAccess(db, user, account_id, writers)).ledger_id === ledger_id,
      422,
      'Record account must belong to the ledger',
    )
  check(
    record_type === 'ADJUSTMENT' || new Decimal(item.amount).gte(0),
    422,
    'Enter a nonnegative amount for this record type',
  )
  const fields = { ...item, amount: minor(item.amount, currency), period_start: null, period_end: null }
  if (granularity === 'MONTHLY') {
    const end = monthEnd(record_date)
    check(!account_id, 422, 'Monthly summaries are entered for the entire ledger')
    check(
      !ledger.archived_at || end < ledger.archived_at,
      409,
      'Monthly period overlaps the ledger archive date',
    )
    Object.assign(fields, { period_start: monthStart(record_date), period_end: end, record_date: end })
    const q = db('financial_records')
      .where({ ledger_id, granularity, record_type, currency, period_start: fields.period_start })
      .whereNull('voided_at')
    if (category) q.whereIn('category', [category, ''])
    if (id) q.whereNot({ id })
    const prior = await q.first()
    if (prior) {
      check(
        !id && Object.entries(fields).every(([k, v]) => v === prior[k]),
        409,
        'Edit the existing monthly summary or use a distinct category',
      )
      return { row: prior, existing: true }
    }
  }
  if (importing) {
    const prior = await db('financial_records').where(fields).whereNull('voided_at').first()
    if (prior) return { row: prior, existing: true }
  }
  return {
    row: id
      ? await update(db, 'financial_records', id, fields)
      : await insert(db, 'financial_records', { ...fields, created_by: user.id }),
  }
}

export function entryRoutes(route) {
  const en = new Intl.DisplayNames('en', { type: 'currency' }),
    zh = new Intl.DisplayNames('zh-CN', { type: 'currency' })
  const names = Object.fromEntries(
    currencies.map((code) => {
      const english = code === 'XAD' ? 'Arab Accounting Dinar' : en.of(code)
      const chinese = code === 'XAD' ? '阿拉伯记账第纳尔' : zh.of(code)
      return [code, { en: english, 'zh-CN': chinese === code ? english : chinese }]
    }),
  )
  route('GET', '/currencies', {}, () => currencies)
  route('GET', '/currencies/names', { public: true }, () => names)
  route(
    'GET',
    '/exchange-rates',
    { query: z.object({ ...s.pagination, day: s.date.optional(), currency: s.currency.optional() }) },
    async ({ db, query: { day, currency, offset, limit } }) => {
      const q = db('exchange_rates')
      if (day) q.where({ rate_date: day })
      if (currency) q.where((b) => b.where({ base_currency: currency }).orWhere({ quote_currency: currency }))
      const old = new Set((await superseded(db)).map((r) => r.supersedes_id))
      return (await q.orderBy('rate_date', 'desc').orderBy('id', 'desc').offset(offset).limit(limit)).map(
        (r) => ({ ...r, is_current: !old.has(r.id) }),
      )
    },
  )
  route(
    'POST',
    '/exchange-rates',
    { status: 201, body: s.rate },
    async ({ db, user, body }) => (await saveRate(db, user, body)).row,
  )
  route(
    'GET',
    '/exchange-rates/quote',
    { query: z.object({ base_currency: s.currency, quote_currency: s.currency, day: s.date }) },
    ({ query }) =>
      () =>
        reference(query),
  )
  const records = (db, user) =>
    db('financial_records as f')
      .join('user_ledgers as m', 'm.ledger_id', 'f.ledger_id')
      .where('m.user_id', user.id)
      .whereNull('f.voided_at')
      .select('f.*')
  route(
    'GET',
    '/financial-records',
    { query: z.object(s.range) },
    async ({ db, user, query: { ledger_id, start, end, offset, limit } }) => {
      const q = records(db, user)
      if (ledger_id) {
        await ledgerAccess(db, user, ledger_id)
        q.where('f.ledger_id', ledger_id)
      }
      if (start) q.where('record_date', '>=', start)
      if (end) q.where('record_date', '<=', end)
      return (await q.orderBy('record_date', 'desc').orderBy('f.id', 'desc').limit(limit).offset(offset)).map(
        money,
      )
    },
  )
  route('POST', '/financial-records', { status: 201, body: s.record }, async ({ db, user, body }) =>
    money((await saveRecord(db, user, body)).row),
  )
  for (const method of ['PUT', 'DELETE'])
    route(
      method,
      '/financial-records/:id',
      method === 'PUT' ? { body: s.record } : { status: 204 },
      async ({ db, user, id, body }) => {
        const row = await records(db, user).where('f.id', id).first()
        check(row, 404, 'Financial record not found')
        await ledgerAccess(db, user, row.ledger_id, writers)
        if (method === 'DELETE') {
          await update(db, 'financial_records', id, { voided_at: now() })
          return
        }
        check(row.ledger_id === body.ledger_id, 422, 'A record cannot change ledgers')
        return money((await saveRecord(db, user, body, id)).row)
      },
    )
}
