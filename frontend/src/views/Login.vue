<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, reactive, ref, shallowRef } from 'vue'
import { ArrowRight, Layers3, ShieldCheck, WalletCards } from 'lucide-vue-next'
import { errorMessage } from '../api'
import { walletService as service } from '../services/wallet'
import LanguageMenu from '../components/LanguageMenu.vue'
import { useWallet } from '../store'
import type { User } from '../types'

const emit = defineEmits<{authenticated: []}>()
const { t } = useI18n()
const wallet = useWallet()
const form = reactive({ username: '', password: '' })
const busy = ref(false)
const failure = shallowRef<unknown>()
const error = computed(() => failure.value ? errorMessage(failure.value) : '')

async function submit() {
  if (busy.value) return
  failure.value = undefined
  busy.value = true
  try {
    wallet.user = (await service.login<User>(form)).data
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
      <LanguageMenu v-model="wallet.guestLanguage" class="login-language" :disabled="busy" />
      <div class="mobile-brand brand"><span class="brand-mark"><WalletCards :size="22" /></span>{{ t('common.appName') }}</div>
      <form class="auth-form" @submit.prevent="submit">
        <h2>{{ t('auth.welcomeBack') }}</h2>
        <p>{{ t('auth.signInDescription') }}</p>
        <label>{{ t('common.username') }}<input v-model.trim="form.username" autocomplete="username" required pattern="[a-zA-Z0-9_.\-]{3,64}" :placeholder="t('auth.usernameHint')" /></label>
        <label>{{ t('common.password') }}<input v-model="form.password" type="password" autocomplete="current-password" required maxlength="128" :placeholder="t('auth.passwordHint')" /></label>
        <p v-if="error" class="notice error" role="alert">{{ error }}</p>
        <button class="button primary auth-submit" :disabled="busy">{{ t('auth.signIn') }}<ArrowRight :size="18" /></button>
      </form>
    </section>
  </main>
</template>
