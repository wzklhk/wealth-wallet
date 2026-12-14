import { createSession } from '../excel/session'
import { emptyWallet } from '../excel/model'
import { openWorkbook, saveWorkbook } from '../excel/workbook'
import { i18n } from '../i18n'
import type { WalletAdapter } from './interfaces'

export const session = createSession()

async function importExcel(form:FormData) {
  const prior = session.current.value!
  const preview = form.get('preview') !== 'false'
  const file = form.get('file') as File
  const replace = form.get('replace') === 'true'
  const scope = String(form.get('scope') ?? 'all')
  if (replace && scope!=='all') throw Error('Choose all modules before replacing a wallet')
  const data = await openWorkbook(file,replace ? undefined : prior,scope)
  const keys = {ledgers:'Ledgers',accounts:'Accounts',snapshots:'Account Snapshots',records:'Financial Records',
    rates:'Exchange Rates',templates:'FinancialAnalysisTemplates'} as const
  const counts:Record<string,unknown> = {}
  for (const key of Object.keys(keys) as (keyof typeof keys)[]) {
    const count = data[key]?.length ?? 0
    if (count > 5000) throw Error('Maximum 5000 rows per sheet')
    const existing = replace ? 0 : prior[key]?.length ?? 0
    counts[keys[key]] = {created:count-existing,existing}
  }
  if (data.templates?.length || prior.templates?.length) data.templateRevision = (prior.templateRevision ?? 0)+1
  if (!preview) await session.replace(data,prior)
  return {data:{preview,saved:!preview,counts,errors:[]}}
}

export const adapter: WalletAdapter = {
  execute<T>(action:Parameters<WalletAdapter['execute']>[0],path:string,body?:unknown,options?:Parameters<WalletAdapter['execute']>[3]) {
    if (path==='/imports' && body instanceof FormData) return importExcel(body) as Promise<{data:T}>
    return session.execute<T>(action,path,body,options)
  },
  async download(path,name) {
    const data = path.startsWith('/imports/') ? emptyWallet() : session.current.value!
    const scope = new URL(path,'https://localhost').searchParams.get('scope') || 'all'
    const bytes = await saveWorkbook(data,i18n.global.locale.value,scope)
    if (import.meta.env.WALLET_ANDROID === 'true') return (await import('../platform/native')).saveFile(name,bytes)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([bytes]))
    a.download = name
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  },
}
