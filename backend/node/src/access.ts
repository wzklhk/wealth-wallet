import type { Knex } from 'knex'
import { now } from './db.js'
import { check } from './common.js'

type Actor = { id:number; is_admin:boolean }
type Role = 'OWNER' | 'EDITOR' | 'VIEWER'
type Roles = readonly Role[]

export const writers: Roles = ['OWNER', 'EDITOR']
export const owners: Roles = ['OWNER']
export function requireAdmin(user: Actor) {
  check(user.is_admin, 403, 'System administrator required')
}
export function memberLedgers(db: Knex, user: Actor) {
  return db('ledgers as l')
    .join('user_ledgers as m', 'm.ledger_id', 'l.id')
    .where('m.user_id', user.id)
    .select('l.*', 'm.role', 'm.include_in_total', 'm.is_hidden', 'm.sort_order')
}
export async function ledgerAccess(db: Knex, user: Actor, id:number, roles?: Roles) {
  const row = await memberLedgers(db, user).where('l.id', id).first()
  check(row, 404, 'Ledger not found')
  check(!roles || roles.includes(row.role), 403, 'Insufficient ledger permissions')
  return row
}
export async function accountAccess(db: Knex, user: Actor, id:number, roles?: Roles, snapshot = false) {
  const q = db('accounts as a').select('a.*').where('a.id', id)
  if (!(snapshot && user.is_admin))
    q.join('user_ledgers as m', 'm.ledger_id', 'a.ledger_id').where('m.user_id', user.id).select('m.role')
  const row = await q.first()
  check(row, 404, 'Account not found')
  check(
    !roles || (snapshot && user.is_admin) || roles.includes(row.role),
    403,
    'Insufficient ledger permissions',
  )
  return row
}
export async function otherOwner(db: Knex, ledger_id:number, user_id:number) {
  return db('user_ledgers')
    .join('users', 'users.id', 'user_ledgers.user_id')
    .where({ ledger_id, is_active: true, role: 'OWNER' })
    .whereNot({ user_id })
    .first()
}
export async function setRole(db: Knex, user_id:number, ledger_id:number, role?:Role | null) {
  const key = { user_id, ledger_id }
  const current = await db('user_ledgers').where(key).first()
  if (current?.role === 'OWNER' && role !== 'OWNER')
    check(await otherOwner(db, ledger_id, user_id), 409, 'A ledger must keep an active owner')
  if (!role) {
    check(current, 404, 'Member not found')
    await db('user_ledgers').where(key).delete()
  } else if (current) await db('user_ledgers').where(key).update({ role })
  else
    await db('user_ledgers').insert({
      ...key,
      role,
      include_in_total: true,
      is_hidden: false,
      sort_order: 0,
      created_at: now(),
    })
}
