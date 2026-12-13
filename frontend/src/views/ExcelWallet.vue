<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { Download, FilePlus2, FileSpreadsheet, FolderOpen, Save, ShieldCheck, WalletCards, X } from 'lucide-vue-next'
import { session } from '../repositories/local'
import { confirm } from '../confirm'
import LanguageMenu from '../components/LanguageMenu.vue'
import Shell from '../components/Shell.vue'
import { useWallet } from '../store'
import { emptyWallet, message, type WalletData } from '../excel/model'
import { browserPicker, chooseWallet, saveExcel } from '../excel/save'
import { openIndexedWallet } from '../repositories/indexed'
import { encrypt, decrypt } from '../excel/encrypted'
import { openWorkbook, saveWorkbook } from '../excel/workbook'

const wallet = useWallet()
const { t } = useI18n()
const router = useRouter()
const { current, dirty, reset, writing, markSaved } = session
const epoch = ref(0)
const indexed = wallet.capabilities.indexed
let db: Awaited<ReturnType<typeof openIndexedWallet>> | undefined
const input = ref<HTMLInputElement>()
const busy = ref(false)
const error = ref('')
const name = ref('')
const handle = shallowRef<FileSystemFileHandle>()
const pendingDownload = shallowRef<{filename:string; snapshot:WalletData}>()
const unsaved = computed(() => dirty.value || wallet.pendingBalances || writing.value)
const locked = computed(() => busy.value || writing.value)
const dialog = ref<HTMLDialogElement>()
const password = ref('')
const repeat = ref('')
const unlocking = ref(false)
let original = false
let secret = ''
let encrypted = false
let suggestedName = ''
function ask(unlock: boolean) {
  unlocking.value = unlock
  password.value = repeat.value = ''
  return new Promise<string | null>(resolve => {
    const box = dialog.value!
    box.returnValue = ''
    box.onclose = () => {
      resolve(box.returnValue === 'ok' ? password.value : null)
      password.value = repeat.value = ''
    }
    box.showModal()
  })
}
function warn(event:BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true }
watch(unsaved, (value, _, cleanup) => {
  if (value) window.addEventListener('beforeunload', warn)
  cleanup(() => window.removeEventListener('beforeunload', warn))
})
function openSession(data:WalletData, title:string, isNew=false) {
  wallet.filePreferences.clear()
  pendingDownload.value = undefined
  handle.value = undefined
  name.value = indexed ? 'IndexedDB' : title
  epoch.value++
  reset(data, isNew && !indexed, db?.save)
}
onMounted(async () => {
  if (!indexed) return
  busy.value = true
  try {
    db = await openIndexedWallet()
    if (db.data) {
      openSession(db.data, '')
      await wallet.refreshLedgers()
    }
  } catch (err) {
    error.value = t('local.unavailable') + ' ' + message(err)
    db?.close()
    db = undefined
    reset()
  } finally { busy.value = false }
})
onBeforeUnmount(() => db?.close())

async function choose() {
  if (indexed) return input.value?.click()
  try {
    const chosen = await chooseWallet(input.value!)
    if (chosen) await start(chosen.file, chosen.handle)
  } catch (err) { error.value = message(err) }
}

