import { computed, shallowRef } from 'vue'
import { message, type WalletData } from './model'
import { request } from './requests'
import type { Action, QueryOptions } from '../repositories/interfaces'

export function createSession() {
  const current = shallowRef<WalletData>()
  const saved = shallowRef<WalletData>()
  const dirty = computed(() => current.value !== saved.value)
  const writing = shallowRef(false)
  let persist: ((data: WalletData) => Promise<void>) | undefined
  function reset(data?: WalletData, isNew = false, save?: typeof persist) {
    if (writing.value) throw Error('Save in progress')
    persist = save
    current.value = data
    saved.value = isNew ? undefined : data
  }

  async function replace(data:WalletData, expected:WalletData) {
    if (writing.value || current.value !== expected) throw Error('Wallet changed. Preview again.')
    writing.value = true
    try {
      if (persist) { await persist(data); saved.value = data }
      current.value = data
    } finally { writing.value = false }
  }

  async function execute<T>(action:Action, path:string, input?:unknown, options?:QueryOptions) {
    if (!current.value) throw Error('No workbook open')
    options?.signal?.throwIfAborted()
    if (writing.value && action !== 'get') throw Error('Save in progress')
    try {
      const body = input == null ? {} : JSON.parse(JSON.stringify(input))
      const { data, result } = request(current.value, action, path, options?.params, body)
      if (data !== current.value) {
        if (persist) {
          writing.value = true
          try { await persist(data); saved.value = data }
          finally { writing.value = false }
        }
        current.value = data
      }
      return { data: structuredClone(result) as T }
    } catch (error) { throw Error(message(error)) }
  }

  return { execute, replace, reset, current, dirty, writing, markSaved: (snapshot: WalletData) => { saved.value = snapshot } }
}
