<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { Pencil } from 'lucide-vue-next'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
import { languageNames } from '../i18n'
import { useWallet } from '../store'
import type { User } from '../types'
import CurrencySelect from './CurrencySelect.vue'
import LanguageSelect from './LanguageSelect.vue'

type ProfileValues = Pick<User, 'display_name' | 'base_currency' | 'language'> & { dark: boolean; hidden: boolean }

const { t } = useI18n()
const wallet = useWallet()
const busy = ref(false)
const savedProfile = computed<ProfileValues>(() => ({
  display_name: wallet.user!.display_name, base_currency: wallet.user!.base_currency,
  language: wallet.language, dark: wallet.dark, hidden: wallet.hidden,
}))
const edit = ref<{ original: ProfileValues; values: ProfileValues }>()
const profileError = shallowRef<unknown>()
const editProfileButton = ref<HTMLButtonElement>()
const nameInput = ref<HTMLInputElement>()
const profileBusy = computed(() => busy.value || wallet.savingProfile)
const currencyLabel = computed(() => wallet.currencyOptions.find(row => row.value === savedProfile.value.base_currency)?.label
  ?? savedProfile.value.base_currency)

const editingPassword = ref(false)
const editPasswordButton = ref<HTMLButtonElement>()
const currentPasswordInput = ref<HTMLInputElement>()
const password = reactive({ current_password: '', new_password: '' })
const passwordConfirmation = ref('')
const checkedPassword = ref(false)
const passwordError = shallowRef<unknown>()
const mismatchedPassword = computed(() => checkedPassword.value && password.new_password !== passwordConfirmation.value)

onMounted(wallet.loadCurrencies)

async function editProfile() {
  const original = savedProfile.value
  edit.value = { original, values: { ...original } }
  profileError.value = undefined
  await nextTick()
  nameInput.value?.focus()
}

function closeProfileEditor() {
  edit.value = undefined
  profileError.value = undefined
  nextTick(() => editProfileButton.value?.focus())
}

async function saveProfile() {
  if (!edit.value || profileBusy.value) return
  const { original, values } = edit.value
  const { display_name, base_currency, language, dark, hidden } = values
  busy.value = true
  profileError.value = undefined
  try {
    if (await wallet.saveProfile({ display_name, base_currency, language: language === original.language ? wallet.language : language })) {
      // Keep changes made from the header while the editor was open unless the draft changes that preference.
      if (dark !== original.dark) wallet.dark = dark
      if (hidden !== original.hidden) wallet.hidden = hidden
      closeProfileEditor()
      ElMessage.success(t('settings.profileSaved'))
    }
  } catch (err) { profileError.value = err }
  finally { busy.value = false }
}

async function editPassword() {
  editingPassword.value = true
  await nextTick()
  currentPasswordInput.value?.focus()
}

function closePasswordEditor() {
  editingPassword.value = false
  password.current_password = ''
  password.new_password = ''
  passwordConfirmation.value = ''
  checkedPassword.value = false
  passwordError.value = undefined
  nextTick(() => editPasswordButton.value?.focus())
}

async function savePassword() {
  if (!editingPassword.value || busy.value) return
  checkedPassword.value = true
  passwordError.value = undefined
  if (mismatchedPassword.value) return
  busy.value = true
  try {
    await service.password(password)
    closePasswordEditor()
    ElMessage.success(t('settings.passwordChanged'))
  } catch (err) { passwordError.value = err }
  finally { busy.value = false }
}
</script>

