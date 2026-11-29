<template>
  <div class="relative" ref="containerRef">
    <button
      type="button"
      @click="toggle"
      :class="['date-picker-trigger', isOpen && 'date-picker-trigger-open']"
    >
      <span class="date-picker-icon">
        <Icon name="calendar" size="sm" />
      </span>
      <span class="date-picker-value">
        {{ displayValue }}
      </span>
      <span class="date-picker-chevron">
        <Icon
          name="chevronDown"
          size="sm"
          :class="['transition-transform duration-200', isOpen && 'rotate-180']"
        />
      </span>
    </button>

    <Transition name="date-picker-dropdown">
      <div
        v-if="isOpen"
        ref="dropdownRef"
        class="date-picker-dropdown xy-glass-pop"
        :style="dropdownShift ? { left: `${dropdownShift}px` } : undefined"
      >
        <!-- Quick presets -->
        <div class="date-picker-presets">
          <button
            v-for="preset in presets"
            :key="preset.value"
            @click="selectPreset(preset)"
            :class="['date-picker-preset', isPresetActive(preset) && 'date-picker-preset-active']"
          >
            {{ t(preset.labelKey) }}
          </button>
        </div>

        <div class="date-picker-divider"></div>

        <!-- Custom date range inputs -->
        <div class="date-picker-custom">
          <div class="date-picker-field">
            <label class="date-picker-label">{{ t('dates.startDate') }}</label>
            <input
              type="date"
              v-model="localStartDate"
              :max="localEndDate || tomorrow()"
              class="date-picker-input"
              @change="onDateChange"
            />
          </div>
          <div class="date-picker-separator">
            <Icon name="arrowRight" size="sm" class="date-picker-arrow" />
          </div>
          <div class="date-picker-field">
            <label class="date-picker-label">{{ t('dates.endDate') }}</label>
            <input
              type="date"
              v-model="localEndDate"
              :min="localStartDate"
              :max="tomorrow()"
              class="date-picker-input"
              @change="onDateChange"
            />
          </div>
        </div>

        <!-- Apply button -->
        <div class="date-picker-actions">
          <button @click="apply" class="date-picker-apply">
            {{ t('dates.apply') }}
          </button>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'

interface DatePreset {
  labelKey: string
  value: string
  getRange: () => { start: string; end: string }
}

interface Props {
  startDate: string
  endDate: string
}

interface Emits {
  (e: 'update:startDate', value: string): void
  (e: 'update:endDate', value: string): void
  (e: 'change', range: { startDate: string; endDate: string; preset: string | null }): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const { t, locale } = useI18n()

const isOpen = ref(false)
const containerRef = ref<HTMLElement | null>(null)
const localStartDate = ref(props.startDate)
const localEndDate = ref(props.endDate)
const activePreset = ref<string | null>('last24Hours')

const today = () => formatDateToString(new Date())

// Tomorrow's date - used for max date to handle timezone differences
// When user is in a timezone behind the server, "today" on server might be "tomorrow" locally
const tomorrow = () => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return formatDateToString(d)
}

// Helper function to format date to YYYY-MM-DD using local timezone
const formatDateToString = (date: Date): string => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const presets: DatePreset[] = [
  {
    labelKey: 'dates.today',
    value: 'today',
    getRange: () => {
      const t = today()
      return { start: t, end: t }
    }
  },
  {
    labelKey: 'dates.yesterday',
    value: 'yesterday',
    getRange: () => {
      const d = new Date()
      d.setDate(d.getDate() - 1)
      const yesterday = formatDateToString(d)
      return { start: yesterday, end: yesterday }
    }
  },
  {
    labelKey: 'dates.last24Hours',
    value: 'last24Hours',
    getRange: () => {
      const end = new Date()
      const start = new Date(end.getTime() - 24 * 60 * 60 * 1000)
      return {
        start: formatDateToString(start),
        end: formatDateToString(end)
      }
    }
  },
  {
    labelKey: 'dates.last7Days',
    value: '7days',
    getRange: () => {
      const end = today()
      const d = new Date()
      d.setDate(d.getDate() - 6)
      const start = formatDateToString(d)
      return { start, end }
    }
  },
  {
    labelKey: 'dates.last14Days',
    value: '14days',
    getRange: () => {
      const end = today()
      const d = new Date()
      d.setDate(d.getDate() - 13)
      const start = formatDateToString(d)
      return { start, end }
    }
  },
  {
    labelKey: 'dates.last30Days',
    value: '30days',
    getRange: () => {
      const end = today()
      const d = new Date()
      d.setDate(d.getDate() - 29)
      const start = formatDateToString(d)
      return { start, end }
    }
  },
  {
    labelKey: 'dates.thisMonth',
    value: 'thisMonth',
    getRange: () => {
      const now = new Date()
      const start = formatDateToString(new Date(now.getFullYear(), now.getMonth(), 1))
      return { start, end: today() }
    }
  },
  {
    labelKey: 'dates.lastMonth',
    value: 'lastMonth',
    getRange: () => {
      const now = new Date()
      const start = formatDateToString(new Date(now.getFullYear(), now.getMonth() - 1, 1))
      const end = formatDateToString(new Date(now.getFullYear(), now.getMonth(), 0))
      return { start, end }
    }
  }
]

