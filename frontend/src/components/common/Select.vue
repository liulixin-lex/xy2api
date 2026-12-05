<template>
  <div class="relative" :class="{ 'select-grow': size === 'sm' && grow }" ref="containerRef">
    <button
      ref="triggerRef"
      type="button"
      @click="toggle"
      :disabled="disabled"
      :aria-expanded="isOpen"
      :aria-haspopup="true"
      :id="id"
      :aria-label="ariaLabel ?? 'Select option'"
      :aria-describedby="ariaDescribedby"
      :class="[
        'select-trigger',
        isOpen && 'select-trigger-open',
        error && 'select-trigger-error',
        disabled && 'select-trigger-disabled',
        size === 'sm' && 'select-trigger--sm',
        size === 'sm' && hasValue && 'select-trigger--filled'
      ]"
      @keydown.down.prevent="onTriggerKeyDown"
      @keydown.up.prevent="onTriggerKeyDown"
    >
      <span class="select-value">
        <slot name="selected" :option="selectedOption">
          {{ selectedLabel }}
        </slot>
      </span>
      <span
        v-if="clearable && hasValue && !disabled"
        class="select-clear"
        role="button"
        tabindex="-1"
        aria-label="Clear selection"
        @click.stop="clearSelection"
        @mousedown.stop
        @keydown.enter.stop.prevent="clearSelection"
      >
        <Icon name="x" size="sm" />
      </span>
      <span class="select-icon">
        <Icon
          name="chevronDown"
          :size="size === 'sm' ? 'sm' : 'md'"
          :class="['transition-transform duration-200', isOpen && 'rotate-180']"
        />
      </span>
    </button>

    <!-- Teleport dropdown to body to escape stacking context -->
    <Teleport to="body">
      <!-- A phone: the list is the shell's bottom sheet over its mist (theme/phone.css); a tap on the mist closes it -->
      <div
        v-if="isOpen && phone"
        class="m-pop-scrim is-on"
        :style="{ zIndex: menuLayer.zIndex.value }"
        aria-hidden="true"
        @click.stop="isOpen = false"
        @wheel.prevent
        @touchmove.prevent
      ></div>
      <Transition
        name="select-dropdown"
        @before-leave="layerHooks.onBeforeLeave"
        @after-leave="layerHooks.onAfterLeave"
        @leave-cancelled="layerHooks.onLeaveCancelled"
      >
        <div
          v-if="isOpen"
          ref="dropdownRef"
          class="select-dropdown-portal xy-glass-pop"
          :class="[instanceId, size === 'sm' && 'select-dropdown-portal--sm', phone && 'select-sheet']"
          :style="dropdownStyle"
          :role="phone ? 'dialog' : 'listbox'"
          :aria-modal="phone ? 'true' : undefined"
          :aria-label="phone ? (ariaLabel ?? placeholderText) : undefined"
          tabindex="-1"
          @click.stop
          @mousedown.stop
          @keydown="onDropdownKeyDown"
        >
          <UiSheetGrab v-if="phone" :sheet="dropdownRef" :enabled="isOpen" @close="isOpen = false" />
          <!-- Search input -->
          <div v-if="isSearchable" class="select-search">
            <Icon name="search" size="sm" class="select-search-icon" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="text"
              :placeholder="searchPlaceholderText"
              :aria-label="searchPlaceholderText"
              class="select-search-input"
              @click.stop
            />
          </div>

          <!-- Options list (a phone: the list inside the sheet) -->
          <div class="select-options" ref="optionsListRef" :role="phone ? 'listbox' : undefined">
            <div
              v-for="(option, index) in filteredOptions"
              :key="`${typeof getOptionValue(option)}:${String(getOptionValue(option) ?? '')}`"
              role="option"
              :aria-selected="isSelected(option)"
              :aria-disabled="isOptionDisabled(option)"
              @click.stop="!isOptionDisabled(option) && selectOption(option)"
              @mouseenter="handleOptionMouseEnter(option, index)"
              :class="[
                'select-option',
                isGroupHeaderOption(option) && 'select-option-group',
                isSelected(option) && 'select-option-selected',
                isOptionDisabled(option) && !isGroupHeaderOption(option) && 'select-option-disabled',
                focusedIndex === index && !isGroupHeaderOption(option) && 'select-option-focused'
              ]"
            >
              <slot name="option" :option="option" :selected="isSelected(option)">
                <Icon
                  v-if="option._creatable"
                  name="search"
                  size="sm"
                  class="select-option-icon flex-shrink-0"
                />
                <span
                  class="select-option-label"
                  :class="option._creatable && 'select-option-label--create'"
                  @mouseenter="size === 'sm' && titleIfCut($event)"
                >{{ getOptionLabel(option) }}</span>
                <!-- Round 18 (G7): the check's place is kept on every option, so choosing one moves no text -->
                <span class="select-option-check-slot" aria-hidden="true">
                  <Icon
                    v-if="isSelected(option)"
                    name="check"
                    size="sm"
                    class="select-option-check"
                    :stroke-width="2"
                  />
                </span>
              </slot>
            </div>

            <!-- Empty state -->
            <div v-if="filteredOptions.length === 0" class="select-empty">
              {{ props.loading ? t('common.loading') : emptyTextDisplay }}
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useLayerRootClass, ROOT_LAYER_OPEN } from '@/utils/rootClass'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import UiSheetGrab from '@/components/ui/UiSheetGrab.vue'
import { usePhoneShell } from '@/components/layout/phoneShell'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { trapTab } from '@/utils/overlayStack'

