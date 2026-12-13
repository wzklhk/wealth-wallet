import type { AxiosError } from 'axios'
import { translateApiDetail, translateValidation } from './api-errors'
import { i18n } from './i18n'
export { repository as api } from './repositories/factory'

function transportError(error: unknown): error is AxiosError<{ detail: string | {loc?: string[]; msg: string}[] }> {
  return !!(error as AxiosError)?.isAxiosError
}
export function errorMessage(error: unknown): string {
  if (transportError(error)) {
    const detail = error.response?.data?.detail
    if (typeof detail === 'string') return translateApiDetail(detail)
    if (Array.isArray(detail)) return detail.map(item => [
      item.loc?.at(-1),
      translateValidation(item.msg),
    ].filter(Boolean).join(' · ')).join('\n')
    if (error.code === 'ERR_NETWORK') return i18n.global.t('errors.network')
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') return i18n.global.t('errors.timeout')
    if (error.response) return i18n.global.t('errors.http', { status: error.response.status })
    return error.message
  }
  return error instanceof Error ? error.message : String(error)
}
