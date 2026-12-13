import { createSession } from '../excel/session'
import type { WalletAdapter } from './interfaces'

export const session = createSession()
export const adapter: WalletAdapter = { execute: session.execute }
