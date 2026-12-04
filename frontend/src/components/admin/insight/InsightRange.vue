<script setup lang="ts">
/*
 * The page's range in the floating bar: a segmented control (today · last 24 hours · 7 days · 30 days · custom).
 * "Custom" opens a small popover with two dates; the range changes only on "apply", and closing the popover leaves the
 * range as it was. Pressing "custom" again while it is the range opens the popover on the current dates. On a phone
 * the folded bar shows the chosen option alone and opens to the whole control (the phone shell, theme/phone.css).
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import { segOptionAnchor } from '@/components/ui/segAnchor'
import type { SegmentedOption } from '@/components/ui/types'
import type { DateSpan, RangeId } from './insightTime'

const props = withDefaults(
  defineProps<{
    modelValue: RangeId
    custom: DateSpan | null
    /** The ranges offered, in order */
    ranges?: RangeId[]
    /** Earliest / latest date the custom popover allows */
    min?: string
    max?: string
    /** "Last 24 hours" is a rolling window up to now (the usage pages), not the last 24 whole hours (the dashboard) */
    rolling?: boolean
  }>(),
  { ranges: () => ['today', 'h24', 'd7', 'd30', 'custom'], min: undefined, max: undefined, rolling: false }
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
  props.ranges.map((r) => ({
    value: r,
    label: t(LABEL[r]),
    title: r === 'h24' ? t(props.rolling ? 'admin.insight.range.h24RollingTitle' : 'admin.insight.range.h24Title') : undefined
  }))
)

function openCustom() {
  // (folded in the page bar, the folded button: round 19)
  anchor.value = segOptionAnchor(root.value, 'custom') ?? root.value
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
    <UiSegmented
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
.insight-custom { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; min-width: 300px; }
.insight-custom__field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.insight-custom__acts { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: 8px; }
</style>
