import { writeFile } from './workbook'
import { i18n } from '../i18n'

const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
type SavePicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) =>
  Promise<FileSystemFileHandle>

export function browserPicker(encrypted = false) {
  const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker
  if (!picker) return
  return (suggestedName: string) => picker.call(window, {
    suggestedName, types: encrypted ? [{description:'Wealth Wallet', accept:{'application/octet-stream':['.wwx']}}] : [{ description: 'Excel', accept: { [mime]: ['.xlsx'] } }],
  })
}

function download(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const url = URL.createObjectURL(new Blob([bytes], { type: /\.wwx$/i.test(name) ? 'application/octet-stream' : mime }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 10000)
  }
}

function unavailable(error: unknown) {
  return error instanceof DOMException &&
    ['NotAllowedError', 'SecurityError', 'NoModificationAllowedError', 'NotFoundError', 'NotReadableError'].includes(error.name)
}

interface SaveOptions {
  name: string
  encode: () => Promise<Uint8Array<ArrayBuffer>>
  target?: FileSystemFileHandle
  pick?: ReturnType<typeof browserPicker>
}

type WritableHandle = FileSystemFileHandle & {
  requestPermission?: (options: { mode: 'readwrite' }) => Promise<PermissionState>
}

export class FileWriteError extends Error {}

export async function saveExcel({ name, encode, target, pick }: SaveOptions, downloadCopy = download) {
  // Both permission requests and pickers must run directly from the user gesture.
  if (target) {
    const handle = target as WritableHandle
    if (handle.requestPermission && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') {
      throw Error(i18n.global.t('excel.cannotWrite'))
    }
  } else if (pick) {
    try {
      target = await pick(name)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return { kind: 'cancelled' } as const
      if (!unavailable(error)) throw error
      // No destination was selected. Save As can use one browser download instead.
    }
  }
  const bytes = await encode()
  if (!bytes.byteLength) throw Error(i18n.global.t('excel.emptyOutput'))
  if (!target) {
    downloadCopy(name, bytes)
    return { kind: 'downloaded', filename: name } as const
  }
  // Once a target exists, never follow a failed write with another save dialog.
  try {
    await writeFile(target, bytes, /\.wwx$/i.test(name))
    if ((await target.getFile()).size !== bytes.byteLength) throw new FileWriteError(i18n.global.t('excel.incomplete'))
    return { kind: 'written', target } as const
  } catch (error) {
    if (unavailable(error)) throw new FileWriteError(i18n.global.t('excel.cannotWrite'))
    throw error
  }
}

type OpenPicker = (options: {multiple: false; types: {description: string; accept: Record<string, string[]>}[]}) =>
  Promise<FileSystemFileHandle[]>
export async function chooseWallet(input:HTMLInputElement) {
  const open = (window as Window & {showOpenFilePicker?: OpenPicker}).showOpenFilePicker
  if (!open) return input.click()
  try {
    const [handle] = await open.call(window, {
      multiple:false, types:[{description:'Wealth Wallet',accept:{[mime]:['.xlsx'],'application/octet-stream':['.wwx']}}],
    })
    return {handle, file:await handle.getFile()}
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    if (!unavailable(error)) throw error
    input.click()
  }
}