const { t } = useI18n()

// Instance ID for unique click-outside detection
const instanceId = `select-${Math.random().toString(36).substring(2, 9)}`

export interface SelectOption {
  value: string | number | boolean | null
  label: string
  disabled?: boolean
  [key: string]: unknown
}

interface Props {
  modelValue: string | number | boolean | null | undefined
  options: SelectOption[] | Array<Record<string, unknown>>
  placeholder?: string
  disabled?: boolean
  error?: boolean
  searchable?: boolean | 'auto'
  searchPlaceholder?: string
  emptyText?: string
  valueKey?: string
  labelKey?: string
  creatable?: boolean
  creatablePrefix?: string
  clearable?: boolean
  id?: string
  ariaLabel?: string
  ariaDescribedby?: string
  /** 远程搜索模式：输入不在本地过滤 options，而是防抖后 emit('search', query)，由父组件请求数据更新 options */
  remote?: boolean
  /** 远程搜索模式下的加载态：options 为空时下拉显示 loading 文案 */
  loading?: boolean
  /** 下拉面板与触发框同宽，选项里的长文字换行，不再按内容撑宽 */
  matchTriggerWidth?: boolean
  /**
   * md (default): the form control. sm: the dense toolbars' control (spec 12.6), 32px high (40px below 1024px) on the
   * control colours, the placeholder in the secondary text colour until a value is chosen; its panel is at least as
   * wide as the trigger and 168px, at most 320px wide and high, with 34px options (a long one wraps). A long chosen
   * value wraps inside the trigger, which then grows taller: never cut, never an ellipsis.
   */
  size?: 'md' | 'sm'
  /**
   * sm: the trigger takes the width its chosen value needs, from --select-min up to --select-max (set on the
   * component; default 0 and 240px), and wraps the value only past that. For a toolbar whose row has room to give.
   */
  grow?: boolean
}

interface Emits {
  (e: 'update:modelValue', value: string | number | boolean | null): void
  (e: 'change', value: string | number | boolean | null, option: SelectOption | null): void
  (e: 'search', query: string): void
}

const props = withDefaults(defineProps<Props>(), {
  disabled: false,
  error: false,
  searchable: 'auto',
  creatable: false,
  creatablePrefix: '',
  clearable: false,
  valueKey: 'value',
  labelKey: 'label',
  remote: false,
  loading: false,
  matchTriggerWidth: false,
  size: 'md',
  grow: false
})

const emit = defineEmits<Emits>()

