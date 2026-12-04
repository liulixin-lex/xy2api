<template>
  <div
    ref="band"
    class="kpi-band"
    :class="{ 'kpi-band--spark': cells.some((c) => !!$slots[`spark-${c.id}`]) }"
    :role="hasTabs ? 'tablist' : undefined"
    :aria-label="ariaLabel"
    :style="columns ? { gridTemplateColumns: columns } : { gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }"
    @keydown="onKeydown"
  >
    <div
      v-for="c in cells"
      :key="c.id"
      class="kpi-band__cell kpi"
      :class="{
        'is-selected': isTab(c) && c.id === modelValue,
        'kpi--read': c.role === 'read',
        'kpi--static': c.role === 'static',
        'is-fit': scale < 1
      }"
      :data-kpi="c.id"
      :data-metric="isTab(c) ? c.metric : undefined"
      :role="isTab(c) ? 'tab' : undefined"
      :tabindex="isTab(c) ? (c.id === tabStop ? 0 : -1) : undefined"
      :aria-selected="isTab(c) ? (c.id === modelValue ? 'true' : 'false') : undefined"
      :style="{ '--c': colorOf(c), '--c-ink': c.metric ? `var(--m-${c.metric}-ink)` : undefined }"
      @click="onClick($event, c)"
    >
      <slot :name="`cell-${c.id}`" :cell="c">
        <span class="kpi__lab">
          <i v-if="c.key !== false && c.role !== 'static'" class="kpi__key" :class="{ 'kpi__key--tile': !!c.metric }"><Icon v-if="c.metric" :name="KPI_METRIC_ICON[c.metric]" size="xs" :stroke-width="2" /></i>
          <span class="kpi__name">{{ c.label }}</span>
          <slot :name="`head-${c.id}`" />
          <span class="kpi__at"><slot :name="`at-${c.id}`" /></span>
        </span>
        <span class="kpi__val t-hero" :data-tone="c.tone || undefined" :style="scale < 1 ? { fontSize: `${baseSize * scale}px` } : undefined">
          <span class="kpi__num">
            <NumberRoll :value="values?.[c.id]" :kind="c.numberKind ?? 'int'" :format="c.format" :roll="roll" />
          </span>
          <slot :name="`after-${c.id}`" />
        </span>
        <span v-if="$slots[`sub-${c.id}`]" class="kpi__sub num"><slot :name="`sub-${c.id}`" /></span>
        <slot :name="`body-${c.id}`" />
        <div v-if="$slots[`spark-${c.id}`]" class="kpi__spark"><slot :name="`spark-${c.id}`" /></div>
      </slot>
    </div>
  </div>
</template>

<script setup lang="ts">
/*
 * The KPI band (theme/kit.css .kpi, fx-space.css): the first block of a paper. Unselected cells are mist, further
 * away; the selected cell is the paper itself and runs on into the chart below, its neighbours bending into it with a
 * 12px arc; switching cross-fades mist and paper in 260ms. Tab cells are a tablist (←/→, Enter). When a figure does
 * not fit, the whole band steps its size down together (92%, 84% … 60%), never cutting a figure.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from '@/components/icons/Icon.vue'
import NumberRoll from './NumberRoll.vue'
import { KPI_METRIC_ICON, type KpiCellDef } from './types'
import { RELAYOUT_EVENT } from '@/components/layout/shellLayout'

const props = withDefaults(
  defineProps<{
    cells: KpiCellDef[]
    /** The selected tab cell's id */
    modelValue?: string | null
    /** Main figures by cell id; null or missing reads "—" */
    values?: Record<string, number | null | undefined>
    /** Roll the figures that changed (an automatic refresh), at most four on screen */
    roll?: boolean
    /** grid-template-columns; equal columns by default */
    columns?: string
    ariaLabel?: string
  }>(),
  { modelValue: null, values: undefined, roll: false, columns: undefined, ariaLabel: undefined }
)

const emit = defineEmits<{ (e: 'update:modelValue', id: string): void }>()

/** Steps the band's figures take together when one does not fit */
const FIT_STEPS = [1, 0.92, 0.84, 0.76, 0.68, 0.6]

const band = ref<HTMLElement | null>(null)
const scale = ref(1)
const baseSize = ref(44)
let observer: ResizeObserver | null = null
/** The band's width at the last fit: a change of its height alone (a cell's line) does not refit (round 18, G7). */
let fitW = -1

