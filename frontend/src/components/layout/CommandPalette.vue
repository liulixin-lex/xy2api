<template>
  <Teleport to="body">
    <Transition
      name="modal"
      @before-leave="layerHooks.onBeforeLeave"
      @after-leave="afterLeave"
      @leave-cancelled="layerHooks.onLeaveCancelled"
    >
      <div
        v-if="open"
        ref="rootRef"
        class="modal-overlay cp-overlay"
        :class="phone ? 'modal-overlay--sheet' : 'items-start pt-[12vh]'"
        :style="{ zIndex: layer.zIndex.value }"
        :data-metric="shellMetric || undefined"
        data-test="command-palette"
        @mousedown.self="closePalette"
      >
        <div
          ref="panelRef"
          class="modal-content cp-panel"
          :class="phone ? 'modal-content--sheet' : 'max-w-xl'"
          role="dialog"
          aria-modal="true"
          :aria-label="t('commandPalette.title')"
        >
          <!-- A phone: the bottom sheet every sheet is (theme/phone.css); its grab closes it, or pull it down -->
          <UiSheetGrab v-if="phone" :sheet="panelRef" :enabled="open" @close="closePalette" />
          <div class="cp-input">
            <Icon name="search" size="md" class="cp-input__ic" />
            <input
              ref="inputRef"
              v-model="query"
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded="true"
              :aria-controls="listboxId"
              :aria-activedescendant="activeOptionId"
              :placeholder="t('commandPalette.placeholder')"
              class="cp-input__in"
              autocomplete="off"
              spellcheck="false"
              data-test="command-palette-input"
              @keydown="onKeydown"
            />
            <kbd class="kbd">Esc</kbd>
          </div>

          <ul
            v-if="results.length"
            :id="listboxId"
            ref="listRef"
            role="listbox"
            :aria-label="t('commandPalette.results')"
            class="cp-list"
          >
            <li
              v-for="(entry, index) in results"
              :id="`${listboxId}-${index}`"
              :key="entry.path"
              role="option"
              :aria-selected="index === activeIndex"
              class="cp-item"
              :class="{ 'is-active': index === activeIndex }"
              data-test="command-palette-option"
              @mousemove="activeIndex = index"
              @click="go(entry)"
            >
              <span class="cp-item__label">
                <span v-if="entry.section" class="cp-item__section">{{ entry.section }} / </span>{{ entry.label }}
              </span>
              <span v-if="entry.path === currentPath" class="cp-item__meta">
                {{ t('commandPalette.current') }}
              </span>
            </li>
          </ul>
          <p v-else :id="listboxId" role="status" class="cp-empty">
            {{ t('commandPalette.empty') }}
          </p>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useLayerRootClass, ROOT_LAYER_OPEN } from '@/utils/rootClass'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import Icon from '@/components/icons/Icon.vue'
import UiSheetGrab from '@/components/ui/UiSheetGrab.vue'
import { usePhoneShell } from './phoneShell'
import { searchEntries, useCommandPalette, type CommandEntry } from '@/composables/useCommandPalette'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { useCurrentShellMetric } from '@/composables/useShellMetric'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { open, entries, closePalette, togglePalette } = useCommandPalette()
/** The palette in <body> is a layer above the page (theme/phone.css: the tab bar steps aside until it has faded out) */
const layerHooks = useLayerRootClass(ROOT_LAYER_OPEN, () => open.value)
/** The page's metric: the scrim and the glass take its light (mounted on body, away from the page's own) */
const shellMetric = useCurrentShellMetric()
/** A phone (≤820px): the palette rises from the bottom edge as the shell's sheet; its field still takes focus first */
const phone = usePhoneShell()

const listboxId = 'command-palette-listbox'
const query = ref('')
const activeIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
let previousFocus: HTMLElement | null = null
const rootRef = ref<HTMLElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)
// A modal layer of the overlay stack: the page is inert below it. The input keeps its own Tab / Escape handling.
const layer = useOverlayLayer(() => open.value, { root: rootRef, initialFocus: () => inputRef.value, onEscape: () => closePalette() })

const currentPath = computed(() => route.path)
const results = computed(() => searchEntries(entries.value, query.value))
const activeOptionId = computed(() => (results.value.length ? `${listboxId}-${activeIndex.value}` : undefined))

watch(query, () => {
  activeIndex.value = 0
})

watch(open, async (isOpen) => {
  if (!isOpen) return
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  query.value = ''
  activeIndex.value = 0
  await nextTick()
  inputRef.value?.focus()
})

