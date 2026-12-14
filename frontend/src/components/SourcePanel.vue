<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { source, sourceKey } from '../config/capabilities'
import { native, origin, probeServer } from '../platform/native'
import { pending } from '../repositories/android'
import { session } from '../repositories/local'
import { useWallet } from '../store'
import { errorMessage } from '../api'
const { t }=useI18n()
const wallet=useWallet()
const mode=ref(source.mode)
const server=ref(source.server)
const status=ref('')
const busy=ref(false)
async function apply(save:boolean) {
  if (busy.value) return
  const next={mode:mode.value,server:server.value.trim()}
  busy.value=true
  status.value=''
  try {
    if (next.mode==='local') next.server=source.server
    if (next.mode==='remote') {
      next.server=origin(next.server)
      await probeServer(next.server)
    } else await native.read()
    status.value=t('mobile.connected')
    if (!save) return
    if (pending || session.writing.value || wallet.pendingBalances || session.dirty.value)
      throw Error(t('mobile.pending'))
    if (!window.confirm(t('mobile.confirm'))) return
    localStorage.setItem(sourceKey,JSON.stringify(next))
    history.replaceState(null,'','/#/')
    location.reload()
  } catch(err) {status.value=errorMessage(err)}
  finally {busy.value=false}
}
</script>
<template>
  <details class="panel source">
    <summary>{{ t('mobile.source') }} · {{ source.mode==='local'?'SQLite':source.server }}</summary>
    <fieldset class="data-form" :disabled="busy">
      <select v-model="mode" @change="status=''"><option value="local">Local · SQLite</option><option value="remote">Remote · HTTPS</option></select>
      <label v-if="mode==='remote'">Server URL<input v-model="server" type="url" placeholder="https://wallet.example.org" @input="status=''" /></label>
      <div class="inline-actions">
        <button class="button secondary" @click="apply(false)">{{ t('mobile.test') }}</button>
        <button class="button primary" @click="apply(true)">{{ t('common.save') }}</button>
      </div>
      <output>{{ status }}</output>
    </fieldset>
  </details>
</template>
<style scoped>
.source { margin: 12px; overflow-wrap:anywhere }
fieldset { min-width:0; border:0; padding:12px 0 0 }
</style>
