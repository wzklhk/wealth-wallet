import { decryptWorkbook, encryptWorkbook, OoxmlEncryptionError } from 'ooxml-encryption'

const legacyMagic = new Uint8Array([87, 87, 88, 1])

// WWX v1 is read-only. The next save always encrypts the original XLSX using Office Agile.
async function readLegacy(bytes: Uint8Array<ArrayBuffer>, password: string) {
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bytes.slice(4, 20), iterations: 600000 },
    secret, { name: 'AES-GCM', length: 256 }, false, ['decrypt'])
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(20, 32), additionalData: legacyMagic }, key, bytes.slice(32)))
}

export interface CryptoRequest {
  action: 'encrypt' | 'decrypt' | 'legacy'
  bytes: Uint8Array<ArrayBuffer>
  password: string
}

export async function processWorkbook({ action, bytes, password }: CryptoRequest) {
  if (!globalThis.crypto?.subtle) throw Error('crypto')
  if (!password) throw Error('invalid')
  if (action === 'encrypt') return new Uint8Array(await encryptWorkbook(bytes, password))
  if (action === 'legacy' && !legacyMagic.every((value, i) => bytes[i] === value)) throw Error('version')
  try {
    if (action === 'legacy') return await readLegacy(bytes, password)
    // A 5 MB wallet fits in the header's 109 FAT slots. Bound the allocation tables
    // before the OLE reader follows sector counts supplied by an imported file.
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (header.getUint32(0x2c, true) > 109 || header.getUint32(0x48, true) !== 0) throw Error()
    return new Uint8Array(await decryptWorkbook(bytes, password))
  } catch (error) {
    if (error instanceof OoxmlEncryptionError && error.code.startsWith('unsupported')) throw Error('version')
    throw Error('invalid')
  }
}