const displayValue = computed(() => {
  if (activePreset.value) {
    const preset = presets.find((p) => p.value === activePreset.value)
    if (preset) return t(preset.labelKey)
  }

  if (localStartDate.value && localEndDate.value) {
    if (localStartDate.value === localEndDate.value) {
      return formatDate(localStartDate.value)
    }
    return `${formatDate(localStartDate.value)} - ${formatDate(localEndDate.value)}`
  }

  return t('dates.selectDateRange')
})

const formatDate = (dateStr: string): string => {
  const date = new Date(dateStr + 'T00:00:00')
  const dateLocale = locale.value === 'zh' ? 'zh-CN' : 'en-US'
  return date.toLocaleDateString(dateLocale, { month: 'short', day: 'numeric' })
}

const isPresetActive = (preset: DatePreset): boolean => {
  return activePreset.value === preset.value
}

const selectPreset = (preset: DatePreset) => {
  const range = preset.getRange()
  localStartDate.value = range.start
  localEndDate.value = range.end
  activePreset.value = preset.value
}

const onDateChange = () => {
  // Check if current dates match any preset
  activePreset.value = null
  for (const preset of presets) {
    const range = preset.getRange()
    if (range.start === localStartDate.value && range.end === localEndDate.value) {
      activePreset.value = preset.value
      break
    }
  }
}

const toggle = () => {
  isOpen.value = !isOpen.value
}

// On a narrow phone (320px), or with the trigger near the right edge, the dropdown would run off the screen. It is at
// most the viewport less 8px each side (CSS), and moves left until it keeps 8px from the right edge, never past 8px
// from the left one.
const DROPDOWN_MARGIN = 8
const dropdownRef = ref<HTMLElement | null>(null)
const dropdownShift = ref(0)
const fitDropdown = () => {
  const container = containerRef.value
  const dropdown = dropdownRef.value
  if (!container || !dropdown) return
  const left = container.getBoundingClientRect().left
  const overflow = left + dropdown.offsetWidth - (document.documentElement.clientWidth - DROPDOWN_MARGIN)
  dropdownShift.value = -Math.max(0, Math.min(overflow, left - DROPDOWN_MARGIN))
}
watch(isOpen, (open) => {
  if (open) fitDropdown()
  else dropdownShift.value = 0
}, { flush: 'post' })

const apply = () => {
  emit('update:startDate', localStartDate.value)
  emit('update:endDate', localEndDate.value)
  emit('change', {
    startDate: localStartDate.value,
    endDate: localEndDate.value,
    preset: activePreset.value
  })
  isOpen.value = false
}

const handleClickOutside = (event: MouseEvent) => {
  if (containerRef.value && !containerRef.value.contains(event.target as Node)) {
    isOpen.value = false
  }
}

const handleEscape = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && isOpen.value) {
    isOpen.value = false
  }
}

// Restore the applied range after dismissal, including parent updates from Apply.
watch(isOpen, (open) => {
  if (open) return
  localStartDate.value = props.startDate
  localEndDate.value = props.endDate
  onDateChange()
}, { flush: 'post' })

// Sync local state with props
watch(
  () => props.startDate,
  (val) => {
    localStartDate.value = val
    onDateChange()
  }
)

watch(
  () => props.endDate,
  (val) => {
    localEndDate.value = val
    onDateChange()
  }
)

onMounted(() => {
  document.addEventListener('click', handleClickOutside)
  document.addEventListener('keydown', handleEscape)
  window.addEventListener('resize', fitDropdown)
  // Initialize active preset detection
  onDateChange()
})

onUnmounted(() => {
  document.removeEventListener('click', handleClickOutside)
  document.removeEventListener('keydown', handleEscape)
  window.removeEventListener('resize', fitDropdown)
})
</script>

<style scoped>
@reference "../../style.css";

.date-picker-trigger {
  @apply flex items-center gap-2;
  @apply px-3 py-2 text-sm;
  border: 1px solid var(--color-line-control);
  border-radius: var(--r-ctl);
  background-color: var(--color-bg-control);
  color: var(--ink-2);
  transition: border-color var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  cursor: pointer;
}
.date-picker-trigger:hover {
  border-color: var(--line-strong);
}
.date-picker-trigger:focus {
  outline: none;
}
.date-picker-trigger:focus-visible,
.date-picker-trigger-open {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--focus-ring) 22%, transparent);
}

