<template>
  <div
    ref="containerRef"
    class="filter-menu relative"
    :class="compact ? 'min-w-[6.5rem] sm:min-w-[7.25rem]' : 'min-w-[150px] sm:min-w-[160px]'"
  >
    <button
      ref="triggerRef"
      type="button"
      class="select-trigger flex cursor-pointer list-none items-center justify-between gap-1.5 text-left"
      :class="[
        isOpen ? 'select-trigger-open' : '',
        compact ? 'fms-compact' : 'h-[42px]',
      ]"
      :aria-expanded="isOpen"
      aria-haspopup="listbox"
      :aria-label="label"
      @click="toggleOpen"
    >
      <span class="select-value whitespace-nowrap">
        {{ t('channelMonitorV2.filters.labelValue', { label, value: selectionLabel }) }}
      </span>
      <span class="select-icon fms-icon shrink-0 transition-transform" :class="isOpen ? 'rotate-180' : ''">
        <Icon name="chevronDown" size="sm" />
      </span>
    </button>

    <Teleport to="body">
      <Transition name="select-dropdown">
        <div
          v-if="isOpen"
          ref="dropdownRef"
          class="select-dropdown-portal dropdown filter-dropdown"
          :class="[instanceId]"
          :style="dropdownStyle"
          role="listbox"
          aria-multiselectable="true"
          @click.stop
          @mousedown.stop
        >
          <button
            type="button"
            class="dropdown-item select-option select-option-group fms-opt fms-opt--all"
            @click="clear"
          >
            <span>{{ allLabel }}</span>
            <Icon v-if="modelValue.length === 0" name="check" size="sm" class="fms-check" />
          </button>

          <button
            v-for="option in options"
            :key="option.value"
            type="button"
            role="option"
            class="dropdown-item select-option fms-opt"
            :class="modelValue.includes(option.value) ? 'select-option-selected' : ''"
            :aria-selected="modelValue.includes(option.value)"
            @click="toggle(option.value)"
          >
            <span class="flex min-w-0 flex-1 items-center gap-2">
              <span
                class="checkbox fms-box"
                :class="{ 'is-on': modelValue.includes(option.value) }"
              >
                <Icon v-if="modelValue.includes(option.value)" name="check" size="xs" />
              </span>
              <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">{{ option.label }}</span>
            </span>
            <small v-if="option.count != null" class="fms-count num">{{ formatCount(option.count) }}</small>
          </button>
          <p v-if="options.length === 0" class="fms-empty">{{ t('channelMonitorV2.filters.empty') }}</p>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import type { CSSProperties } from 'vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { useI18n } from 'vue-i18n'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Icon from '@/components/icons/Icon.vue'
import { monitorIntlLocale } from '@/features/channel-monitor-v2/monitorFormat'

interface FilterOption {
  value: string
  label: string
  count?: number
}

const props = withDefaults(
  defineProps<{
    label: string
    allLabel: string
    modelValue: string[]
    /** Options for this picker (parent may cascade by platform). */
    options: FilterOption[]
    /** Compact trigger for single-row toolbars. */
    compact?: boolean
  }>(),
  { compact: false },
)
const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>()
const { t, locale } = useI18n()

const containerRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const dropdownRef = ref<HTMLElement | null>(null)
const isOpen = ref(false)
const instanceId = `filter-select-${Math.random().toString(36).slice(2, 9)}`

const selectionLabel = computed(() => {
  if (props.modelValue.length === 0) return props.allLabel
  if (props.modelValue.length === 1) {
    return props.options.find((item) => item.value === props.modelValue[0])?.label || props.modelValue[0]
  }
  return t('channelMonitorV2.filters.selectedCount', { count: props.modelValue.length })
})

/**
 * Where the list sits (round 18, G6): measured, then placed under the trigger, or over it when the room below is short
 * and the room above is larger; shifted left to stay 8px inside the window (never only clamped at its left edge, which
 * squeezed the list against the right edge); as tall as the room on its side allows, scrolling inside past that.
 */
const placement = ref<{ left: number; top: number; minWidth: number; maxWidth: number; maxHeight: number | null; placed: boolean }>({
  left: 0,
  top: 0,
  minWidth: 200,
  maxWidth: 0,
  maxHeight: null,
  placed: false,
})

const dropdownStyle = computed<CSSProperties>(() => {
  const p = placement.value
  return {
    position: 'fixed' as const,
    left: `${p.left}px`,
    top: `${p.top}px`,
    minWidth: `${p.minWidth}px`,
    maxWidth: p.maxWidth ? `${p.maxWidth}px` : undefined,
    maxHeight: p.maxHeight != null ? `${p.maxHeight}px` : undefined,
    visibility: p.placed ? undefined : 'hidden',
    zIndex: String(menuLayer.zIndex.value ?? 100000020),
  }
})

function clear() {
  emit('update:modelValue', [])
  // Stay open so users can re-select without reopening.
}

function toggle(value: string) {
  const selected = new Set(props.modelValue)
  if (selected.has(value)) selected.delete(value)
  else selected.add(value)
  emit('update:modelValue', [...selected])
  // Stay open on toggle (multi-select).
}

function toggleOpen() {
  if (isOpen.value) close()
  else open()
}

function open() {
  placement.value = { ...placement.value, placed: false }
  isOpen.value = true
  void nextTick(() => positionDropdown())
}

function close() {
  isOpen.value = false
}

// A sub-layer of the overlay stack (design spec 0.2): while open, Escape closes it before the layer or page
// below, re-renders below keep their hands off its focus, and a dialog opening above closes it.
const menuLayer = useOverlayLayer(isOpen, { root: dropdownRef, modal: false, floor: 100000020, onEscape: close })

