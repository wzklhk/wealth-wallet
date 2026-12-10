<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { languageNames } from '../i18n'
import type { Language } from '../types'

defineProps<{ disabled?: boolean }>()
const language = defineModel<Language>({ required: true })
const { t } = useI18n()
</script>

<template>
  <el-select v-model="language" fit-input-width :aria-label="t('common.language')" :disabled="disabled">
    <el-option v-for="(name, code) in languageNames" :key="code" :label="name" :value="code">
      <span :lang="code">{{ name }}</span>
    </el-option>
  </el-select>
</template>