const isOpen = ref(false)
const searchQuery = ref('')
const focusedIndex = ref(-1)
const containerRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const searchInputRef = ref<HTMLInputElement | null>(null)
const dropdownRef = ref<HTMLElement | null>(null)
const optionsListRef = ref<HTMLElement | null>(null)
const dropdownPosition = ref<'bottom' | 'top'>('bottom')
const triggerRect = ref<DOMRect | null>(null)
const dropdownViewportPadding = 8
const dropdownMinimumWidth = 200
const SM_MIN_WIDTH = 168
const SM_MAX_WIDTH = 320
const DROPDOWN_Z = 100000020

/** A phone (≤820px): the list rises from the bottom edge as the shell's sheet, a modal layer (the search, the options
 *  and the choice work as they do on the desktop) */
const phone = usePhoneShell()
/** On a phone the open list is a sheet in <body>, a layer above the page (theme/phone.css: the tab bar steps aside
 *  until it has faded out) */
const layerHooks = useLayerRootClass(ROOT_LAYER_OPEN, () => isOpen.value && !!phone.value)

// The open menu is a sub-layer of whatever it was opened from (page, dialog, drawer, board): while open it owns
// Escape and keeps focus even when the layer below re-renders (overlayStack). On a phone it is a modal sheet: what it
// was opened from is inert under it (and stays open), Tab stays inside, and focus comes back to the trigger.
const menuLayer = useOverlayLayer(isOpen, {
  root: dropdownRef,
  modal: () => phone.value,
  covers: false,
  floor: DROPDOWN_Z,
  initialFocus: () => (isSearchable.value ? searchInputRef.value : dropdownRef.value),
  onEscape: () => {
    isOpen.value = false
    triggerRef.value?.focus()
  },
  onCovered: () => { isOpen.value = false },
  opener: () => (phone.value ? triggerRef.value : null),
  returnFocus: () => (phone.value ? triggerRef.value : null)
})

// i18n placeholders
const placeholderText = computed(() => props.placeholder ?? t('common.selectOption'))
const searchPlaceholderText = computed(() => props.searchPlaceholder ?? t('common.searchPlaceholder'))
const emptyTextDisplay = computed(() => props.emptyText ?? t('common.noOptionsFound'))

// 远程搜索的防抖间隔（对齐 OpenAIFastPolicyUserSelector 的 300ms 惯例）。
const REMOTE_SEARCH_DEBOUNCE_MS = 300
let remoteSearchTimer: ReturnType<typeof setTimeout> | null = null

const isSearchable = computed(() => {
  // 远程搜索模式始终显示搜索框（选项只是服务端结果的一页）。
  if (props.remote) return true
  if (props.searchable === 'auto') return props.options.length > 5
  return props.searchable
})

// Computed style for teleported dropdown
const dropdownStyle = computed(() => {
  // A phone: the sheet's place is the stylesheet's (the bottom edge)
  if (phone.value) return { zIndex: String(menuLayer.zIndex.value ?? DROPDOWN_Z) }
  if (!triggerRect.value) return {}

  const rect = triggerRect.value
  const viewportRight = Math.max(dropdownViewportPadding, window.innerWidth - dropdownViewportPadding)
  const left = Math.min(
    Math.max(dropdownViewportPadding, rect.left),
    viewportRight
  )
  const sm = props.size === 'sm'
  const availableWidth = Math.max(0, viewportRight - left)
  const maxWidth = sm ? Math.min(SM_MAX_WIDTH, availableWidth) : availableWidth
  const preferredMinWidth = Math.max(sm ? SM_MIN_WIDTH : dropdownMinimumWidth, rect.width)
  const minWidth = Math.min(preferredMinWidth, maxWidth)
  const style: Record<string, string> = {
    position: 'fixed',
    left: `${left}px`,
    minWidth: `${minWidth}px`,
    maxWidth: `${maxWidth}px`,
    zIndex: String(menuLayer.zIndex.value ?? DROPDOWN_Z)
  }
  if (props.matchTriggerWidth) style.width = `${minWidth}px`

  if (dropdownPosition.value === 'top') {
    style.bottom = `${window.innerHeight - rect.top + 4}px`
  } else {
    style.top = `${rect.bottom + 4}px`
  }

  return style
})

