import { writeFile } from './workbook'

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
    ['NotAllowedError', 'SecurityError', 'NoModificationAllowedError', 'NotFoundError'].includes(error.name)
}

interface SaveOptions {
  name: string
  encode: () => Promise<Uint8Array<ArrayBuffer>>
  target?: FileSystemFileHandle
  pick?: ReturnType<typeof browserPicker>
}

export async function saveExcel({ name, encode, target, pick }: SaveOptions, downloadCopy = download) {
  let fallback = false
  if (!target && pick) {
    try {
      target = await pick(name)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return { kind: 'cancelled' } as const
      if (!unavailable(error)) throw error
      fallback = true
    }
  }
  // Generate once. Only file access failures should switch the destination to a download.
  const bytes = await encode()
  if (target) {
    try {
      await writeFile(target, bytes, /\.wwx$/i.test(name))
      return { kind: 'written', target } as const
    } catch (error) {
      if (!unavailable(error)) throw error
      fallback = true
    }
  }
  const filename = target?.name ?? name
  downloadCopy(filename, bytes)
  return { kind: fallback ? 'fallback' : 'downloaded', filename } as const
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
