export const files = import.meta.env.WALLET_LOCAL === 'true'
export const capabilities = Object.freeze({
  files, accounts: !files, sharing: !files, archive: !files, audit: !files,
  onlineRates: !files, sessionTemplates: files, indexed: files && import.meta.env.WALLET_STORAGE === 'indexeddb',
})
