<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Bookmark, ChevronLeft, ChevronRight, Trash2 } from 'lucide-vue-next'
import { useWallet } from '../store'

const props = defineProps<{ templates: readonly { name: string }[]; activeName: string }>()
defineEmits<{ select: [name: string]; remove: [name: string] }>()

const { t } = useI18n()
const wallet = useWallet()
const minWidth = 176
const maxWidth = 400
const defaultWidth = 256
const layout = ref<HTMLElement>()
const layoutWidth = ref(0)
const preferredWidth = ref(defaultWidth)
const collapsed = ref(false)
const search = ref('')
const widthLimit = computed(() => layoutWidth.value
  ? Math.max(minWidth, Math.min(maxWidth, Math.floor(layoutWidth.value * 0.42))) : maxWidth)
const panelWidth = computed(() => Math.min(preferredWidth.value, widthLimit.value))
const storageKey = computed(() => wallet.user ? `wealth-analytics-template-sidebar:${wallet.user.id}` : '')
const toggleLabel = computed(() => t(collapsed.value ? 'analytics.expandTemplateList' : 'analytics.collapseTemplateList'))
const visibleTemplates = computed(() => {
  const term = search.value.trim().toLowerCase()
  return props.templates.filter(template => template.name.toLowerCase().includes(term))
})
let observer: ResizeObserver | undefined
let drag: { pointerId: number; x: number; width: number; controller: AbortController } | undefined

watch(storageKey, key => {
  search.value = ''
  preferredWidth.value = defaultWidth
  collapsed.value = false
  try {
    const saved = key ? JSON.parse(localStorage.getItem(key) || 'null') : null
    if (typeof saved?.width === 'number' && Number.isFinite(saved.width)) {
      preferredWidth.value = Math.min(maxWidth, Math.max(minWidth, saved.width))
    }
    collapsed.value = saved?.collapsed === true
  } catch { /* Use the default layout when the preference cannot be read. */ }
}, { immediate: true })

watch(() => props.templates.length, count => {
  if (!count) search.value = ''
})

onMounted(() => {
  if (!layout.value) return
  layoutWidth.value = layout.value.clientWidth
  observer = new ResizeObserver(([entry]) => { layoutWidth.value = entry.contentRect.width })
  observer.observe(layout.value)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  drag?.controller.abort()
})

function savePreference() {
  try {
    if (storageKey.value) localStorage.setItem(storageKey.value, JSON.stringify({
      collapsed: collapsed.value, width: preferredWidth.value,
    }))
  } catch { /* Keep the preference for the current visit. */ }
}

function toggle() {
  collapsed.value = !collapsed.value
  savePreference()
}

function resize(width: number) {
  preferredWidth.value = Math.round(Math.max(minWidth, Math.min(widthLimit.value, width)))
}

function startDrag(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return
  const handle = event.currentTarget as HTMLElement
  handle.focus({ preventScroll: true })
  drag?.controller.abort()
  const controller = new AbortController()
  drag = { pointerId: event.pointerId, x: event.clientX, width: panelWidth.value, controller }
  const options = { capture: true, signal: controller.signal }
  window.addEventListener('pointermove', moveDrag, options)
  window.addEventListener('pointerup', endDrag, options)
  window.addEventListener('pointercancel', endDrag, options)
  window.addEventListener('blur', finishDrag, options)
}

function moveDrag(event: PointerEvent) {
  if (drag?.pointerId !== event.pointerId) return
  if (!event.buttons) finishDrag()
  else resize(drag.width + event.clientX - drag.x)
}

function endDrag(event: PointerEvent) {
  if (drag?.pointerId === event.pointerId) finishDrag()
}

function finishDrag() {
  drag?.controller.abort()
  drag = undefined
  savePreference()
}

function resizeWithKeyboard(event: KeyboardEvent) {
  switch (event.key) {
    case 'ArrowLeft': resize(panelWidth.value - 16); break
    case 'ArrowRight': resize(panelWidth.value + 16); break
    case 'Home': resize(minWidth); break
    case 'End': resize(widthLimit.value); break
    default: return
  }
  event.preventDefault()
  savePreference()
}
</script>

