import axios from 'axios'
import type { WalletAdapter } from './interfaces'

const api = axios.create({
  baseURL: '/api',
  headers: { 'X-Wealth-Request': '1' },
  paramsSerializer: { indexes: null },
  timeout: 30000,
})

export const adapter: WalletAdapter = {
  execute: (method, url, data, options) => api.request({ method, url, data, ...options }),
  download,
}
api.interceptors.response.use(response => response, err => {
  if (err.response?.status === 401 && err.config?.url !== '/auth/login')
    window.dispatchEvent(new Event('wallet-expired'))
  return Promise.reject(err)
})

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
