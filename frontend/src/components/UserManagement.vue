<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { Plus } from 'lucide-vue-next'
import { api, errorMessage } from '../api'
import { defaultLanguage, enumLabel } from '../i18n'
import { useWallet } from '../store'
import type { Role, User } from '../types'
import CurrencySelect from './CurrencySelect.vue'
import LanguageSelect from './LanguageSelect.vue'

interface LedgerGrant { ledger_id: number; role: Role }
interface LedgerOption { id: number; name: string; is_archived: boolean }

const { t } = useI18n()
const wallet = useWallet()
const roles: Role[] = ['OWNER', 'EDITOR', 'VIEWER']
const users = ref<User[]>([])
const ledgers = ref<LedgerOption[]>([])
const ledgersLoaded = ref(false)
const offset = ref(0)
const pageSize = 50
const hasNext = ref(false)
const loading = ref(false)
const busy = ref(false)
const pageError = shallowRef<unknown>()
const formError = shallowRef<unknown>()
const dialog = ref(false)
const editing = ref<User>()
const grants = ref<LedgerGrant[]>([])
const profile = reactive({ username: '', display_name: '', password: '', base_currency: 'CNY', language: defaultLanguage })
const confirmation = ref('')
const checkedPassword = ref(false)
const mismatchedPassword = computed(() => checkedPassword.value && profile.password !== confirmation.value)
const ledgerMap = computed(() => new Map(ledgers.value.map(row => [row.id, row])))
const availableLedgers = computed(() => ledgers.value.filter(row => !grants.value.some(grant => grant.ledger_id === row.id)))

function ledgerLabel(row: LedgerOption) {
  return row.is_archived ? `${row.name} · ${t('common.archived')}` : row.name
}

async function load() {
  loading.value = true
  pageError.value = undefined
  try {
    const [userResult, ledgerResult] = await Promise.all([
      api.get<User[]>('/users', { params: { offset: offset.value, limit: pageSize + 1 } }),
      ledgersLoaded.value ? undefined : api.get<LedgerOption[]>('/users/ledger-options'),
    ])
    users.value = userResult.data.slice(0, pageSize)
    hasNext.value = userResult.data.length > pageSize
    if (ledgerResult) {
      ledgers.value = ledgerResult.data
      ledgersLoaded.value = true
    }
  } catch (err) { pageError.value = err }
  finally { loading.value = false }
}
onMounted(load)
watch(offset, load)

function clearPasswords() {
  profile.password = ''; confirmation.value = ''; checkedPassword.value = false
}

async function open(user?: User) {
  pageError.value = undefined
  formError.value = undefined
  editing.value = user
  grants.value = []
  if (user) {
    busy.value = true
    try {
      const { data } = await api.get<{ ledger_access: LedgerGrant[] }>(`/users/${user.id}/ledger-access`)
      grants.value = data.ledger_access
    } catch (err) { pageError.value = err; return }
    finally { busy.value = false }
  } else {
    Object.assign(profile, { username: '', display_name: '', base_currency: wallet.user!.base_currency,
      language: wallet.language })
    clearPasswords()
  }
  dialog.value = true
}

function addGrant(ledgerId: number) {
  if (!grants.value.some(row => row.ledger_id === ledgerId)) {
    grants.value.push({ ledger_id: ledgerId, role: 'VIEWER' })
  }
}

async function save() {
  if (busy.value) return
  checkedPassword.value = true
  if (!editing.value && mismatchedPassword.value) return
  busy.value = true
  formError.value = undefined
  try {
    const payload = { ledger_access: grants.value }
    if (editing.value) await api.put(`/users/${editing.value.id}/ledger-access`, payload)
    else await api.post('/users', { ...profile, ...payload })
    dialog.value = false
    ElMessage.success(t(editing.value ? 'settings.accessSaved' : 'settings.userCreated'))
    await load()
  } catch (err) { formError.value = err }
  finally { busy.value = false }
}

async function setActive(user: User) {
  busy.value = true
  pageError.value = undefined
  try {
    await api.patch(`/users/${user.id}/active`, null, { params: { active: !user.is_active } })
    await load()
  } catch (err) { pageError.value = err }
  finally { busy.value = false }
}
</script>

