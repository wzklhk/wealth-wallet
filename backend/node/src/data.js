import { createReadStream } from 'node:fs'
import { basename } from 'node:path'
import { collection, templateSheet, mapTemplate } from '@wallet/domain/templates.js'
import { z } from 'zod'
import { ledgerAccess, memberLedgers } from './access.ts'
import { check, money, pick, today, ApiError, monthStart } from './common.js'
import { sqlite } from './db.js'
import { currentRates } from './entries.js'
import { reportData, valuation, periods, finance } from './reports.js'
import { selectModule } from './workbook-format.js'
import { sheets, reports, snapshots, records, rates, workbook } from './workbooks.js'
import { importData } from './imports.js'
import { backup } from './maintenance.js'
import * as s from './schemas.js'

async function exportData(db, user, ledgers, template) {
  const ids = ledgers.map((l) => l.id)
  const accounts = await db('accounts').whereIn('ledger_id', ids).orderBy('id')
  const data = {
    Ledgers: ledgers.map((l) => ({ ledger_key: 'L' + l.id, ...pick(l, Object.keys(s.ledger.shape)) })),
    Accounts: accounts.map((a) => ({
      account_key: 'A' + a.id,
      ledger_key: 'L' + a.ledger_id,
      ...pick(a, Object.keys(s.account.shape)),
    })),
  }
  if (template) return data
  const balances = await db('account_snapshots')
    .whereIn('account_id', db('accounts').whereIn('ledger_id', ids).select('id'))
    .orderBy(['snapshot_date', 'id'])
  const end = today(),
    code = user.base_currency
  const context = await reportData(db, ledgers, end)
  data[snapshots] = balances.map((r) => ({ account_key: 'A' + r.account_id, ...money(r) }))
  data[rates] = (await currentRates(db)).map((r) => pick(r, sheets[rates]))
  data[records] = context.records
    .toSorted((a, b) => a.record_date.localeCompare(b.record_date))
    .map((r) => ({
      account_key: r.account_id ? 'A' + r.account_id : null,
      ledger_key: 'L' + r.ledger_id,
      ...money(r),
    }))
  data['Balance Sheet'] = valuation(context, end, code).accounts
  data['Monthly Summary'] = []
  data['Net Worth History'] = []
  const earliest = [balances[0]?.snapshot_date, data[records][0]?.record_date, end].filter(Boolean).sort()[0]
  for (const [start, date] of periods(monthStart(earliest), end)) {
    data['Monthly Summary'].push({ ...finance(context, start, date, code), date, currency: code })
    data['Net Worth History'].push(pick(valuation(context, date, code), reports['Net Worth History']))
  }
  return data
}
function attachment(reply, name, type) {
  reply.header('Content-Disposition', `attachment; filename="${name}"`).type(type)
}
export function dataRoutes(route) {
  route('GET', '/analysis-templates', {}, ({user}) => JSON.parse(user.analysis_json || '{"revision":0,"items":[]}'))
  route('PUT', '/analysis-templates', {body: z.strictObject({revision:z.int().nonnegative(), items:collection})},
    async ({db,user,body}) => {
      const prior = JSON.parse(user.analysis_json || '{"revision":0,"items":[]}')
      check(body.revision === prior.revision, 409, 'Templates changed. Reload before saving.')
      for (const {query:q} of body.items) {
        for (const id of q.ledgerIds) await ledgerAccess(db,user,id)
        if (q.accountId) {
          const account = await db('accounts').where({id:q.accountId}).first()
          check(account,422,'Missing template account')
          await ledgerAccess(db,user,account.ledger_id)
        }
      }
      const value = {revision:prior.revision+1, items:body.items}
      await db('users').where({id:user.id}).update({analysis_json:JSON.stringify(value)})
      return value
    })
  route('POST', '/imports', {}, importData)
  for (const template of [true, false]) {
    const query = z.object({ scope:z.string().optional(), ledger_id: template ? s.queryId.optional() : s.ids })
    route(
      'GET',
      template ? '/imports/template' : '/exports/:format',
      { query },
      async ({ db, user, query, params, reply }) => {
        const format = template ? 'xlsx' : params.format
        check(['json', 'xlsx'].includes(format), 404, 'Unknown export format')
        const ids = template ? [query.ledger_id].filter(Boolean) : query.ledger_id
        const ledgers = ids
          ? await Promise.all(ids.map((id) => ledgerAccess(db, user, id)))
          : await memberLedgers(db, user).orderBy('l.id')
        const data = await exportData(db, user, ledgers, template)
        if (!template && !ids && format === 'xlsx' && (!query.scope || ['templates','all'].includes(query.scope))) {
          const items = JSON.parse(user.analysis_json || '{"items":[]}').items
          const parents = new Set(data.Ledgers.map(l=>l.ledger_key))
          const children = new Set(data.Accounts.map(a=>a.account_key))
          data[templateSheet] = items.map(t=>mapTemplate(t,
            id=>parents.has('L'+id) && 'L'+id, id=>children.has('A'+id) && 'A'+id, true))
        }
        return async () => {
          const filename = `wealth-wallet-${template ? 'template' : today()}.${format}`
          if (format === 'json') {
            attachment(reply, filename, 'application/json')
            return data
          }
          const buffer = await workbook(selectModule(data,query.scope), user.language, !template && (!query.scope || query.scope==='all'))
          attachment(reply, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          return buffer
        }
      },
    )
  }
  route('POST', '/backups', { admin: true }, ({ db, cfg, reply }) => {
    check(sqlite(db), 409, "Use the database server's backup tools")
    return () => {
      let path
      try {
        path = backup(cfg)
      } catch {
        throw new ApiError(409, 'Could not create a valid SQLite backup')
      }
      attachment(reply, basename(path), 'application/vnd.sqlite3')
      return createReadStream(path)
    }
  })
}