async function start(file?: File, source?:FileSystemFileHandle) {
  if (locked.value) return
  busy.value = true
  error.value = ''
  try {
    if (indexed && !db) throw Error(t('local.unavailable'))
    const protectedFile = !!file && /\.wwx$/i.test(file.name)
    const pass = protectedFile ? await ask(true) : ''
    if (pass === null) return
    const data = file ? await openWorkbook(protectedFile ? await decrypt(file,pass) : file) : emptyWallet()
    if (db) await db.save(data)
    secret = indexed ? '' : pass
    encrypted = protectedFile
    const filename = file?.name || 'wealth-wallet.xlsx'
    suggestedName = file ? filename.replace(/\.(xlsx|wwx)$/i, '-wallet.$1') : filename
    await router.replace(data.ledgers.length ? '/' : '/ledgers')
    openSession(data, filename, !file)
    original = !!source
    handle.value = source
    await wallet.refreshLedgers()
  } catch (err) { error.value = message(err) }
  finally { busy.value = false }
}
function select(event:Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''
  if (file) start(file)
}
async function restore() {
  if (wallet.pendingBalances) return ElMessage.warning(t('excel.pending'))
  try { await confirm(t('local.replace')) } catch { return }
  input.value?.click()
}
async function close() {
  if (indexed || unsaved.value) {
    try { await confirm(t(indexed ? 'local.erase' : 'excel.discard'), t(indexed ? 'local.clear' : 'excel.close')) }
    catch { return }
  }
  try {
    busy.value = true
    if (db) await db.save()
    reset()
    secret = ''
    wallet.pendingBalances = false
    handle.value = undefined
    pendingDownload.value = undefined
    wallet.ledgers = []
    wallet.filePreferences.clear()
    await router.replace('/')
  } catch (err) { ElMessage.error(message(err)) }
  finally { busy.value = false }
}
function confirmDownload() {
  const copy = pendingDownload.value
  if (!copy) return
  name.value = copy.filename
  markSaved(copy.snapshot)
  pendingDownload.value = undefined
}

