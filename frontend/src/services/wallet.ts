import { repository as repo } from '../repositories/factory'
import type { QueryOptions } from '../repositories/interfaces'
import type { LedgerTotals, Role, LedgerFields, AccountFields, FinancialFields, Snapshot } from '../types'

type Batch = { items: Omit<Snapshot,"id">[]; confirm_changes?: boolean }
type Member = {username: string; display_name: string; role: Role; is_active: boolean}
type Preview = {ledgers: (LedgerTotals & { currency:string })[]; changes: {id:number; change:string|null}[]}
export const walletService = {
  members: (id:number) => repo.get<Member[]>('/ledgers/' + id + '/members'),
  editLedger: (id:number, fields:LedgerFields) => repo.put('/ledgers/' + id, fields),
  preferences: (id:number, body:object) => repo.put('/ledgers/' + id + '/preferences', body),
  grant: (id:number, name:string, role:Role) => repo.put('/ledgers/' + id + '/members/' + encodeURIComponent(name), {role}),
  revoke: (id:number, name:string) => repo.delete('/ledgers/' + id + '/members/' + encodeURIComponent(name)),
  access: <T>(id:number) => repo.get<T>('/users/' + id + '/ledger-access'),
  setAccess: (id:number, data:object) => repo.put('/users/' + id + '/ledger-access', data),
  setActive: (id:number, active:boolean) => repo.patch('/users/' + id + '/active', null, {params:{active}}),
  details: <T>(id:number) => repo.get<T>('/snapshots/' + id),
  template: (id?:number) => repo.download('/imports/template' + (id ? '?ledger_id=' + id : ''), 'wealth-wallet-template.xlsx'),
  backup: () => repo.download('/backups','wealth-wallet.sqlite3'),
  exportFile: (format:string, ids:number[], scope='all') => {
    const query = new URLSearchParams(ids.map(id => ['ledger_id',String(id)]))
    if (scope !== 'all') query.set('scope',scope)
    return repo.download('/exports/' + format + (query.size ? '?' + query : ''), 'wealth-wallet.' + format)
  },
  accounts: <T>(options: QueryOptions) => repo.get<T>('/accounts', options),
  records: <T>(options: QueryOptions) => repo.get<T>('/financial-records', options),
  snapshots: <T>(options: QueryOptions) => repo.get<T>('/snapshots', options),
  snapshotAccounts: <T>() => repo.get<T>('/snapshots/accounts'),
  draft: <T>(options: QueryOptions) => repo.get<T>('/snapshots/draft', options),
  rates: <T>(options: QueryOptions) => repo.get<T>('/exchange-rates', options),
  quote: <T>(options: QueryOptions) => repo.get<T>('/exchange-rates/quote', options),
  balanceSheet: <T>(options: QueryOptions) => repo.get<T>('/analytics/balance-sheet', options),
  analytics: <T>(options: QueryOptions) => repo.get<T>('/analytics', options),
  dashboard: <T>(options: QueryOptions) => repo.get<T>('/dashboard', options),
  users: <T>(options: QueryOptions) => repo.get<T>('/users', options),
  ledgerOptions: <T>() => repo.get<T>('/users/ledger-options'),
  createLedger: (fields: LedgerFields) => repo.post('/ledgers', fields),
  createAccount: (fields: AccountFields & {ledger_id:number | ''}) => repo.post('/accounts', fields),
  addRecord: (fields: FinancialFields) => repo.post('/financial-records', fields),
  addSnapshot: (fields: object) => repo.post('/snapshots', fields),
  batch: (fields: Batch) => repo.post('/snapshots/batch', fields),
  preview: (fields: Batch) => repo.post<Preview>('/snapshots/preview', fields),
  login: <T>(fields: object) => repo.post<T>('/auth/login', fields),
  createUser: (fields: object) => repo.post('/users', fields),
  importFile: <T>(fields: object) => repo.post<T>('/imports', fields),
  addRate: (fields: object) => repo.post('/exchange-rates', fields),
  password: (fields: object) => repo.put('/users/me/password', fields),
  removeLedger: (id:number) => repo.delete('/ledgers/' + id),
  archiveLedger: (id:number) => repo.post('/ledgers/' + id + '/archive', {confirm_nonzero:true}),
  editAccount: (id:number, fields:AccountFields) => repo.put('/accounts/' + id, fields),
  removeAccount: (id:number) => repo.delete('/accounts/' + id),
  archiveAccount: (id:number) => repo.post('/accounts/' + id + '/archive', {confirm_nonzero:true}),
  editRecord: (id:number, fields:FinancialFields) => repo.put('/financial-records/' + id, fields),
  removeRecord: (id:number) => repo.delete('/financial-records/' + id),
  editSnapshot: (id:number, fields:object) => repo.put('/snapshots/' + id, fields),
  removeSnapshot: (id:number) => repo.delete('/snapshots/' + id),
}