<template>
  <div class="settings-grid">
    <article class="panel">
      <div class="panel-heading">
        <h2>{{ t('settings.profile') }}</h2>
        <button v-if="!edit" ref="editProfileButton" type="button" class="button secondary compact" :disabled="profileBusy || editingPassword" @click="editProfile">
          <Pencil :size="15" aria-hidden="true" />{{ t('settings.editProfile') }}
        </button>
      </div>
      <form v-if="edit" class="data-form panel-form" @submit.prevent="saveProfile">
        <label>{{ t('common.displayName') }}
          <input ref="nameInput" v-model.trim="edit.values.display_name" :disabled="profileBusy" maxlength="120" required />
        </label>
        <div class="form-grid">
          <label>{{ t('settings.defaultCurrency') }}
            <CurrencySelect v-model="edit.values.base_currency" :label="t('settings.defaultCurrency')" :disabled="profileBusy" />
          </label>
          <label>{{ t('common.language') }}<LanguageSelect v-model="edit.values.language" :disabled="profileBusy" /></label>
        </div>
        <label class="check-label"><input v-model="edit.values.dark" type="checkbox" :disabled="profileBusy" />{{ t('settings.darkAppearance') }}</label>
        <label class="check-label"><input v-model="edit.values.hidden" type="checkbox" :disabled="profileBusy" />{{ t('settings.hideAmounts') }}</label>
        <p v-if="profileError" class="notice error" role="alert">{{ errorMessage(profileError) }}</p>
        <div class="inline-actions">
          <button class="button primary" :disabled="profileBusy">{{ t('settings.saveProfile') }}</button>
          <button type="button" class="button secondary" :disabled="profileBusy" @click="closeProfileEditor">{{ t('common.cancel') }}</button>
        </div>
      </form>
      <dl v-else class="profile-summary panel-form">
        <div><dt>{{ t('common.displayName') }}</dt><dd>{{ savedProfile.display_name }}</dd></div>
        <div><dt>{{ t('settings.defaultCurrency') }}</dt><dd>{{ currencyLabel }}</dd></div>
        <div><dt>{{ t('common.language') }}</dt><dd>{{ languageNames[savedProfile.language] }}</dd></div>
        <div><dt>{{ t('settings.darkAppearance') }}</dt><dd>{{ t(savedProfile.dark ? 'common.enabled' : 'common.disabled') }}</dd></div>
        <div><dt>{{ t('settings.hideAmounts') }}</dt><dd>{{ t(savedProfile.hidden ? 'common.enabled' : 'common.disabled') }}</dd></div>
      </dl>
    </article>

    <article class="panel password-panel">
      <div class="panel-heading">
        <h2>{{ t('common.password') }}</h2>
        <button v-if="!editingPassword" ref="editPasswordButton" type="button" class="button secondary compact" :disabled="busy || !!edit" @click="editPassword">
          <Pencil :size="15" aria-hidden="true" />{{ t('settings.changePassword') }}
        </button>
      </div>
      <form v-if="editingPassword" class="data-form panel-form" @submit.prevent="savePassword">
        <label>{{ t('settings.currentPassword') }}
          <input ref="currentPasswordInput" v-model="password.current_password" type="password" autocomplete="current-password"
            :placeholder="t('auth.passwordHint')" :disabled="busy" maxlength="128" required />
        </label>
        <label>{{ t('settings.newPassword') }}
          <input v-model="password.new_password" type="password" autocomplete="new-password"
            :placeholder="t('settings.newPasswordHint')" :disabled="busy" minlength="8" maxlength="128" required />
        </label>
        <label>{{ t('settings.confirmNewPassword') }}
          <input v-model="passwordConfirmation" type="password" autocomplete="new-password"
            :placeholder="t('settings.confirmNewPasswordHint')" :disabled="busy" maxlength="128" required
            :aria-invalid="mismatchedPassword" :aria-describedby="mismatchedPassword ? 'new-password-error' : undefined" />
        </label>
        <p v-if="mismatchedPassword" id="new-password-error" class="notice error" role="alert">{{ t('auth.passwordMismatch') }}</p>
        <p v-if="passwordError" class="notice error" role="alert">{{ errorMessage(passwordError) }}</p>
        <div class="inline-actions">
          <button class="button primary" :disabled="busy">{{ t('settings.updatePassword') }}</button>
          <button type="button" class="button secondary" :disabled="busy" @click="closePasswordEditor">{{ t('common.cancel') }}</button>
        </div>
      </form>
    </article>
  </div>
</template>

<style scoped>
.profile-summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.profile-summary > div:first-child { grid-column: 1 / -1; }
.profile-summary dt { color: var(--muted); font-size: 12px; }
.profile-summary dd { margin: 4px 0 0; font-weight: 650; overflow-wrap: anywhere; }
.password-panel .panel-heading:last-child { padding-bottom: 17px; }
</style>