async function save(action: 'save' | 'copy' | 'download' | 'encrypt' = 'save') {
  if (wallet.pendingBalances) return ElMessage.warning(t('excel.pending'))
  const snapshot = current.value
  if (!snapshot || locked.value) return
  busy.value = true
  try {
    if (action === 'save' && original && handle.value && !encrypted) {
      try { await confirm(t('local.overwrite')) } catch { return }
    }
    const protect = action === 'encrypt' || (action !== 'download' && encrypted)
    const pass = action === 'encrypt' ? await ask(false) : secret
    if (pass === null) return
    if (encrypted && !protect) {
      try { await confirm(t('local.plain')) } catch { return }
    }
    const filename = (suggestedName || 'wealth-wallet.xlsx').replace(/\.(xlsx|wwx)$/i, protect ? '.wwx' : '.xlsx')
    const result = await saveExcel({
      name: filename,
      target: action === 'save' ? handle.value : undefined,
      pick: action === 'download' ? undefined : browserPicker(protect),
      encode: async () => {
        const bytes = await saveWorkbook(snapshot, wallet.language)
        return protect ? encrypt(bytes, pass) : bytes
      },
    })
    if (result.kind === 'cancelled') return
    if (action !== 'download' && !indexed) {
      original = false
      secret = pass
      encrypted = protect
      pendingDownload.value = undefined
      handle.value = result.kind === 'written' ? result.target : undefined
      suggestedName = result.kind === 'written' ? result.target.name : result.filename
      if (result.kind !== 'written') {
        pendingDownload.value = {filename:result.filename,snapshot}
        return
      }
      name.value = suggestedName
      markSaved(snapshot)
    }
    ElMessage.success(t(result.kind === 'written' ? 'excel.saved' : 'excel.downloaded'))
  } catch (err) { ElMessage.error(message(err)) }
  finally { busy.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="key-dialog">
    <form method="dialog" class="auth-form" @submit.prevent="dialog?.close('ok')">
      <h2>{{ t(unlocking ? 'local.unlock' : 'local.encrypt') }}</h2>
      <p>{{ t('local.notice') }}</p>
      <label>{{ t('local.password') }}<input v-model="password" type="password" autofocus required minlength="8" autocomplete="off" /></label>
      <label v-if="!unlocking">{{ t('local.repeat') }}<input v-model="repeat" type="password" required autocomplete="off" /></label>
      <button class="button primary" :disabled="password.length < 8 || !unlocking && password !== repeat" type="submit">{{ t(unlocking ? 'local.unlock' : 'local.encrypt') }}</button>
      <button class="button secondary" type="button" @click="dialog?.close()">{{ t('common.cancel') }}</button>
    </form>
  </dialog>
  <input ref="input" type="file" accept=".xlsx,.wwx" hidden @change="select" />
  <main v-if="!current" class="auth-layout">
    <section class="auth-feature">
      <div class="brand"><span class="brand-mark"><WalletCards :size="23" /></span>{{ t('common.appName') }}</div>
      <div class="auth-pitch">
        <div class="auth-graphic" aria-hidden="true"><span class="ring one"></span><span class="ring two"></span><span class="ring three"></span>
          <div class="auth-graphic-icon"><FileSpreadsheet :size="52" :stroke-width="1.4" /></div>
        </div>
        <h1>{{ t('excel.title') }}</h1>
        <p>{{ t('auth.description') }}</p>
      </div>
      <div class="auth-footer"><ShieldCheck :size="17" />{{ t('excel.privacy') }}</div>
    </section>
    <section class="auth-entry">
      <LanguageMenu v-model="wallet.guestLanguage" class="login-language" />
      <div class="mobile-brand brand"><span class="brand-mark"><WalletCards :size="22" /></span>{{ t('common.appName') }}</div>
      <div class="auth-form">
        <h2>{{ t('excel.heading') }}</h2>
        <p>{{ t('excel.description') }}</p>
        <p v-if="indexed" class="notice warning">{{ t('local.warning') }}</p>
        <button class="button primary auth-submit" :disabled="busy" @click="choose"><FolderOpen :size="18" />{{ t('excel.open') }}</button>
        <button class="button secondary auth-submit" :disabled="busy" @click="start()"><FilePlus2 :size="18" />{{ t('excel.create') }}</button>
        <p v-if="error" class="notice error" role="alert">{{ error }}</p>
        <small class="muted">{{ t('excel.note') }}</small>
      </div>
    </section>
  </main>
  <Shell v-else>
    <template #file>
      <div class="file-actions">
        <span class="filename" :title="name">{{ name }}</span>
        <small v-if="unsaved" role="status">{{ t('excel.dirty') }}</small>
        <button v-if="!indexed" class="button primary compact" :disabled="locked" @click="save()"><Save :size="15" />{{ t('common.save') }}</button>
        <button v-if="!indexed" class="button secondary compact" :disabled="locked" @click="save('copy')">{{ t('excel.saveAs') }}</button>
        <button v-if="indexed" class="button secondary compact" :disabled="locked" @click="restore">{{ t('local.restore') }}</button>
        <button class="button secondary compact" :disabled="locked" @click="save('encrypt')">{{ t('local.encrypt') }}</button>
        <button class="icon-button" :title="t('excel.download')" :aria-label="t('excel.download')" :disabled="locked" @click="save('download')"><Download :size="17" /></button>
        <button class="icon-button" :title="t(indexed ? 'local.clear' : 'excel.close')" :aria-label="t(indexed ? 'local.clear' : 'excel.close')" :disabled="locked" @click="close"><X :size="17" /></button>
      </div>
    </template>
    <div v-if="pendingDownload" class="notice warning download-notice" role="status">
      <span>{{ t('excel.writeBlocked', { filename: pendingDownload.filename }) }}</span>
      <button class="button secondary compact" :disabled="busy" @click="confirmDownload">{{ t('excel.confirmDownload') }}</button>
    </div>
    <p v-if="indexed" class="notice warning">{{ t('local.warning') }}</p>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <div :inert="busy" style="display:contents"><RouterView :key="$route.path + epoch" /></div>
  </Shell>
</template>

<style scoped>
.key-dialog { background:var(--bg); color:inherit; border:1px solid var(--accent); border-radius:16px; max-width:95vw; padding:26px; }
.key-dialog::backdrop { background:#0009; }
.key-dialog form, .key-dialog label { display:grid; gap:14px; }

.file-actions { display: flex; flex-wrap:wrap; gap: 8px; align-items: center; min-width: 0; flex: 1; justify-content: center; }
.filename { color: var(--muted); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.file-actions small { color: var(--accent); white-space: nowrap; }
.file-actions button { flex-shrink: 0; }
.download-notice { align-items: center; flex-wrap: wrap; overflow-wrap: anywhere; }
@media (max-width: 940px) {
  .file-actions { justify-content: flex-end; flex-wrap: wrap; }
  .filename { flex: 1 1 60px; margin-right: auto; }
}
</style>
