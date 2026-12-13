import { z } from 'zod'
import Decimal from 'decimal.js'
import { currencies } from './common.js'

export const id = z.int().positive()
export const queryId = z.coerce.number().int().positive()
export const ids = z
  .union([queryId, z.array(queryId)])
  .transform((v) => [...new Set([v].flat())])
  .optional()
export const flag = z.stringbool()
export const date = z.iso.date({ error: 'Input should be a valid date' }).refine((d) => !d.startsWith('0000'))
export const currency = z
  .string()
  .trim()
  .toUpperCase()
  .refine((c) => currencies.includes(c), 'Value error, Unsupported ISO 4217 currency')
export const language = z.enum(['en', 'zh-CN'])
export const role = z.enum(['OWNER', 'EDITOR', 'VIEWER'])
export const pagination = {
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(100),
}
export const range = {
  ...pagination,
  start: date.optional(),
  end: date.optional(),
  ledger_id: queryId.optional(),
}
const name = z.string().trim().min(1).max(120)
const text = z.string().trim().max(120).default('')
const description = z.string().max(2000).default('')
const color = z.string().regex(/^(#[0-9a-fA-F]{6})?$/)
const sort_order = z.int().min(-32768).max(32767).default(0)
function decimal(whole, places, positive = false) {
  return z
    .union([
      z
        .string()
        .trim()
        .max(100)
        .regex(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i),
      z.number(),
    ])
    .refine((value) => {
      try {
        const d = new Decimal(value)
        return d.isFinite() && (!positive || d.gt(0)) && d.dp() <= places && d.e < whole
      } catch {
        return false
      }
    }, 'Input should be a valid decimal')
}
const amount = decimal(13, 6)
export const ledger = z.strictObject({
  name,
  type: text,
  description,
  base_currency: currency.default('CNY'),
  icon: text,
  color: color.default('#5b48e6'),
})
export const account = z.strictObject({
  name,
  currency: currency.nullish(),
  type: text,
  institution: text,
  description,
  icon: text,
  color: color.default(''),
  sort_order,
  is_investable: z.boolean().default(false),
  opened_on: date.nullable().default(null),
})
export const archive = z.strictObject({ confirm_nonzero: z.boolean().default(false) })
export const preferences = z.strictObject({
  include_in_total: z.boolean(),
  is_hidden: z.boolean().default(false),
  sort_order,
})
export const snapshot = z.strictObject({
  account_id: id,
  snapshot_date: date,
  balance: amount,
  currency,
  notes: description,
})
export const batch = z.strictObject({
  items: z.array(snapshot).min(1).max(500),
  confirm_changes: z.boolean().default(false),
})
export const quote = z.strictObject({
  base_currency: currency,
  quote_currency: currency,
  rate: decimal(14, 16, true),
  rate_date: date,
  source: name,
})
export const rate = quote.extend({
  correct_id: id.nullish(),
  confirm_history_change: z.boolean().default(false),
})
export const record = z.strictObject({
  ledger_id: id,
  account_id: id.nullable().default(null),
  record_date: date,
  record_type: z.enum([
    'INCOME',
    'EXPENSE',
    'INVESTMENT_GAIN',
    'INVESTMENT_LOSS',
    'TRANSFER_IN',
    'TRANSFER_OUT',
    'ADJUSTMENT',
  ]),
  category: text,
  amount,
  currency,
  granularity: z.enum(['TRANSACTION', 'MONTHLY']).default('MONTHLY'),
  description,
})
export const password = z.string().min(8, 'String should have at least 8 characters').max(128)
export const existingPassword = z.string().min(1).max(128)
export const login = z.strictObject({
  username: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_.-]{3,64}$/)
    .toLowerCase(),
  password: existingPassword,
})
export const grants = z
  .array(z.strictObject({ ledger_id: id, role }))
  .refine(
    (items) => new Set(items.map((i) => i.ledger_id)).size === items.length,
    'Value error, Each ledger can have only one role',
  )
export const profile = (cfg) =>
  z.strictObject({
    display_name: name,
    base_currency: currency.prefault(cfg.currency),
    language: language.prefault(cfg.language),
  })
export const newUser = (cfg) =>
  profile(cfg).extend({ ...login.shape, password, ledger_access: grants.default([]) })