<template>
  <div ref="layout" class="template-workspace" :class="{ 'is-collapsed': collapsed }"
    :style="{ '--template-width': `${panelWidth}px` }">
    <aside id="analytics-template-sidebar" class="template-sidebar" :aria-label="t('analytics.templateList')">
      <div class="template-sidebar-pane">
        <header class="template-heading">
          <h2>{{ t('analytics.templateList') }}</h2>
          <Bookmark v-if="collapsed" class="template-heading-icon" :size="17" aria-hidden="true" />
          <button type="button" class="icon-button template-toggle" :aria-label="toggleLabel" :title="toggleLabel"
            :aria-expanded="!collapsed" aria-controls="analytics-template-list" @click="toggle">
            <component :is="collapsed ? ChevronRight : ChevronLeft" :size="16" aria-hidden="true" />
          </button>
        </header>
        <div v-show="!collapsed" id="analytics-template-list" class="template-list">
          <input v-if="templates.length" v-model="search" type="search"
            :aria-label="t('analytics.searchTemplates')" :placeholder="t('analytics.searchTemplates')" />
          <ul v-if="visibleTemplates.length" class="template-items">
            <li v-for="template in visibleTemplates" :key="template.name" class="template-row">
              <button type="button" class="template-item" :aria-current="template.name === activeName ? 'true' : undefined"
                @click="$emit('select', template.name)">
                <Bookmark :size="15" aria-hidden="true" /><span>{{ template.name }}</span>
              </button>
              <button type="button" class="icon-button template-delete"
                :aria-label="t('analytics.deleteTemplate', { name: template.name })"
                :title="t('analytics.deleteTemplate', { name: template.name })" @click="$emit('remove', template.name)">
                <Trash2 :size="15" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <p v-else class="template-list-empty" role="status">{{ t(templates.length ? 'analytics.noMatchingTemplates' : 'analytics.noTemplates') }}</p>
        </div>
        <div v-if="!collapsed" class="template-divider" role="separator" tabindex="0" aria-orientation="vertical"
          :aria-label="t('analytics.resizeTemplateList')" aria-controls="analytics-template-sidebar"
          :aria-valuemin="minWidth" :aria-valuemax="widthLimit" :aria-valuenow="panelWidth"
          :title="t('analytics.resizeTemplateList')" @pointerdown.prevent="startDrag" @keydown="resizeWithKeyboard"></div>
      </div>
    </aside>
    <div class="template-workspace-content"><slot /></div>
  </div>
</template>

<style scoped>
.template-workspace {
  --template-viewport: calc(100dvh - var(--workspace-topbar-height, 66px));
  display: grid; grid-template-columns: var(--template-width) minmax(0, 1fr); min-height: var(--template-viewport);
}
.template-workspace.is-collapsed { grid-template-columns: 44px minmax(0, 1fr); }
.template-sidebar { min-width: 0; border-inline-end: 1px solid var(--border); background: var(--surface); }
.template-sidebar-pane { position: sticky; top: 0; display: flex; flex-direction: column; height: var(--template-viewport); }
.template-workspace-content { min-width: 0; padding: 14px 22px 24px; }
.template-heading { display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 6px 12px; }
.template-heading h2 { font-size: 14px; }
.template-heading-icon { color: var(--muted); }
.is-collapsed .template-heading { justify-content: center; }
.is-collapsed .template-heading h2 { display: none; }
.template-toggle {
  position: absolute; inset-inline-end: -10px; top: 50%; z-index: 3; transform: translateY(-50%);
  width: 20px; height: 38px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-alt);
}
.template-list { display: flex; flex: 1; flex-direction: column; gap: 8px; min-height: 0; padding: 0 9px 10px; }
.template-list input { flex: none; width: 100%; min-height: 30px; padding-block: 4px; }
.template-items { overflow: auto; display: grid; gap: 2px; margin: 0; padding: 2px; list-style: none; }
.template-row { display: flex; align-items: center; gap: 2px; min-width: 0; }
.template-item {
  display: flex; align-items: center; flex: 1; gap: 8px; min-width: 0; padding: 6px 8px;
  border: 0; border-radius: 7px; color: var(--text); background: transparent; text-align: start;
}
.template-item span { min-width: 0; overflow-wrap: anywhere; }
.template-item:hover, .template-item[aria-current="true"] { color: var(--accent); background: var(--accent-soft); }
.template-item:focus-visible { outline-offset: -2px; }
.template-delete { width: 32px; height: 32px; }
.template-delete:hover, .template-delete:focus-visible { color: var(--danger); background: var(--error-bg); }
.template-delete:focus-visible { outline-offset: -2px; }
.template-list-empty { padding: 8px 3px; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.template-divider {
  position: absolute; inset: 0 -5px 0 auto; z-index: 2; width: 10px;
  display: grid; place-items: center; cursor: col-resize; touch-action: none;
}
.template-divider::before { content: ''; width: 2px; height: 100%; }
.template-divider:hover::before, .template-divider:focus-visible::before { background: var(--accent); }
@media (max-width: 900px) {
  .template-workspace, .template-workspace.is-collapsed { grid-template-columns: minmax(0, 1fr); align-content: start; }
  .template-sidebar { border-inline-end: 0; border-bottom: 1px solid var(--border); }
  .template-sidebar-pane { position: relative; height: auto; }
  .template-workspace-content { padding: 12px 14px 24px; }
  .template-heading, .is-collapsed .template-heading { justify-content: space-between; }
  .template-heading-icon { display: none; }
  .template-toggle { position: static; transform: none; width: 32px; height: 32px; border: 0; background: transparent; }
  .template-items { max-height: 200px; }
  .template-divider { display: none; }
  .is-collapsed .template-heading h2 { display: block; }
}
</style>
