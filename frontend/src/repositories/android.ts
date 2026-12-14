import { nativeLocal } from '../config/capabilities'
import { native, request, saveFile } from '../platform/native'
import { session, adapter as local } from './local'
import type { WalletAdapter } from './interfaces'

export async function openLocal() {
  let {revision,data}=await native.read()
  session.reset(data,false,async next=>{
    await native.write({revision,data:next})
    revision++
  })
}
export let pending=0
export const adapter:WalletAdapter = nativeLocal ? local : {
  async execute(method,path,body,options) {
    options?.signal?.throwIfAborted()
    const query=new URLSearchParams()
    for (const [key,value] of Object.entries(options?.params ?? {}))
      for (const v of [value].flat()) if (v!=null) query.append(key,String(v))
    pending++
    try {
      const data=await request(method,path+(query.size?'?'+query:''),body)
      options?.signal?.throwIfAborted()
      return {data}
    } finally {pending--}
  },
  async download(path,name) {
    pending++
    try {
      const bytes=await request(path==='/backups'?'POST':'GET',path,undefined,undefined,true)
      await saveFile(name,bytes)
    } finally {pending--}
  },
}