<template>
  <article class="panel" :aria-busy="loading">
    <div class="panel-heading">
      <h2>{{ t('settings.workspaceUsers') }}</h2>
      <button class="button primary compact" :disabled="loading || busy || !ledgersLoaded" @click="open()">
        <Plus :size="17" />{{ t('settings.addUser') }}
      </button>
    </div>
    <div v-if="pageError" class="panel-form">
      <p class="notice error" role="alert">{{ errorMessage(pageError) }}</p>
      <button v-if="!ledgersLoaded || !users.length" class="button secondary compact" @click="load">{{ t('common.retry') }}</button>
    </div>
    <div class="table-wrap"><table>
      <thead><tr>
        <th>{{ t('common.name') }}</th><th>{{ t('common.username') }}</th><th>{{ t('settings.systemRole') }}</th>
        <th>{{ t('settings.status') }}</th><th>{{ t('common.actions') }}</th>
      </tr></thead>
      <tbody><tr v-for="row in users" :key="row.id">
        <td>{{ row.display_name }}</td><td>{{ row.username }}</td>
        <td>{{ t(row.is_admin ? 'settings.administratorRole' : 'settings.memberRole') }}</td>
        <td>{{ t(row.is_active ? 'settings.active' : 'common.disabled') }}</td>
        <td><div class="inline-actions">
          <button v-if="row.is_active" class="button subtle compact" :disabled="loading || busy" @click="open(row)">
            {{ t('settings.manageLedgerAccess') }}
          </button>
          <button v-if="row.id !== wallet.user?.id && (row.username !== 'admin' || !row.is_active)"
            class="button subtle compact" :disabled="loading || busy" @click="setActive(row)">
            {{ t(row.is_active ? 'settings.disable' : 'settings.enable') }}
          </button>
        </div></td>
      </tr></tbody>
    </table></div>
    <div v-if="offset || hasNext" class="pagination panel-form">
      <button class="button secondary compact" :disabled="!offset || loading || busy" @click="offset -= pageSize">{{ t('common.previous') }}</button>
      <button class="button secondary compact" :disabled="!hasNext || loading || busy" @click="offset += pageSize">{{ t('common.next') }}</button>
    </div>
  </article>

  <el-dialog v-model="dialog" :title="editing ? t('settings.editUserAccess', { name: editing.display_name }) : t('settings.addWorkspaceUser')"
    width="min(620px, 94vw)" :show-close="!busy" :close-on-click-modal="!busy" :close-on-press-escape="!busy" @closed="clearPasswords">
    <form class="data-form" @submit.prevent="save">
      <template v-if="!editing">
        <label>{{ t('common.username') }}<input v-model.trim="profile.username" :placeholder="t('auth.usernameHint')" required autocomplete="off" :disabled="busy" /></label>
        <label>{{ t('common.displayName') }}<input v-model.trim="profile.display_name" maxlength="120" required :disabled="busy" /></label>
        <div class="form-grid">
          <label>{{ t('common.password') }}<input v-model="profile.password" type="password" autocomplete="new-password" :placeholder="t('auth.passwordHint')" minlength="8" maxlength="128" required :disabled="busy" /></label>
          <label>{{ t('auth.confirmPassword') }}<input v-model="confirmation" type="password" autocomplete="new-password" maxlength="128" required :disabled="busy" :aria-invalid="mismatchedPassword" :aria-describedby="mismatchedPassword ? 'new-user-password-error' : undefined" /></label>
        </div>
        <p v-if="mismatchedPassword" id="new-user-password-error" class="notice error" role="alert">{{ t('auth.passwordMismatch') }}</p>
        <div class="form-grid">
          <label>{{ t('settings.userBaseCurrency') }}<CurrencySelect v-model="profile.base_currency" :label="t('settings.userBaseCurrency')" :disabled="busy" /></label>
          <label>{{ t('common.language') }}<LanguageSelect v-model="profile.language" :disabled="busy" /></label>
        </div>
      </template>

      <section class="data-form" aria-labelledby="ledger-access-heading">
        <h3 id="ledger-access-heading">{{ t('settings.ledgerAccess') }}</h3>
        <p class="muted">{{ t('settings.ledgerRolesHelp') }}</p>
        <p v-if="!grants.length" class="muted">{{ t('settings.noLedgerAccess') }}</p>
        <div v-for="(grant, index) in grants" :key="grant.ledger_id" class="form-grid">
          <strong>{{ ledgerMap.has(grant.ledger_id) ? ledgerLabel(ledgerMap.get(grant.ledger_id)!) : grant.ledger_id }}</strong>
          <div class="inline-actions">
            <el-select v-model="grant.role" :aria-label="t('ledgers.role')" :disabled="busy">
              <el-option v-for="role in roles" :key="role" :label="enumLabel(role)" :value="role" />
            </el-select>
            <button type="button" class="text-button danger" :disabled="busy" @click="grants.splice(index, 1)">{{ t('common.remove') }}</button>
          </div>
        </div>
        <el-select v-if="availableLedgers.length" :model-value="undefined" filterable :disabled="busy"
          :aria-label="t('settings.addLedgerAccess')" :placeholder="t('settings.addLedgerAccess')" @change="addGrant">
          <el-option v-for="ledger in availableLedgers" :key="ledger.id" :label="ledgerLabel(ledger)" :value="ledger.id" />
        </el-select>
      </section>
      <p v-if="formError" class="notice error" role="alert">{{ errorMessage(formError) }}</p>
      <div class="inline-actions">
        <button type="button" class="button secondary" :disabled="busy" @click="dialog = false">{{ t('common.cancel') }}</button>
        <button class="button primary" :disabled="busy">{{ t(editing ? 'settings.saveAccess' : 'settings.createUser') }}</button>
      </div>
    </form>
  </el-dialog>
</template>