const getOptionValue = (option: any): any => {
  if (typeof option === 'object' && option !== null) {
    return option[props.valueKey]
  }
  return option
}

const getOptionLabel = (option: any): string => {
  if (typeof option === 'object' && option !== null) {
    return String(option[props.labelKey] ?? '')
  }
  return String(option ?? '')
}

const isOptionDisabled = (option: any): boolean => {
  if (typeof option === 'object' && option !== null) {
    return !!option.disabled
  }
  return false
}

const isGroupHeaderOption = (option: any): boolean => {
  if (typeof option === 'object' && option !== null) {
    return option.kind === 'group'
  }
  return false
}

const selectedOption = computed(() => {
  return props.options.find((opt) => getOptionValue(opt) === props.modelValue) || null
})

const selectedLabel = computed(() => {
  if (selectedOption.value) {
    return getOptionLabel(selectedOption.value)
  }
  // In creatable mode, show the raw value if no matching option
  if (props.creatable && props.modelValue) {
    return String(props.modelValue)
  }
  return placeholderText.value
})

const hasValue = computed(
  () => props.modelValue !== null && props.modelValue !== undefined && props.modelValue !== ''
)

const filteredOptions = computed(() => {
  let opts = props.options as any[]
  // 远程搜索模式不在本地过滤（选项即服务端搜索结果的一页）。
  if (isSearchable.value && searchQuery.value && !props.remote) {
    const query = searchQuery.value.toLowerCase()
    opts = opts.filter((opt) => {
      // Match label
      if (getOptionLabel(opt).toLowerCase().includes(query)) return true
      // Also match description if present
      if (opt.description && String(opt.description).toLowerCase().includes(query)) return true
      return false
    })
    // In creatable mode, prepend a fuzzy search option, unless an option already has exactly that value (picking
    // either gives the same value, so the list would show it twice)
    const trimmed = searchQuery.value.trim()
    if (props.creatable && trimmed && !opts.some((opt) => getOptionValue(opt) === trimmed)) {
      const prefix = props.creatablePrefix || t('common.search')
      opts = [{ [props.valueKey]: trimmed, [props.labelKey]: `${prefix} "${trimmed}"`, _creatable: true }, ...opts]
    }
  }
  return opts
})

const isSelected = (option: any): boolean => {
  return getOptionValue(option) === props.modelValue
}

const findNextEnabledIndex = (startIndex: number): number => {
  const opts = filteredOptions.value
  if (opts.length === 0) return -1
  for (let offset = 0; offset < opts.length; offset++) {
    const idx = (startIndex + offset) % opts.length
    if (!isOptionDisabled(opts[idx])) return idx
  }
  return -1
}

const findPrevEnabledIndex = (startIndex: number): number => {
  const opts = filteredOptions.value
  if (opts.length === 0) return -1
  for (let offset = 0; offset < opts.length; offset++) {
    const idx = (startIndex - offset + opts.length) % opts.length
    if (!isOptionDisabled(opts[idx])) return idx
  }
  return -1
}

// A new search query highlights the first match. New options for the same query (the owner refreshed them, e.g.
// a board polling while the menu is open) keep the highlighted option when it is still there.
let highlightQuery = ''
watch(filteredOptions, (next, previous) => {
  if (!isOpen.value) return
  const sameQuery = highlightQuery === searchQuery.value
  highlightQuery = searchQuery.value
  const current = sameQuery ? previous?.[focusedIndex.value] : undefined
  const kept = current === undefined ? -1 : next.findIndex((option) => getOptionValue(option) === getOptionValue(current))
  focusedIndex.value = kept >= 0 && !isOptionDisabled(next[kept]) ? kept : findNextEnabledIndex(0)
  if (focusedIndex.value >= 0) scrollToFocused()
})

/**
 * sm: an option whose text runs past its row (a long unbroken one) carries its whole text as a native title. The shared
 * tip is drawn under this panel (its layer is far above the tip's), so it could not show here.
 */
const titleIfCut = (event: MouseEvent) => {
  const label = event.currentTarget as HTMLElement
  label.title = label.scrollWidth > label.clientWidth ? (label.textContent ?? '').trim() : ''
}

