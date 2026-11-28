<script setup lang="ts">
/*
 * The page's range in the floating bar: a segmented control (today · last 24 hours · 7 days · 30 days · custom).
 * "Custom" opens a small popover with two dates; the range changes only on "apply", and closing the popover leaves the
 * range as it was. Pressing "custom" again while it is the range opens the popover on the current dates. On a phone
 * the control is one pill naming the current range, with the ranges in a menu.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import Icon from '@/components/icons/Icon.vue'
import type { MenuItem, SegmentedOption } from '@/components/ui/types'
import type { DateSpan, RangeId } from './insightTime'
import { usePhone } from './usePhone'

const props = withDefaults(
  defineProps<{
    modelValue: RangeId
    custom: DateSpan | null
    /** The ranges offered, in order */
    ranges?: RangeId[]
    /** Earliest / latest date the custom popover allows */
    min?: string
    max?: string
  }>(),
  { ranges: () => ['today', 'h24', 'd7', 'd30', 'custom'], min: undefined, max: undefined }
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: RangeId): void
  (e: 'apply-custom', span: DateSpan): void
}>()

const { t } = useI18n()
const root = ref<HTMLElement | null>(null)
const open = ref(false)
const anchor = ref<HTMLElement | null>(null)
const from = ref('')
const to = ref('')

const LABEL: Record<RangeId, string> = {
  today: 'admin.insight.range.today',
  h24: 'admin.insight.range.h24',
  d7: 'admin.insight.range.d7',
  d30: 'admin.insight.range.d30',
  custom: 'admin.insight.range.custom'
}
const options = computed<SegmentedOption<RangeId>[]>(() =>
  props.ranges.map((r) => ({ value: r, label: t(LABEL[r]), title: r === 'h24' ? t('admin.insight.range.h24Title') : undefined }))
)

/* Phone (≤820px, the phone prototype): one pill naming the current range; a press lists the ranges. */
const phone = usePhone()
const pill = ref<HTMLElement | null>(null)
const menuOpen = ref(false)
const pillLabel = computed(() => options.value.find((o) => o.value === props.modelValue)?.label ?? '')
const menuItems = computed<MenuItem[]>(() => options.value.map((o) => ({ key: o.value, label: o.label, checked: o.value === props.modelValue })))
function onMenu(item: MenuItem) {
  const v = item.key as RangeId
  if (v === 'custom') openCustom(pill.value)
  else if (v !== props.modelValue) emit('update:modelValue', v)
}

function openCustom(at?: HTMLElement | null) {
  anchor.value = at ?? root.value?.querySelector<HTMLElement>('.seg__opt[data-value="custom"]') ?? root.value
  const end = props.custom?.end ?? props.max ?? new Date().toISOString().slice(0, 10)
  from.value = props.custom?.start ?? end
  to.value = end
  open.value = true
}

function onPick(v: RangeId) {
  if (v === 'custom') openCustom()
  else emit('update:modelValue', v)
}

/** "Custom" pressed while it is already the range: UiSegmented does not report it, so catch the press here. */
function onClick(e: MouseEvent) {
  const opt = (e.target as Element).closest('.seg__opt[data-value="custom"]')
  if (opt && props.modelValue === 'custom') openCustom()
}

function apply() {
  if (!from.value || !to.value) return
  const span = from.value <= to.value ? { start: from.value, end: to.value } : { start: to.value, end: from.value }
  open.value = false
  emit('apply-custom', span)
}
</script>

<template>
  <div ref="root" class="insight-range" @click="onClick">
    <template v-if="phone">
      <button ref="pill" type="button" class="insight-pill" aria-haspopup="menu" :aria-label="t('admin.insight.range.label')" data-testid="insight-range-pill" @click="menuOpen = !menuOpen">
        {{ pillLabel }}<Icon name="chevronDown" size="xs" />
      </button>
      <UiMenu v-model:open="menuOpen" :anchor="pill" :items="menuItems" placement="bottom-start" @select="onMenu" />
    </template>
    <UiSegmented
      v-else
      :model-value="modelValue"
      :options="options"
      size="sm"
      :aria-label="t('admin.insight.range.label')"
      @update:model-value="onPick"
    />
    <UiPopover v-model:open="open" :anchor="anchor" placement="bottom-start" padded :aria-label="t('admin.insight.range.custom')">
      <form class="insight-custom" data-testid="insight-custom-range" @submit.prevent="apply">
        <label class="insight-custom__field">
          <span class="t-label">{{ t('admin.insight.range.from') }}</span>
          <input v-model="from" class="input" type="date" required :min="min" :max="max" />
        </label>
        <label class="insight-custom__field">
          <span class="t-label">{{ t('admin.insight.range.to') }}</span>
          <input v-model="to" class="input" type="date" required :min="min" :max="max" />
        </label>
        <div class="insight-custom__acts">
          <button type="button" class="btn btn-secondary" @click="open = false">{{ t('common.cancel') }}</button>
          <button type="submit" class="btn btn-primary">{{ t('common.apply') }}</button>
        </div>
      </form>
    </UiPopover>
  </div>
</template>

<style>
.insight-range { display: contents; }
.insight-pill {
  all: unset; box-sizing: border-box; cursor: pointer; position: relative; display: inline-flex; align-items: center; gap: 4px; flex: none;
  min-height: 28px; padding: 0 10px; border-radius: var(--seg-radius, 999px); white-space: nowrap;
  background: var(--seg-thumb-bg, var(--ink-1)); color: var(--seg-thumb-ink, var(--ink-inverse)); font-size: var(--fs-small); font-weight: var(--fw-medium);
}
.insight-pill::after { content: ""; position: absolute; inset: -8px -2px; }
.insight-pill svg { width: 12px; height: 12px; }
.insight-pill:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
.insight-custom { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; min-width: 300px; }
.insight-custom__field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.insight-custom__acts { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: 8px; }
</style>
