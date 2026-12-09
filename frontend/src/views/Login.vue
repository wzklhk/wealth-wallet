<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { ArrowRight, Layers3, ShieldCheck, WalletCards } from 'lucide-vue-next'
import { api, errorMessage } from '../api'
import { useWallet } from '../store'
import type { User } from '../types'

const emit = defineEmits<{authenticated: []}>()
const wallet = useWallet()
const form = reactive({ username: '', password: '', display_name: '', base_currency: wallet.defaultCurrency, setup_token: '' })
const busy = ref(false)
const error = ref('')
const registering = ref(false)
const creating = computed(() => !wallet.initialized || registering.value)
async function submit() {
  error.value = ''
  busy.value = true
  try {
    const credentials = { username: form.username, password: form.password }
    const profile = { ...credentials, display_name: form.display_name, base_currency: form.base_currency, language: wallet.language }
    const request = !wallet.initialized ? { ...profile, setup_token: form.setup_token } : registering.value ? profile : credentials
    const endpoint = !wallet.initialized ? '/auth/setup' : registering.value ? '/auth/register' : '/auth/login'
    wallet.user = (await api.post<User>(endpoint, request)).data
    wallet.initialized = true
    emit('authenticated')
  } catch (err) { error.value = errorMessage(err) }
  finally { busy.value = false }
}
</script>

<template>
  <main class="auth-layout">
    <section class="auth-feature">
      <div class="brand"><span class="brand-mark"><WalletCards :size="23" /></span><span>Wealth Wallet</span></div>
      <div class="auth-pitch">
        <div class="auth-graphic" aria-hidden="true"><span class="ring one"></span><span class="ring two"></span><span class="ring three"></span><div class="auth-graphic-icon"><Layers3 :size="56" :stroke-width="1.35" /></div></div>
        <h1>{{ wallet.tr('Your wealth, in view.', '让财富一目了然。') }}</h1>
        <p>{{ wallet.tr('Track balances across ledgers and currencies, one snapshot at a time.', '用余额快照记录资产和负债，统一查看不同账本和币种的变化。') }}</p>
      </div>
      <div class="auth-footer"><ShieldCheck :size="17" />{{ wallet.tr('Local-first wealth management', '本地优先的财富管理') }}</div>
    </section>
    <section class="auth-entry">
      <button class="button subtle language-switch" @click="wallet.language = wallet.english ? 'zh-CN' : 'en'">{{ wallet.english ? '简体中文' : 'English' }}</button>
      <div class="mobile-brand brand"><span class="brand-mark"><WalletCards :size="22" /></span>Wealth Wallet</div>
      <form class="auth-form" @submit.prevent="submit">
        <h2>{{ !wallet.initialized ? wallet.tr('Set up Wealth Wallet', '设置 Wealth Wallet') : registering ? wallet.tr('Create an account','创建账户') : wallet.tr('Welcome back', '欢迎回来') }}</h2>
        <p>{{ !wallet.initialized ? wallet.tr('Create the first administrator for this workspace.', '创建此工作区的首位管理员。') : registering ? wallet.tr('Set your display name and default currency.','设置显示名称和默认币种。') : wallet.tr('Sign in to your workspace.', '登录后查看你的账本。') }}</p>
        <label>{{ wallet.tr('Username', '用户名') }}<input v-model.trim="form.username" autocomplete="username" required pattern="[a-zA-Z0-9_.\-]{3,64}" placeholder="e.g. alex" /></label>
        <label v-if="creating">{{ wallet.tr('Display name', '显示名称') }}<input v-model.trim="form.display_name" autocomplete="name" required maxlength="120" /></label>
        <label>{{ wallet.tr('Password', '密码') }}<input v-model="form.password" type="password" :autocomplete="creating ? 'new-password' : 'current-password'" :minlength="creating ? 10 : 1" required maxlength="128" :placeholder="creating ? wallet.tr('At least 10 characters','至少 10 个字符') : ''" /></label>
        <label v-if="creating">{{ wallet.tr('Base currency','默认统计币种') }}<input v-model.trim="form.base_currency" class="currency-input" required pattern="[A-Za-z]{3}" maxlength="3" /></label>
        <label v-if="!wallet.initialized && wallet.setupTokenRequired">{{ wallet.tr('Setup token','初始化令牌') }}<input v-model="form.setup_token" type="password" autocomplete="off" required /></label>
        <p v-if="error" class="notice error" role="alert">{{ error }}</p>
        <button class="button primary auth-submit" :disabled="busy">{{ !wallet.initialized ? wallet.tr('Create workspace','创建工作区') : registering ? wallet.tr('Register','注册') : wallet.tr('Sign in','登录') }}<ArrowRight :size="18" /></button>
        <button v-if="wallet.initialized && wallet.canRegister" class="text-button" type="button" @click="registering = !registering; error = ''">{{ registering ? wallet.tr('Back to sign in','返回登录') : wallet.tr('Create an account','创建账户') }}</button>
      </form>
    </section>
  </main>
</template>