/** The list's natural height (its CSS cap, min(50vh, 360px)), before any room-based cap of ours. */
const CSS_MAX_HEIGHT = () => Math.min(window.innerHeight * 0.5, 360)

function positionDropdown() {
  const trigger = triggerRef.value
  const dropdown = dropdownRef.value
  if (!trigger || !dropdown) return
  const rect = trigger.getBoundingClientRect()
  const pad = 8
  const gap = 4
  const vw = window.innerWidth
  const vh = window.innerHeight
  const maxWidth = Math.max(0, vw - pad * 2)
  const minWidth = Math.min(Math.max(200, rect.width), maxWidth)
  // Measure at the widths it may take; its full height is its scroll height, whatever cap it has now.
  dropdown.style.minWidth = `${minWidth}px`
  dropdown.style.maxWidth = `${maxWidth}px`
  const width = dropdown.offsetWidth
  const height = Math.min(dropdown.scrollHeight, CSS_MAX_HEIGHT())
  const roomBelow = vh - pad - (rect.bottom + gap)
  const roomAbove = rect.top - gap - pad
  const below = height <= roomBelow || roomBelow >= roomAbove
  const maxHeight = Math.max(0, Math.floor(below ? roomBelow : roomAbove))
  const shown = Math.min(height, maxHeight)
  placement.value = {
    left: Math.round(Math.min(Math.max(pad, rect.left), Math.max(pad, vw - pad - width))),
    top: Math.round(below ? rect.bottom + gap : rect.top - gap - shown),
    minWidth,
    maxWidth,
    maxHeight: height > maxHeight ? maxHeight : null,
    placed: true,
  }
}

function formatCount(value: number) {
  return Intl.NumberFormat(locale.value || monitorIntlLocale(), {
    notation: value >= 10000 ? 'compact' : 'standard',
  }).format(value)
}

function onDocumentMouseDown(event: MouseEvent) {
  if (!isOpen.value) return
  const target = event.target as Node | null
  if (!target) return
  if (containerRef.value?.contains(target)) return
  if (dropdownRef.value?.contains(target)) return
  close()
}


function onWindowChange(event?: Event) {
  // the list's own scrolling moves nothing
  if (event?.type === 'scroll' && event.target instanceof Node && dropdownRef.value?.contains(event.target)) return
  if (isOpen.value) positionDropdown()
}

// The options can change while the list is open (the platform cascade): place it again for its new height.
watch(
  () => props.options.length,
  () => {
    if (isOpen.value) void nextTick(positionDropdown)
  },
)

watch(isOpen, async (open) => {
  if (open) {
    await nextTick()
    positionDropdown()
    document.addEventListener('mousedown', onDocumentMouseDown)
    window.addEventListener('resize', onWindowChange)
    window.addEventListener('scroll', onWindowChange, true)
  } else {
    document.removeEventListener('mousedown', onDocumentMouseDown)
    window.removeEventListener('resize', onWindowChange)
    window.removeEventListener('scroll', onWindowChange, true)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown)
  window.removeEventListener('resize', onWindowChange)
  window.removeEventListener('scroll', onWindowChange, true)
})
</script>

<style scoped>
/* The filter trigger as the redesign's control: 2px corner, the line ink, the focus ring; its list on the popover
   material, a checked option marked by its box alone (spec 12.6-5). */
.select-trigger {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--r-ctl);
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  color: var(--ink-1);
  cursor: pointer;
  font-size: var(--fs-ui);
  transition: box-shadow var(--motion-fast) var(--ease-out), background-color var(--motion-fast) var(--ease-out);
}
.select-trigger:hover {
  background: var(--surface-hover);
}
.select-trigger:focus-visible,
.select-trigger-open {
  outline: none;
  box-shadow: inset 0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft);
}
.fms-compact {
  height: 32px;
  padding: 0 10px;
  font-size: var(--fs-small);
}
.fms-icon {
  color: var(--ink-3);
}
.filter-menu summary::-webkit-details-marker {
  display: none;
}
.filter-dropdown {
  width: max-content;
  min-width: 200px;
  max-height: min(50vh, 360px);
  overflow-y: auto;
  padding: 4px;
  border-radius: var(--r-float);
  background: var(--surface-elevated);
  box-shadow: var(--shadow-dropdown, var(--drawer-shadow));
}
.fms-opt {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 34px;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-1);
  font-size: var(--fs-ui);
  text-align: left;
}
.fms-opt:hover,
.fms-opt:focus-visible {
  background: var(--surface-hover);
  outline: none;
}
.fms-opt--all {
  margin-bottom: 4px;
  border-radius: var(--r-ctl) var(--r-ctl) 0 0;
  box-shadow: inset 0 -1px 0 var(--line);
  font-weight: var(--fw-medium);
}
.fms-check {
  color: var(--accent);
}
.fms-box {
  display: inline-flex;
  width: 16px;
  height: 16px;
  align-items: center;
  justify-content: center;
  border-radius: var(--r-ctl);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  color: var(--on-accent);
}
.fms-box.is-on {
  background: var(--accent);
  box-shadow: none;
}
.fms-count {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.fms-empty {
  margin: 0;
  padding: 12px 16px;
  color: var(--ink-3);
  font-size: var(--fs-small);
  text-align: center;
}
.dropdown-item {
  cursor: pointer;
}
.checkbox {
  flex: none;
}
@media (pointer: coarse) {
  .fms-opt {
    min-height: 40px;
  }
}
@media (max-width: 640px) {
  .filter-menu {
    min-width: 100%;
  }
}
</style>
