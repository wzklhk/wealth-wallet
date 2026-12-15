import { registerPlugin } from '@capacitor/core'
import type { WalletData } from '../excel/model'
import { source } from '../config/capabilities'

interface WalletPlugin {
  setBarTheme(value:{dark:boolean;background:string}): Promise<void>
  read(): Promise<{revision:number;data:WalletData}>
  write(value:{revision:number;data:WalletData}): Promise<void>
  http(value:object): Promise<{status:number;body:string}>
  save(value:{name:string;bytes:string;share:boolean}): Promise<void>
  pick(): Promise<{name:string;bytes:string}>
}
export const native = registerPlugin<WalletPlugin>('Wallet')
export function origin(url:string) {
  const parsed = new URL(url)
  if (parsed.protocol!=='https:' || parsed.username || parsed.password || parsed.pathname!=='/' ||
      parsed.search || parsed.hash) throw Error('HTTPS required')
  return parsed.origin
}
export function from64(value:string) {
  return Uint8Array.from(atob(value),ch=>ch.charCodeAt(0))
}
function base64(bytes:Uint8Array) {
  let raw=''
  for(let i=0;i<bytes.length;i+=8192) raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(raw)
}
export async function pickFile() {
  const result=await native.pick()
  return new File([from64(result.bytes)],result.name)
}
export async function saveFile(name:string,bytes:Uint8Array) {
  const share = window.confirm('分享到其他应用？取消则选择保存位置。 / Share? Cancel to save instead.')
  await native.save({name,bytes:base64(bytes),share})
}
export async function request(method:string,path:string,body?:unknown,server=source.server,binary=false,probe=false) {
  let content:string|undefined
  let type='application/json'
  if (body instanceof FormData) {
    const response = new Response(body)
    type=response.headers.get('Content-Type')!
    content=base64(new Uint8Array(await response.arrayBuffer()))
  } else if (body!=null || !['get','delete'].includes(method.toLowerCase())) {
    content=base64(new TextEncoder().encode(JSON.stringify(body ?? {})))
  }
  const result=await native.http({server:origin(server),path,method:method.toUpperCase(),content,type,probe})
  const bytes=from64(result.body)
  if (result.status<200 || result.status>=300) {
    let data
    try {data=JSON.parse(new TextDecoder().decode(bytes))} catch { /* non-JSON proxy error */ }
    if(result.status===401 && path!=='/auth/login' && !probe) window.dispatchEvent(new Event('wallet-expired'))
    throw Object.assign(Error('HTTP '+result.status),{isAxiosError:true,response:{status:result.status,data}})
  }
  if(binary) return bytes
  return bytes.length ? JSON.parse(new TextDecoder().decode(bytes)) : undefined
}
export async function probeServer(server:string) {
  const status=await request('get','/auth/status',undefined,server,false,true)
  if(!['zh-CN','en'].includes(status?.default_language)) throw Error('Incompatible API')
  try {
    const response=await request('get','/analysis-templates',undefined,server,false,true)
    if (!Array.isArray(response?.items)) throw Error('Incompatible API')
  }
  catch(err) { if ((err as {response?:{status:number}}).response?.status!==401) throw err }
}
