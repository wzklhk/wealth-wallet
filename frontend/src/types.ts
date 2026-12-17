import type { HistoryGranularity } from './analytics-query'

export type Role = 'OWNER' | 'EDITOR' | 'VIEWER'
export type Language = 'en' | 'zh-CN'
export interface User {
  id: number; username: string; display_name: string; base_currency: string
  language: Language; is_admin: boolean; is_active: boolean
}
export interface LedgerFields { name: string; type: string; description: string; base_currency: string; icon: string; color: string }
export interface Ledger extends LedgerFields {
  id: number; role: Role; account_count: number; member_count: number; is_archived: boolean
  include_in_total: boolean; is_hidden: boolean; sort_order: number; updated_at: string
}
export interface AccountFields {
  name: string; currency: string; type: string
  institution: string; description: string; icon: string; color: string; sort_order: number
  is_investable: boolean; opened_on: string | null
}
export interface Account extends AccountFields {
  id: number; ledger_id: number; latest: Snapshot | null; role: Role; is_archived: boolean
}
export interface Snapshot { id: number; account_id: number; snapshot_date: string; balance: string; currency: string; notes: string }
export interface Draft extends AccountFields {
  id: number; ledger_id: number; ledger_name: string; ledger_base_currency: string
  current: Snapshot | null; previous: Snapshot | null
}
export interface RateStep {
  id: number; rate_date: string; source: string; base_currency: string; quote_currency: string; rate: string; inverse: boolean
}
export interface Position {
  id: number; ledger_id: number; name: string; currency: string | null; type: string; institution: string
  original: string; converted: string | null; rate: string | null; rate_path: RateStep[]
  snapshot_date: string | null; status: string; issue: string | null
}
export interface Totals {
  assets: string | null; liabilities: string | null; net_worth: string | null; complete: boolean
  investable_assets: string | null; known_assets: string; known_liabilities: string; known_net_worth: string
}
export interface LedgerTotals extends Totals { id: number; name: string; icon: string; color: string; accounts: Position[]; is_hidden: boolean }
export interface HistoricalBalance extends Omit<Totals, 'investable_assets'> {
  account_count: number; valued_account_count: number; estimated: boolean
}
export interface AssetAllocation { name: string; amount: string | null }
export interface HistoricalAllocation extends AssetAllocation { share: string | null }
export interface History extends HistoricalBalance {
  date: string
  recorded_income: string | null; recorded_expense: string | null
  ledgers: Array<HistoricalBalance & {id: number; name: string}>
  allocations?: Record<string, HistoricalAllocation[]>
}
export interface Report extends Totals {
  allocation_accounts?: Array<Pick<Position, 'id' | 'name'>>
  date: string; currency: string; history: History[]; ledgers: LedgerTotals[]; accounts: Position[]
  history_granularity: HistoryGranularity
  allocations: Record<string, AssetAllocation[]>
  issues: Array<{account_id: number; account: string; currency: string | null; target_currency: string; date: string; issue: string}>
  missing_rates: Array<{record_id: number; currency: string; target_currency: string; date: string}>
  recorded_income: string | null; recorded_expense: string | null; recorded_investment_pl: string | null
  estimated_expense: string | null; unexplained_difference: string | null
  net_worth_change: string | null; savings_rate: string | null; change_from: string; growth_rate: string | null
  recorded_savings: string | null; by_category: Array<{record_type: string; category: string; amount: string | null}>
}
export interface FinancialFields {
  ledger_id: number; account_id: number | null; record_date: string; record_type: string
  category: string; amount: string; currency: string; granularity: string; description: string
}
export interface FinancialRecord extends FinancialFields { id: number; period_start: string | null; period_end: string | null }
export interface Rate {
  id: number; base_currency: string; quote_currency: string; rate: string; rate_date: string
  source: string; is_current: boolean; supersedes_id: number | null
}
