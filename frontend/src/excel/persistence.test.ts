import { expect, it } from 'vitest'
import { processWorkbook } from './encrypted'
import { walletFormat } from './fileCrypto'
import { saveExcel } from './save'
import { createSession } from './session'
import { emptyWallet } from './model'
import { openWorkbook, saveWorkbook } from './workbook'

it('detects encrypted XLSX by signature and verifies the Office package before opening', async () => {
  const bytes = await saveWorkbook(emptyWallet(), 'en')
  const password = '测试-passphrase'
  const encrypted = await processWorkbook({ action: 'encrypt', bytes, password })
  const file = (data: Uint8Array<ArrayBuffer>) => new File([data], 'sample.xlsx')
  expect(await walletFormat(file(bytes))).toBe('plain')
  expect(await walletFormat(file(encrypted))).toBe('office')
  expect(Buffer.from(encrypted.subarray(0, 8)).toString('hex')).toBe('d0cf11e0a1b11ae1')
  const container = Buffer.from(encrypted)
  for (const stream of ['EncryptionInfo', 'EncryptedPackage']) expect(container.includes(stream, 'utf16le')).toBe(true)
  expect(container.includes('cipherAlgorithm="AES"')).toBe(true)
  expect(container.includes('keyBits="256"')).toBe(true)
  const decrypt = (pass: string) => processWorkbook({ action: 'decrypt', bytes: encrypted, password: pass })
  const plain = await decrypt(password)
  expect(plain).toEqual(bytes)
  expect(await openWorkbook(file(plain))).toEqual(emptyWallet())
  await expect(decrypt('invalid-passphrase')).rejects.toThrow('invalid')
  // The writer starts EncryptedPackage in the first sector after the 512-byte OLE header.
  encrypted[512 + 8] ^= 1
  await expect(decrypt(password)).rejects.toThrow('invalid')
}, 60_000)

it('reads WWX v1 for migration but never saves a WWX file', async () => {
  const password = 'legacy-password'
  const header = crypto.getRandomValues(new Uint8Array(32))
  header.set([87, 87, 88, 1])
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: header.slice(4, 20), iterations: 600000 },
    secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const plain = await saveWorkbook(emptyWallet(), 'en')
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: header.slice(20), additionalData: header.slice(0, 4) }, key, plain)
  const file = new File([header, cipher], 'legacy.wwx')
  expect(await walletFormat(file)).toBe('legacy')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const read = () => processWorkbook({ action: 'legacy', bytes, password })
  expect(await read()).toEqual(plain)
  bytes[3]++
  await expect(read()).rejects.toThrow('version')
  await expect(saveExcel({ name: file.name, encode: async () => plain })).rejects.toThrow(/xlsx/)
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
