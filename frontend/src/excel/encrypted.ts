import { i18n } from '../i18n'

// WWX v1 = authenticated magic/version, salt, IV, AES-GCM ciphertext and tag.
// The plaintext is the same portable XLSX used by both servers.
const magic = new Uint8Array([87, 87, 88, 1])
async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (!crypto.subtle) throw Error(i18n.global.t('local.crypto'))
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2', hash:'SHA-256', salt, iterations:600000},
    secret, {name:'AES-GCM', length:256}, false, ['encrypt','decrypt'])
}
export async function encrypt(bytes: Uint8Array<ArrayBuffer>, password: string) {
  if (password.length < 8) throw Error(i18n.global.t('local.short'))
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:magic}, await derive(password, salt), bytes)
  const output = new Uint8Array(32 + encrypted.byteLength)
  output.set(magic); output.set(salt, 4); output.set(iv, 20); output.set(new Uint8Array(encrypted), 32)
  return output
}
export async function decrypt(file:File, password:string) {
  if (file.size > 5000048 || file.size < 48) throw Error(i18n.global.t('local.invalid'))
  const input = new Uint8Array(await file.arrayBuffer())
  if (!magic.every((value,i) => value === input[i])) throw Error(i18n.global.t('local.version'))
  const key = await derive(password, input.slice(4,20))
  try {
    const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv:input.slice(20,32),additionalData:magic}, key, input.slice(32))
    return new File([plain], file.name.slice(0,-4) + '.xlsx')
  } catch { throw Error(i18n.global.t('local.invalid')) }
}
