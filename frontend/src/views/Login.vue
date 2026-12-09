<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, defineAsyncComponent, reactive, ref, shallowRef } from 'vue'
import { ArrowRight, Layers3, ShieldCheck, WalletCards } from 'lucide-vue-next'
import { api, errorMessage } from '../api'
import { languageNames } from '../i18n'
import { useWallet } from '../store'
import type { User } from '../types'

const CurrencySelect = defineAsyncComponent(() => import('../components/CurrencySelect.vue'))
const emit = defineEmits<{authenticated: []}>()
const { t } = useI18n()
const wallet = useWallet()
const form = reactive({ username: '', password: '', display_name: '', base_currency: wallet.defaultCurrency, setup_token: '' })
const busy = ref(false)
const failure = shallowRef<unknown>()
const error = computed(() => failure.value ? errorMessage(failure.value) : '')
const registering = ref(false)
const creating = computed(() => !wallet.initialized || registering.value)
async function submit() {
  failure.value = undefined
  busy.value = true
  try {
    const credentials = { username: form.username, password: form.password }
    const profile = { ...credentials, display_name: form.display_name, base_currency: form.base_currency, language: wallet.language }
    const request = !wallet.initialized ? { ...profile, setup_token: form.setup_token } : registering.value ? profile : credentials
    const endpoint = !wallet.initialized ? '/auth/setup' : registering.value ? '/auth/register' : '/auth/login'
    wallet.user = (await api.post<User>(endpoint, request)).data
    wallet.initialized = true
    emit('authenticated')
  } catch (err) { failure.value = err }
  finally { busy.value = false }
}
</script>

<template>
  <main class="auth-layout">
    <section class="auth-feature">
      <div class="brand"><span class="brand-mark"><WalletCards :size="23" /></span><span>{{ t('common.appName') }}</span></div>
      <div class="auth-pitch">
        <div class="auth-graphic" aria-hidden="true"><span class="ring one"></span><span class="ring two"></span><span class="ring three"></span><div class="auth-graphic-icon"><Layers3 :size="56" :stroke-width="1.35" /></div></div>
        <h1>{{ t('auth.heading') }}</h1>
        <p>{{ t('auth.description') }}</p>
      </div>
      <div class="auth-footer"><ShieldCheck :size="17" />{{ t('auth.tagline') }}</div>
    </section>
    <section class="auth-entry">
      <select v-model="wallet.guestLanguage" class="filter-input language-switch" :aria-label="t('common.language')" :disabled="busy">
        <option v-for="(name, code) in languageNames" :key="code" :value="code" :lang="code">{{ name }}</option>
      </select>
      <div class="mobile-brand brand"><span class="brand-mark"><WalletCards :size="22" /></span>{{ t('common.appName') }}</div>
      <form class="auth-form" @submit.prevent="submit">
        <h2>{{ !wallet.initialized ? t('auth.setupTitle') : registering ? t('auth.createAccount') : t('auth.welcomeBack') }}</h2>
        <p>{{ !wallet.initialized ? t('auth.setupDescription') : registering ? t('auth.registerDescription') : t('auth.signInDescription') }}</p>
        <label>{{ t('common.username') }}<input v-model.trim="form.username" autocomplete="username" required pattern="[a-zA-Z0-9_.\-]{3,64}" :placeholder="t('auth.usernameHint')" /></label>
        <label v-if="creating">{{ t('common.displayName') }}<input v-model.trim="form.display_name" autocomplete="name" required maxlength="120" /></label>
        <label>{{ t('common.password') }}<input v-model="form.password" type="password" :autocomplete="creating ? 'new-password' : 'current-password'" :minlength="creating ? 10 : 1" required maxlength="128" :placeholder="creating ? t('auth.passwordHint') : ''" /></label>
        <label v-if="creating">{{ t('auth.defaultCurrency') }}<CurrencySelect v-model="form.base_currency" :label="t('auth.defaultCurrency')" :disabled="busy" /></label>
        <label v-if="!wallet.initialized && wallet.setupTokenRequired">{{ t('auth.setupToken') }}<input v-model="form.setup_token" type="password" autocomplete="off" required /></label>
        <p v-if="error" class="notice error" role="alert">{{ error }}</p>
        <button class="button primary auth-submit" :disabled="busy">{{ !wallet.initialized ? t('auth.createWorkspace') : registering ? t('auth.register') : t('auth.signIn') }}<ArrowRight :size="18" /></button>
        <button v-if="wallet.initialized && wallet.canRegister" class="text-button" type="button" @click="registering = !registering; failure = undefined">{{ registering ? t('auth.backToSignIn') : t('auth.createAccount') }}</button>
      </form>
    </section>
  </main>
</template>