const handleOptionMouseEnter = (option: any, index: number) => {
  if (isOptionDisabled(option) || isGroupHeaderOption(option)) return
  focusedIndex.value = index
}

// Update trigger rect periodically while open to follow scroll/resize
const updateTriggerRect = () => {
  if (containerRef.value) {
    triggerRect.value = containerRef.value.getBoundingClientRect()
  }
}
// A scroll can fire several times a frame (round 11, M): the trigger is measured once, in the frame's own rAF, so the
// list follows the page without forcing a layout per event.
let followFrame = 0
const followScroll = () => {
  if (followFrame) return
  followFrame = requestAnimationFrame(() => {
    followFrame = 0
    updateTriggerRect()
  })
}
const stopFollowing = () => {
  if (followFrame) cancelAnimationFrame(followFrame)
  followFrame = 0
}

const calculateDropdownPosition = () => {
  if (!containerRef.value) return
  updateTriggerRect()

  nextTick(() => {
    if (!dropdownRef.value || !triggerRect.value) return
    const dropdownHeight = dropdownRef.value.offsetHeight || 240
    const spaceBelow = window.innerHeight - triggerRect.value.bottom
    const spaceAbove = triggerRect.value.top

    if (spaceBelow < dropdownHeight && spaceAbove > dropdownHeight) {
      dropdownPosition.value = 'top'
    } else {
      dropdownPosition.value = 'bottom'
    }
  })
}

const toggle = () => {
  if (props.disabled) return
  isOpen.value = !isOpen.value
}

watch(() => props.disabled, (disabled) => {
  if (disabled) isOpen.value = false
})

watch(isOpen, (open) => {
  highlightQuery = ''
  if (open) {
    calculateDropdownPosition()
    // Reset focused index to current selection or first item
    if (filteredOptions.value.length === 0) {
      focusedIndex.value = -1
    } else {
      const selectedIdx = filteredOptions.value.findIndex(isSelected)
      const initialIdx = selectedIdx >= 0 ? selectedIdx : 0
      focusedIndex.value = isOptionDisabled(filteredOptions.value[initialIdx])
        ? findNextEnabledIndex(initialIdx + 1)
        : initialIdx
    }

    if (isSearchable.value) {
      nextTick(() => searchInputRef.value?.focus())
    } else {
      nextTick(() => dropdownRef.value?.focus())
    }
    // Add scroll listener to update position
    window.addEventListener('scroll', followScroll, { capture: true, passive: true })
    window.addEventListener('resize', calculateDropdownPosition)
  } else {
    searchQuery.value = ''
    focusedIndex.value = -1
    // 关闭时取消仍在排队的远程搜索（避免关闭后尾随 emit 一次 search(''))。
    if (remoteSearchTimer) {
      clearTimeout(remoteSearchTimer)
      remoteSearchTimer = null
    }
    window.removeEventListener('scroll', followScroll, { capture: true })
    stopFollowing()
    window.removeEventListener('resize', calculateDropdownPosition)
  }
})

// 远程搜索：输入防抖后交给父组件请求（!isOpen 抑制关闭重置 searchQuery 触发的空 query）。
watch(searchQuery, (query) => {
  if (!props.remote || !isOpen.value) return
  if (remoteSearchTimer) clearTimeout(remoteSearchTimer)
  remoteSearchTimer = setTimeout(() => {
    remoteSearchTimer = null
    emit('search', query.trim())
  }, REMOTE_SEARCH_DEBOUNCE_MS)
})

const selectOption = (option: any) => {
  const value = getOptionValue(option) ?? null
  emit('update:modelValue', value)
  emit('change', value, option)
  isOpen.value = false
  triggerRef.value?.focus()
}

const clearSelection = () => {
  if (props.disabled) return
  emit('update:modelValue', null)
  emit('change', null, null)
}

// Keyboards
const onTriggerKeyDown = () => {
  if (!isOpen.value) {
    isOpen.value = true
  }
}

