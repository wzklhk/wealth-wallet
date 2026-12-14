import { D as Decimal } from '@wallet/domain/numeric.js'
import { config } from './config.js'
import { database, transaction } from './db.js'
import { migrate } from './migrate.js'
import { backup, restore, convert } from './maintenance.js'
import { today, shift, monthStart } from './common.js'
import { createUser } from './auth.js'
import { addLedger, addAccount } from './catalog.js'
import { periods } from './reports.js'
import { saveSnapshot } from './snapshots.js'
import { saveRate } from './entries.js'
import * as s from './schemas.js'

async function demo(db, cfg) {
  const password = cfg.secret('DEMO_PASSWORD')
  if (!s.password.safeParse(password).success) throw Error('Set DEMO_PASSWORD to 8–128 characters')
  if (await db('users').first()) throw Error('Demo seed requires an empty, migrated database')
  const args = process.argv.slice(3)
  const language = s.language.parse(args[0] === '--language' ? args[1] : cfg.language)
  const user = await createUser(
    db,
    s
      .newUser(cfg)
      .parse({ username: 'demo', display_name: 'Alex', password, language, base_currency: 'CNY' }),
    true,
  )
  const samples = [
    ['个人账本', 'Personal', '#6453ed', '活期储蓄', 'Savings', '银行存款', 'Bank deposit', 'CNY', 178450],
    ['个人账本', 'Personal', '#6453ed', '指数基金', 'Index funds', '基金', 'Funds', 'CNY', 123200],
    [
      '家庭账本',
      'Household',
      '#149384',
      '家庭储备金',
      'Household reserve',
      '银行存款',
      'Bank deposit',
      'CNY',
      63650,
    ],
    ['家庭账本', 'Household', '#149384', '信用卡', 'Credit card', '信用卡', 'Credit card', 'CNY', -4590],
    [
      '海外账本',
      'International',
      '#bd7346',
      '美元储蓄',
      'USD savings',
      '银行存款',
      'Bank deposit',
      'USD',
      19480,
    ],
  ]
  const start = monthStart(shift(today(), -152)),
    months = periods(start, today())
  const index = language === 'en' ? 1 : 0
  const ledgers = new Map()
  for (const sample of samples) {
    const name = sample[index],
      currency = sample[7]
    if (!ledgers.has(name))
      ledgers.set(name, await addLedger(db, user, s.ledger.parse({ name, color: sample[2] })))
    const account = await addAccount(
      db,
      user,
      ledgers.get(name).id,
      s.account.parse({
        name: sample[3 + index],
        type: sample[5 + index],
        currency,
        opened_on: start,
        is_investable: sample[6] === 'Funds',
      }),
    )
    for (const [i, [, day]] of months.entries()) {
      const balance = new Decimal(sample[8]).mul([80, 84, 82, 91, 93, 98, 100][i]).div(100).toFixed()
      await saveSnapshot(
        db,
        user,
        s.snapshot.parse({ account_id: account.id, snapshot_date: day, currency, balance }),
      )
    }
  }
  for (const [, rate_date] of months)
    await saveRate(db, user, {
      base_currency: 'USD',
      quote_currency: 'CNY',
      source: 'Demo sample',
      rate_date,
      rate: '7.19',
    })
}
async function run() {
  const cfg = config()
  const [command, path, confirm] = process.argv.slice(2)
  if (command === 'backup') return backup(cfg)
  if (command === 'restore' && path && confirm === '--confirm')
    return 'Pre-restore backup at ' + restore(cfg, path)
  if (['encrypt', 'decrypt'].includes(command) && path) return convert(cfg, path, command === 'encrypt')
  if (!['migrate', 'demo'].includes(command))
    throw Error(
      'Usage: node backend/node/src/cli.js migrate | demo [--language en|zh-CN] | backup | restore FILE --confirm | encrypt FILE | decrypt FILE',
    )
  const db = await database(cfg, command === 'migrate' ? cfg.migrationUrl || cfg.url : cfg.url)
  try {
    if (command === 'migrate') {
      await migrate(db, cfg)
      return 'Database up to date'
    }
    await transaction(db, true, (tx) => demo(tx, cfg))
    return 'Demo user created (demo)'
  } finally {
    await db.destroy()
  }
}
try {
  console.log(await run())
} catch (error) {
  console.error(
    error.code || error.name === 'ZodError'
      ? 'Command failed. Check database configuration and arguments.'
      : error.message,
  )
  process.exitCode = 1
}
