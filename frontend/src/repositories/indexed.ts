import type { WalletData } from '../excel/model'
import { i18n } from '../i18n'

// A single aggregate keeps all five related collections at the same revision.
export async function openIndexedWallet() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('wealth-wallet:' + location.pathname, 1)
    open.onupgradeneeded = event => {
      if (event.oldVersion < 1) {
        const store = open.result.createObjectStore('wallets', {keyPath:'id'})
        store.createIndex('updated', 'updated')
      }
    }
    open.onblocked = () => reject(Error(i18n.global.t('local.conflict')))
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
  db.onversionchange = () => db.close()
  let revision = 0
  function transact(change?: { data?:WalletData }) {
    return new Promise<WalletData | undefined>((resolve, reject) => {
      const tx = db.transaction('wallets', 'readwrite')
      const store = tx.objectStore('wallets')
      const prior = store.get('current')
      let next = 0
      let failure: Error | undefined
      prior.onsuccess = () => {
        const row = prior.result
        next = row?.revision ?? 0
        if (row && row.version !== 1 || change && next !== revision) {
          failure = Error(i18n.global.t('local.conflict'))
          tx.abort()
          return
        }
        if (change) store.put({ id:'current', revision:++next, version:1, updated:Date.now(), data:change.data })
      }
      tx.onabort = () => reject(failure ?? tx.error ?? Error('IndexedDB transaction failed'))
      tx.oncomplete = () => { revision = next; resolve(prior.result?.data) }
    })
  }
  const data = await transact()
  return { data, save: async (data?:WalletData) => { await transact({data}) }, close: () => db.close() }
}
