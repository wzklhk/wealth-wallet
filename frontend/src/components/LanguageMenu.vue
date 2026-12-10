<script setup lang="ts">
import { ElDropdown, ElDropdownItem, ElDropdownMenu } from 'element-plus'
import 'element-plus/es/components/dropdown/style/css'
import { Check, Languages } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { languageNames, supportedLanguage } from '../i18n'
import type { Language } from '../types'

defineProps<{ disabled?: boolean }>()
const language = defineModel<Language>({ required: true })
const { t } = useI18n()

function selectLanguage(command: unknown) {
  const selected = supportedLanguage(command)
  if (selected) language.value = selected
}
</script>

<template>
  <ElDropdown trigger="click" placement="bottom-end" :disabled="disabled" @command="selectLanguage">
    <button type="button" class="icon-button" :title="t('common.language')" :aria-label="t('common.language')" :disabled="disabled">
      <Languages :size="19" aria-hidden="true" />
    </button>
    <template #dropdown>
      <ElDropdownMenu>
        <ElDropdownItem v-for="(name, code) in languageNames" :key="code" :command="code" :aria-current="code === language ? 'true' : undefined">
          <span :lang="code">{{ name }}</span>
          <Check v-if="code === language" class="language-check" :size="15" aria-hidden="true" />
        </ElDropdownItem>
      </ElDropdownMenu>
    </template>
  </ElDropdown>
</template>

<style scoped>
.language-check { margin-inline-start: 8px; }
</style>