const isTab = (c: KpiCellDef) => c.role === undefined || c.role === 'tab'
const hasTabs = computed(() => props.cells.some(isTab))
/** The tab that takes Tab: the selected one, or the first while none is. */
const tabStop = computed(() => {
  const tabs = props.cells.filter(isTab)
  return tabs.find((c) => c.id === props.modelValue)?.id ?? tabs[0]?.id
})
const colorOf = (c: KpiCellDef) => c.color ?? (c.metric ? `var(--m-${c.metric})` : 'var(--ink-3)')

function onClick(e: MouseEvent, c: KpiCellDef) {
  if (!isTab(c) || c.id === props.modelValue) return
  // A button or link inside the cell handles its own click.
  const inner = (e.target as Element).closest('button, a, input, select, [data-stop]')
  if (inner && (e.currentTarget as Element).contains(inner)) return
  emit('update:modelValue', c.id)
}

function onKeydown(e: KeyboardEvent) {
  const cell = (e.target as HTMLElement).closest<HTMLElement>('.kpi[role="tab"]')
  if (!cell || e.target !== cell) return
  const id = cell.dataset.kpi as string
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    if (id !== props.modelValue) emit('update:modelValue', id)
    return
  }
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
  e.preventDefault()
  const tabs = props.cells.filter(isTab).map((c) => c.id)
  const i = tabs.indexOf(id)
  const next =
    e.key === 'Home' ? tabs[0]
    : e.key === 'End' ? tabs[tabs.length - 1]
    : tabs[(i + (e.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length]
  emit('update:modelValue', next)
  void nextTick(() => band.value?.querySelector<HTMLElement>(`.kpi[data-kpi="${CSS.escape(next)}"]`)?.focus())
}

/**
 * Picks the largest step at which every figure fits its cell. A figure's width scales with its font size, so its
 * full-size width is its width now divided by the step it is drawn at.
 */
function fit() {
  const el = band.value
  if (!el) return
  const vals = Array.from(el.querySelectorAll<HTMLElement>('.kpi__val'))
  if (!vals.length) return
  const now = scale.value
  baseSize.value = (parseFloat(getComputedStyle(vals[0]).fontSize) || 44 * now) / now
  let need = 1
  for (const v of vals) {
    const avail = v.clientWidth
    const content = Array.from(v.children).reduce((w, c) => w + c.getBoundingClientRect().width, 0)
    const full = content / now
    if (avail > 0 && full > avail + 0.5) need = Math.min(need, avail / full)
  }
  scale.value = FIT_STEPS.find((s) => s <= need + 1e-6) ?? FIT_STEPS[FIT_STEPS.length - 1]
}

const fitSoon = () => void nextTick(fit)

/*
 * Round 18 (owner decision 5, G7): the figures' size is fitted when the figures or the band's width change, never by a
 * chart's cursor (the pages keep the range's figures while a chart is read) nor by a height change of the band.
 */
watch(() => [props.values, props.cells], fitSoon, { deep: true })

onMounted(() => {
  fit()
  if (typeof ResizeObserver !== 'undefined' && band.value) {
    observer = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width ?? 0
      if (Math.abs(w - fitW) < 0.5) return
      fitW = w
      fitSoon()
    })
    observer.observe(band.value)
  }
  window.addEventListener(RELAYOUT_EVENT, fitSoon)
  void document.fonts?.ready.then(fit)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener(RELAYOUT_EVENT, fitSoon)
})
</script>

<style>
/*
 * Round 10: a unit ("M", "$", "s") is half its figure. When the band steps its figures down (or a phone sets them
 * smaller) the unit never drops below the smallest text on the page.
 */
.kpi-band .kpi .kpi__val.t-hero .u:not(.kpi__of, .pre) {
  font-size: max(var(--fs-micro), calc(1em * var(--hero-unit-scale, 0.5)));
}
.kpi-band .kpi .kpi__val.t-hero .u.pre {
  font-size: max(var(--fs-micro), calc(1em * var(--hero-unit-scale, 0.5) * 1.06));
}
.kpi-band .kpi .kpi__val.t-hero .u.kpi__of {
  font-size: max(var(--fs-micro), 0.5em);
}
</style>