.date-picker-icon,
.date-picker-chevron,
.date-picker-arrow {
  color: var(--ink-3);
}

.date-picker-value {
  font-weight: var(--fw-medium);
  color: var(--ink-1);
}

/* The panel: the pop's glass (theme/app.css .xy-glass-pop). */
.date-picker-dropdown {
  @apply absolute left-0 z-[100] mt-2;
  @apply overflow-hidden;
  min-width: min(320px, calc(100vw - 16px));
  max-width: calc(100vw - 16px);
}

.date-picker-presets {
  @apply grid grid-cols-2 gap-1 p-2;
}

.date-picker-preset {
  @apply px-3 py-1.5 text-xs;
  border-radius: var(--r-ctl);
  font-weight: var(--fw-medium);
  color: var(--ink-2);
  transition: background-color var(--motion-fast);
}
.date-picker-preset:hover {
  background-color: var(--pop-row-hover);
}

.date-picker-preset-active,
.date-picker-preset-active:hover {
  background-color: var(--pop-row-on);
  color: var(--accent-ink);
}

/* A rule fading at both ends, as everywhere on the glass and the paper. */
.date-picker-divider {
  height: 1px;
  margin: 0 12px;
  background: linear-gradient(90deg, transparent, var(--line) 12%, var(--line) 88%, transparent);
}

.date-picker-custom {
  @apply flex items-end gap-2 p-3;
}

.date-picker-field {
  @apply flex-1;
}

.date-picker-label {
  @apply mb-1 block text-xs;
  font-weight: var(--fw-medium);
  color: var(--ink-3);
}

.date-picker-input {
  @apply w-full px-2 py-1.5 text-sm;
  border: 1px solid var(--color-line-control);
  border-radius: var(--r-ctl);
  background-color: var(--color-bg-control);
  color: var(--ink-1);
  font-variant-numeric: tabular-nums;
}
.date-picker-input:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--focus-ring) 22%, transparent);
}

.date-picker-input::-webkit-calendar-picker-indicator {
  @apply cursor-pointer opacity-60 hover:opacity-100;
  filter: invert(0.5);
}

.dark .date-picker-input::-webkit-calendar-picker-indicator {
  filter: invert(0.85);
}

.date-picker-separator {
  @apply flex items-center justify-center pb-1;
}

.date-picker-actions {
  @apply flex justify-end p-2 pt-0;
}

/* Apply: the primary ink drop (fx-liquid's primary button), capsule-shaped. */
.date-picker-apply {
  @apply px-4 py-1.5 text-sm;
  border-radius: var(--btn-radius);
  background: var(--btn-primary-bg);
  color: var(--btn-primary-ink);
  font-weight: var(--fw-medium);
  transition: background-color var(--motion-fast);
}
.date-picker-apply:hover {
  background: color-mix(in oklab, var(--btn-primary-bg) 88%, var(--surface-base));
}

/* Touch: every target at least 40px tall, neighbours 8px apart; mouse sizes unchanged. */
@media (pointer: coarse) {
  .date-picker-trigger {
    min-height: 40px;
  }

  .date-picker-presets {
    gap: 8px;
  }

  .date-picker-preset {
    min-height: 40px;
  }

  .date-picker-input {
    min-height: 40px;
    font-size: 16px;
  }

  .date-picker-apply {
    min-height: 40px;
  }
}

/* Below 360px the two date fields do not fit side by side in the dropdown (at most the screen less 16px; the row needs
   334px with 16px touch text): one above the other, the arrow gone. */
@media (max-width: 359px) {
  .date-picker-custom {
    flex-direction: column;
    align-items: stretch;
  }

  .date-picker-separator {
    display: none;
  }
}

/* Dropdown animation */
.date-picker-dropdown-enter-active {
  transition: opacity 140ms var(--ease-out), transform var(--fx-dur-pop, 220ms) var(--fx-ease-pop, var(--ease-out));
}
.date-picker-dropdown-leave-active {
  transition: opacity var(--motion-exit, 120ms) var(--ease-in), transform var(--motion-exit, 120ms) var(--ease-in);
}
:root[data-motion='reduce'] .date-picker-dropdown-enter-active,
:root[data-motion='reduce'] .date-picker-dropdown-leave-active {
  transition: none;
}

.date-picker-dropdown-enter-from,
.date-picker-dropdown-leave-to {
  opacity: 0;
  transform: scale(0.965);
  transform-origin: 16px 0;
}
</style>