const onDropdownKeyDown = (e: KeyboardEvent) => {
  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault()
      focusedIndex.value = findNextEnabledIndex(focusedIndex.value + 1)
      if (focusedIndex.value >= 0) scrollToFocused()
      break
    case 'ArrowUp':
      e.preventDefault()
      focusedIndex.value = findPrevEnabledIndex(focusedIndex.value - 1)
      if (focusedIndex.value >= 0) scrollToFocused()
      break
    case 'Enter':
      e.preventDefault()
      if (focusedIndex.value >= 0 && focusedIndex.value < filteredOptions.value.length) {
        const opt = filteredOptions.value[focusedIndex.value]
        if (!isOptionDisabled(opt)) selectOption(opt)
      }
      break
    case 'Escape':
      e.preventDefault()
      isOpen.value = false
      triggerRef.value?.focus()
      break
    case 'Tab':
      if (phone.value) trapTab(e, dropdownRef.value)
      else isOpen.value = false
      break
  }
}

const scrollToFocused = () => {
  nextTick(() => {
    const list = optionsListRef.value
    if (!list) return
    const focusedEl = list.children[focusedIndex.value] as HTMLElement
    if (!focusedEl) return

    if (focusedEl.offsetTop < list.scrollTop) {
      list.scrollTop = focusedEl.offsetTop
    } else if (focusedEl.offsetTop + focusedEl.offsetHeight > list.scrollTop + list.offsetHeight) {
      list.scrollTop = focusedEl.offsetTop + focusedEl.offsetHeight - list.offsetHeight
    }
  })
}

const handleClickOutside = (event: MouseEvent) => {
  const target = event.target as HTMLElement
  // Check if click is inside THIS specific instance's dropdown or trigger
  const isInDropdown = !!target.closest(`.${instanceId}`)
  const isInTrigger = containerRef.value?.contains(target)

  if (!isInDropdown && !isInTrigger && isOpen.value) {
    isOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', handleClickOutside)
})

onUnmounted(() => {
  document.removeEventListener('click', handleClickOutside)
  window.removeEventListener('scroll', followScroll, { capture: true })
  stopFollowing()
  window.removeEventListener('resize', calculateDropdownPosition)
  if (remoteSearchTimer) {
    clearTimeout(remoteSearchTimer)
    remoteSearchTimer = null
  }
})
</script>

<style scoped>
@reference "../../style.css";

/* 12px sides (the prototype's controls), so a short choice ("近24小时") fits the page's narrow fields whole. */
.select-trigger {
  @apply flex w-full items-center justify-between gap-1.5;
  @apply px-3 py-2.5 text-sm;
  border: 1px solid var(--color-line-control);
  border-radius: var(--r-ctl);
  background-color: var(--color-bg-control);
  color: var(--ink-1);
  transition: border-color var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out), background-color var(--motion-fast) var(--ease-out);
  cursor: pointer;
}
.select-trigger:hover {
  border-color: var(--line-strong);
}
.select-trigger:focus {
  outline: none;
}
.select-trigger:focus-visible,
.select-trigger-open {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--focus-ring) 22%, transparent);
}

.select-trigger-error {
  border-color: var(--err);
}
.select-trigger-error:focus-visible {
  border-color: var(--err);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--err) 22%, transparent);
}

.select-trigger-disabled {
  cursor: not-allowed;
  background-color: var(--surface-raised);
  opacity: 0.6;
}

/* Text is written in full (redesign): a long choice wraps inside the trigger, never an ellipsis. */
.select-value {
  @apply min-w-0 flex-1 text-left;
  overflow-wrap: anywhere;
}

.select-icon {
  flex-shrink: 0;
  color: var(--ink-3);
}

.select-clear {
  @apply flex flex-shrink-0 cursor-pointer items-center justify-center;
  border-radius: var(--r-ctl);
  color: var(--ink-3);
  transition: color var(--motion-fast);
}
.select-clear:hover {
  color: var(--ink-1);
}

/* sm (spec 12.6): the accounts toolbar's search box look. Two classes, so it wins over the base rule and its dark and
   state variants; the focus and open borders are restated for the same reason. */
