export const appVersion: string = import.meta.env.WALLET_VERSION || '0.1.0'
export const android = import.meta.env.WALLET_ANDROID === 'true'
const defaults = {mode:import.meta.env.WALLET_SOURCE,server:import.meta.env.WALLET_SERVER}
export const sourceKey = 'wallet.source.v1'
function configuredSource(): {mode:string;server:string} {
  if (!android || typeof window === 'undefined') return defaults
  const saved = localStorage.getItem(sourceKey)
  if (saved) return JSON.parse(saved)
  localStorage.setItem(sourceKey,JSON.stringify(defaults))
  return defaults
}
export const source = configuredSource()
export const nativeLocal = android && source.mode === 'local'
export const files = nativeLocal || import.meta.env.WALLET_LOCAL === 'true'
export const capabilities = Object.freeze({
  files, accounts: !files, sharing: !files, archive: !files, audit: !files,
  onlineRates: !files, sessionTemplates: files || android,
  indexed: nativeLocal || files && import.meta.env.WALLET_STORAGE === 'indexeddb',
})
