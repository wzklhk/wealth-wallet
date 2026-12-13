import { expect, it } from 'vitest'
import { decrypt, encrypt } from './encrypted'
import { createSession } from './session'
import { emptyWallet } from './model'
import { openWorkbook, saveWorkbook } from './workbook'

it('rejects wrong passphrases, modified ciphertext and future envelope versions', async () => {
  const bytes = await saveWorkbook(emptyWallet(), 'en')
  const protectedBytes = await encrypt(bytes, 'sample-passphrase')
  const file = () => new File([protectedBytes], 'sample.wwx')
  expect(await openWorkbook(await decrypt(file(),'sample-passphrase'))).toEqual(emptyWallet())
  await expect(decrypt(file(),'invalid-passphrase')).rejects.toThrow()
  protectedBytes[33] ^= 1
  await expect(decrypt(file(),'sample-passphrase')).rejects.toThrow()
  protectedBytes[3]++
  await expect(decrypt(file(),'sample-passphrase')).rejects.toThrow()
})

it('publishes no staged changes when a storage transaction fails', async () => {
  const session = createSession()
  const original = emptyWallet()
  session.reset(original, false, async () => { throw Error('Quota exceeded') })
  await expect(session.execute('post','/ledgers',{name:'New'})).rejects.toThrow('Quota')
  expect(session.current.value).toBe(original)
  expect(session.dirty.value).toBe(false)
  expect(session.writing.value).toBe(false)
})