.select-trigger.select-trigger--sm {
  height: auto;
  min-height: var(--control-height);
  gap: 6px;
  padding: 5px 10px;
  border-color: var(--color-line-control);
  border-radius: var(--r-ctl);
  background-color: var(--color-bg-control);
  color: var(--color-text-secondary);
  font-size: var(--font-size-body);
  line-height: var(--line-height-body);
}
.select-trigger.select-trigger--sm.select-trigger--filled {
  color: var(--color-text-primary);
}
.select-trigger.select-trigger--sm:hover {
  border-color: var(--color-line-control);
  background-color: var(--color-bg-control-hover);
}
.select-trigger.select-trigger--sm:focus-visible,
.select-trigger.select-trigger--sm.select-trigger-open {
  border-color: var(--accent);
}
.select-trigger--sm .select-icon {
  color: var(--color-text-secondary);
}
@media (max-width: 1023px) {
  .select-trigger.select-trigger--sm {
    min-height: 40px;
  }
}
/* Touch at any width (mobile list plan, item 17): the sm trigger is 40px high, as on a narrow screen. */
@media (pointer: coarse) {
  .select-trigger.select-trigger--sm {
    min-height: 40px;
  }
}
/* grow: as wide as the chosen value, between the page's bounds; the value wraps only at the upper one. */
.select-grow {
  width: max-content;
  min-width: var(--select-min, 0px);
  max-width: var(--select-max, 240px);
}
</style>

<style>
@reference "../../style.css";

/* The panel: the pop's glass (theme/app.css .xy-glass-pop). Rows: an ink wash under the pointer or the keyboard, the
   chosen one in the accent's ink with its check. */
.select-dropdown-portal {
  @apply w-max min-w-[200px];
  @apply overflow-hidden;
  pointer-events: auto !important;
}

.select-dropdown-portal .select-search {
  @apply flex items-center gap-2 px-3 py-2;
  background-image: linear-gradient(90deg, transparent, var(--line) 12%, var(--line) 88%, transparent);
  background-position: left bottom;
  background-size: 100% 1px;
  background-repeat: no-repeat;
}

.select-dropdown-portal .select-search-icon {
  color: var(--ink-3);
}

.select-dropdown-portal .select-search-input {
  @apply flex-1 bg-transparent text-sm;
  color: var(--ink-1);
}
.select-dropdown-portal .select-search-input::placeholder {
  color: var(--ink-placeholder);
}
.select-dropdown-portal .select-search-input:focus {
  outline: none;
}

.select-dropdown-portal .select-options {
  @apply max-h-80 overflow-y-auto outline-hidden;
  padding: 6px;
}

.select-dropdown-portal .select-option {
  @apply flex items-center justify-between gap-2;
  @apply px-3 py-2 text-sm;
  border-radius: var(--r-nest);
  color: var(--ink-1);
  cursor: pointer;
  transition: background-color var(--motion-fast);
  pointer-events: auto !important;
}
.select-dropdown-portal .select-option:hover,
.select-dropdown-portal .select-option-focused {
  background-color: var(--pop-row-hover);
}

/* Round 18 (G7): the chosen option keeps the others' weight (a bolder word is wider and could wrap a long option onto
   another line); its ink and its check say it is chosen. */
.select-dropdown-portal .select-option-selected {
  color: var(--accent-ink);
}
.select-dropdown-portal .select-option-selected.select-option-focused,
.select-dropdown-portal .select-option-selected:hover {
  background-color: var(--pop-row-on);
}

.select-dropdown-portal .select-option-check {
  color: var(--accent);
}
.select-dropdown-portal .select-option-check-slot {
  display: inline-grid;
  flex: none;
  width: 16px;
  height: 16px;
  place-items: center;
}
.select-dropdown-portal .select-option-icon {
  color: var(--ink-3);
}

.select-dropdown-portal .select-option-disabled {
  @apply cursor-not-allowed opacity-40;
}

.select-dropdown-portal .select-option-group {
  @apply cursor-default select-none;
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  color: var(--ink-3);
}

.select-dropdown-portal .select-option-group:hover {
  background-color: transparent;
}

