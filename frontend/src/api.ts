import axios from 'axios'

export const api = axios.create({
  baseURL: '/api/v1',
  headers: { 'X-Wealth-Request': '1' },
  paramsSerializer: { indexes: null },
  timeout: 30000,
})

export function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail)) return detail.map(item => (item.loc?.at(-1) || '') + ' · ' + item.msg).join('\n')
    return error.message
  }
  return error instanceof Error ? error.message : String(error)
}

export async function download(path: string, fallback: string) {
  const response = await api.request<Blob>({ url: path, method: path === '/backups' ? 'POST' : 'GET', responseType: 'blob' })
    .catch(async (error: unknown) => {
      if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
        try { error.response.data = JSON.parse(await error.response.data.text()) } catch { /* status remains available */ }
      }
      throw error
    })
  const filename = /filename="?([^";]+)"?/i.exec(response.headers['content-disposition'] || '')?.[1]
  const url = URL.createObjectURL(response.data)
  const target = document.createElement('a')
  target.href = url
  target.download = filename || fallback
  target.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
