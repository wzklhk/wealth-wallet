import { adapter } from '#wallet-adapter'
import type { WalletAdapter, QueryOptions } from './interfaces'

export function createRepository(source: WalletAdapter) {
  return {
    get: <T = unknown>(key: string, options?: QueryOptions) => source.execute<T>('get', key, undefined, options),
    post: <T = unknown>(key: string, data?: unknown) => source.execute<T>('post', key, data),
    put: <T = void>(key: string, data: unknown) => source.execute<T>('put', key, data),
    patch: (key: string, data: unknown, options?: QueryOptions) => source.execute<void>('patch', key, data, options),
    delete: (key: string) => source.execute<void>('delete', key),
    download: async (key: string, name: string) => {
      if (!source.download) throw Error('Download unavailable')
      await source.download(key, name)
    },
  }
}
export const repository = createRepository(adapter)