.select-dropdown-portal .select-option-label {
  @apply flex-1 min-w-0 text-left;
  overflow-wrap: anywhere;
}
.select-dropdown-portal .select-option-label--create {
  font-style: italic;
  color: var(--ink-3);
}

.select-dropdown-portal .select-empty {
  @apply px-4 py-8 text-center text-sm;
  color: var(--ink-3);
}

/* sm: at most 320px high, the options scrolling under the search box; 34px options in 13px type */
.select-dropdown-portal.select-dropdown-portal--sm {
  display: flex;
  max-height: 320px;
  flex-direction: column;
}

.select-dropdown-portal--sm .select-options {
  min-height: 0;
  max-height: none;
  flex: 1 1 auto;
}

.select-dropdown-portal--sm .select-option {
  padding: 8px 10px;
  font-size: 14px;
  line-height: 18px;
}

.select-dropdown-portal--sm .select-search-input {
  font-size: 14px;
}

/* sm: the search box's placeholder in the muted text colour of both themes (12.12-7); two classes, over the shared
   dark placeholder rule. md keeps its own. */
.select-dropdown-portal.select-dropdown-portal--sm .select-search-input::placeholder {
  color: var(--color-text-muted);
}

/* Touch (mobile list plan, item 17): the search box at 16px, so the browser does not zoom the page in when it takes
   focus (iPhone Safari zooms text fields under 16px); sm options reach 40px. Last, so they win over the sizes above. */
@media (pointer: coarse) {
  .select-dropdown-portal .select-search-input {
    font-size: 16px;
  }
  .select-dropdown-portal--sm .select-option {
    min-height: 40px;
  }
}

/* Comes out of its trigger's edge (4px, from .98) on the standard spring and leaves on the fast one, fading in 160ms
   and out in 120ms (utils/interactionSpring.ts writes the springs; without linear() the cubic-beziers hold). With
   reduced motion it appears at once. */
.select-dropdown-enter-active {
  transition: opacity 160ms var(--ease-out), transform var(--spring-standard-dur, 220ms) var(--spring-standard, var(--ease-out));
}
.select-dropdown-leave-active {
  transition: opacity 120ms var(--ease-in), transform var(--spring-fast-dur, 120ms) var(--spring-fast, var(--ease-in));
}

.select-dropdown-enter-from,
.select-dropdown-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
  transform-origin: 16px 0;
}
:root[data-motion='reduce'] .select-dropdown-enter-active,
:root[data-motion='reduce'] .select-dropdown-leave-active {
  transition: none;
}

/* A phone (≤820px, theme/phone.css): the list is the shell's bottom sheet, as wide as the screen (from 601px the
   smaller of 620px and the screen, centred), its options scrolling under the search box at 48px a row; it rises
   instead of growing from the trigger. The sheet's material and corners are the stylesheet's. */
@media (max-width: 820px) {
  .select-dropdown-portal.select-sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    top: auto;
    width: auto;
    min-width: 0;
    max-width: none;
    max-height: calc(100dvh - env(safe-area-inset-top, 0px) - 28px);
    display: flex;
    flex-direction: column;
  }
  .select-sheet .select-options {
    min-height: 0;
    max-height: none;
    flex: 1 1 auto;
    overscroll-behavior: contain;
    padding: 0;
  }
  .select-sheet .select-search {
    margin: 0 4px 6px;
  }
  .select-dropdown-portal.select-sheet .select-option {
    min-height: 48px;
    padding: 0 14px;
    border-radius: calc(var(--r-sheet) - 10px);
    font-size: 15px;
  }
  .select-sheet.select-dropdown-enter-from,
  .select-sheet.select-dropdown-leave-to {
    transform: translateY(16px);
  }
  .select-sheet.select-dropdown-enter-active {
    transition: opacity 180ms var(--ease-out), transform var(--spring-soft-dur, 260ms) var(--spring-soft, var(--ease-out));
  }
}
@media (min-width: 601px) and (max-width: 820px) {
  .select-dropdown-portal.select-sheet {
    width: min(620px, 100%);
    margin-inline: auto;
  }
}
</style>