watch(activeIndex, async (index) => {
  await nextTick()
  const option = listRef.value?.querySelector<HTMLElement>(`#${listboxId}-${index}`)
  option?.scrollIntoView?.({ block: 'nearest' })
})

function restoreFocus() {
  if (previousFocus?.isConnected) previousFocus.focus()
  previousFocus = null
}

function afterLeave() {
  layerHooks.onAfterLeave()
  restoreFocus()
}

function go(entry: CommandEntry) {
  closePalette()
  if (entry.path !== route.path) void router.push(entry.path)
}

function move(delta: number) {
  const count = results.value.length
  if (!count) return
  activeIndex.value = (activeIndex.value + delta + count) % count
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      move(1)
      break
    case 'ArrowUp':
      event.preventDefault()
      move(-1)
      break
    case 'Home':
    case 'End':
      // 输入框里有文字时保留光标跳转的原生行为
      if (query.value) return
      event.preventDefault()
      activeIndex.value = event.key === 'Home' ? 0 : Math.max(0, results.value.length - 1)
      break
    case 'Enter': {
      event.preventDefault()
      const entry = results.value[activeIndex.value]
      if (entry) go(entry)
      break
    }
    case 'Escape':
      event.preventDefault()
      event.stopPropagation()
      closePalette()
      break
    case 'Tab':
      // 面板里只有一个可聚焦元素，Tab 用来在结果间移动
      event.preventDefault()
      move(event.shiftKey ? -1 : 1)
      break
  }
}

// 其他弹窗打开时不抢快捷键，避免叠在确认框、编辑框上面
function otherDialogOpen() {
  return Array.from(document.querySelectorAll('[aria-modal="true"]')).some(
    (el) => !el.closest('[data-test="command-palette"]')
  )
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
  if (!open.value && otherDialogOpen()) return
  event.preventDefault()
  togglePalette()
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown)
})

// The frame stays mounted across pages (App.vue): a page change made any other way (Back, a link behind it) puts the
// palette away, as remounting the frame used to.
watch(
  () => route.path,
  () => closePalette()
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
  // 打开状态是模块级的，卸载时收起，免得新页面带着未聚焦的面板出现
  closePalette()
})
</script>

<style scoped>
/* ⌘K (round 11): an acrylic sheet (C3: the overlays' frost, theme/fx-optics.css; solid with reduced transparency) with
   a fine edge, a light line along the top and one soft shadow over the neutral scrim (no lens); results write their whole
   name (no ellipsis). */
.cp-overlay {
  background: var(--scrim);
}
.cp-panel {
  position: relative;
  overflow: hidden;
  border-radius: var(--r-dialog);
  background: var(--acrylic-pop-bg, var(--surface-elevated));
  -webkit-backdrop-filter: var(--acrylic-pop-filter, none);
  backdrop-filter: var(--acrylic-pop-filter, none);
  box-shadow: 0 0 0 1px var(--acrylic-line, var(--line-strong)), var(--drawer-shadow), var(--acrylic-glint, 0 0 #0000);
}
.cp-input {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 52px;
  padding: 0 16px;
  border-bottom: 1px solid var(--line);
}
.cp-input__ic {
  flex: none;
  color: var(--ink-3);
}
.cp-input__in {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  outline: none;
  background: transparent;
  font-size: 15px;
  color: var(--ink-1);
}
.cp-input__in::placeholder {
  color: var(--ink-placeholder);
}
.cp-list {
  max-height: min(60vh, 420px);
  overflow-y: auto;
  padding: 6px;
}
/* A phone: the bottom sheet's list, 48px rows for a finger, above the home indicator */
@media (max-width: 820px) {
  .cp-list {
    max-height: min(56dvh, 420px);
    overscroll-behavior: contain;
  }
  .cp-item {
    min-height: 48px;
    font-size: 15px;
  }
}
.cp-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 38px;
  padding: 6px 10px;
  border-radius: var(--r-nest);
  font-size: var(--fs-ui);
  color: var(--ink-1);
  cursor: pointer;
}
.cp-item.is-active {
  background: var(--surface-hover);
  box-shadow: inset 2px 0 0 var(--accent);
}
.cp-item__label {
  min-width: 0;
  overflow-wrap: anywhere;
}
.cp-item__section {
  color: var(--ink-3);
}
.cp-item__meta {
  flex: none;
  font-size: var(--fs-micro);
  color: var(--ink-3);
}
.cp-empty {
  padding: 32px 16px;
  text-align: center;
  font-size: var(--fs-ui);
  color: var(--ink-3);
}
</style>
