import CryptoWorker from './crypto.worker?worker&inline'
import type { CryptoRequest } from './encrypted'
import { i18n } from '../i18n'

const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

export async function walletFormat(file: File) {
  if (/\.wwx$/i.test(file.name)) return 'legacy'
  if (!/\.xlsx$/i.test(file.name)) throw Error(i18n.global.t('excel.invalid'))
  const header = new Uint8Array(await file.slice(0, ole.length).arrayBuffer())
  return ole.every((value, i) => header[i] === value) ? 'office' : 'plain'
}

// Keep the worker inside the standalone HTML. Termination also bounds the cost
// of an untrusted workbook's password iteration count.
async function run(request: CryptoRequest) {
  const worker = new CryptoWorker()
  let timer: number | undefined
  try {
    return await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      const fail = () => reject(Error(i18n.global.t('local.cryptoFailed')))
      timer = window.setTimeout(fail, 60_000)
      worker.onerror = fail
      worker.onmessage = ({ data }: MessageEvent<Uint8Array<ArrayBuffer> | string>) => {
        if (data instanceof Uint8Array) resolve(data)
        else if (data === 'crypto' || data === 'version' || data === 'invalid') reject(Error(i18n.global.t('local.' + data)))
        else fail()
      }
      worker.postMessage(request, [request.bytes.buffer])
    })
  } finally {
    window.clearTimeout(timer)
    worker.terminate()
  }
}

export function encrypt(bytes: Uint8Array<ArrayBuffer>, password: string) {
  return run({ action: 'encrypt', bytes, password })
}

export async function decrypt(file: File, password: string, format: 'legacy' | 'office') {
  // Allow space for the encrypted container. openWorkbook checks the unwrapped ZIP separately.
  if (file.size > (format === 'legacy' ? 5_000_048 : 5_200_000)) throw Error(i18n.global.t('local.invalid'))
  const bytes = new Uint8Array(await file.arrayBuffer())
  const action = format === 'legacy' ? 'legacy' : 'decrypt'
  return new File([await run({ action, bytes, password })], file.name.replace(/\.wwx$/i, '.xlsx'))
}
