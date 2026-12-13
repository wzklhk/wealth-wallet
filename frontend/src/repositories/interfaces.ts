export type QueryOptions = { params?: Record<string, unknown>; signal?: AbortSignal }
export type Action = 'get' | 'put' | 'patch' | 'post' | 'delete'
export interface WalletAdapter {
  execute<T>(action: Action, path: string, body?: unknown, options?: QueryOptions): Promise<{ data: T }>
  download?(path: string, name: string): Promise<void>
}
