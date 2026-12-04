<template>
  <div ref="rowEl" class="cell-head__read rd" :class="[prefix, { 'is-pinned': how !== 'pointer' }]" :data-metric="metric.id">
    <template v-if="idx >= 0">
      <ReadSlot :class="`${prefix}__t num`" :ghosts="g.time" :text="labels[idx] ?? ''" />
      <ReadSlot v-if="view.partial" :class="`${prefix}__tag`" :data-blank="!running || undefined" :ghosts="g.tag" :text="tagText" :title="running ? tagTitle : undefined" data-testid="read-running" />
      <span v-if="valueWord" :data-blank="!row || undefined">{{ valueWord }}</span>
      <ReadSlot :class="`${prefix}__v num`" :ghosts="g.value" data-testid="read-value">
        <!-- A bucket without data says so in the UI face: its width is reserved in that face (fix pass, R-logic #5). -->
        <template v-if="g.none" #ghost><span class="rslot__g rd__none" :class="`${prefix}__none`" :data-g="noData" aria-hidden="true"></span></template>
        <span v-if="row" :style="{ color: valueInk ?? metric.ink }">{{ full(row[metric.field], metric.kind) }}</span>
        <span v-else class="rd__none" :class="`${prefix}__none`">{{ noData }}</span>
      </ReadSlot>
      <span v-if="compare" data-rp="40" data-rk="cmp" :data-blank="!cmpRow || undefined" data-testid="read-compare"><ReadSlot :ghosts="g.cmpWord" :text="running ? t('admin.insight.read.yesterdayWhole') : t('admin.insight.read.yesterday')" /> <b class="num"><ReadSlot :ghosts="g.cmp" :text="cmpRow ? compact(cmpRow[metric.field], metric.kind) : NO_VALUE" /></b></span>
      <template v-if="metric.id === 'tokens'">
        <InsightTokenParts :row="row" :selected="part" :ghosts="g.parts" :blank="!row" @select="(p: TokenPart | null) => emit('select', p)" />
        <button
          ref="moreBtn"
          type="button"
          class="rd__more"
          :class="{ 'is-on': !!part && hidden.includes(`part:${part}`) }"
          data-rp-more
          data-off
          :aria-label="t('admin.insight.read.parts')"
          aria-haspopup="menu"
          :aria-expanded="moreOpen ? 'true' : 'false'"
          data-testid="read-more"
          @click="moreOpen = !moreOpen"
        >
          <Icon name="more" size="xs" />
        </button>
        <UiMenu v-model:open="moreOpen" :anchor="moreBtn" :items="moreItems" placement="bottom-start" :aria-label="t('admin.insight.read.parts')" @select="pickMore" />
      </template>
      <span v-else-if="metric.id === 'cost'" data-rp="60" data-rk="standard" :data-blank="!row || undefined">{{ t('admin.insight.read.standard') }} <b class="num"><ReadSlot :ghosts="g.standard" :text="row ? full(row.cost, 'money') : NO_VALUE" /></b></span>
      <span v-else data-rp="60" data-rk="perMinute" :data-blank="!row || undefined">{{ t('admin.insight.read.perMinute') }} <b class="num"><ReadSlot :ghosts="g.perMinute" :text="row ? full(row.requests / minutes, 'requests') : NO_VALUE" /></b><ReadSlot v-if="elapsedNote && view.partial" class="kpi__q" :data-blank="!running || undefined" :ghosts="g.elapsed" :text="t('admin.insight.read.byElapsed', { n: minutes })" /></span>
    </template>
  </div>
</template>

<script setup lang="ts">
/*
 * The trend's reading row (the admin dashboard, the admin and user usage pages, the user dashboard): the bucket under
 * the cursor (or the pinned one) — its time, whether it is still running, its figure, yesterday's at that hour, and the
 * metric's own parts (Token parts / the standard price / per minute).
 *
 * Round 18 (owner decision 5 「乙」, G7 不跳动): the row holds still while the cursor moves.
 * - One fixed line on a desktop, two on a phone; nothing wraps.
 * - Every part has a fixed slot (ReadSlot: the widest it can be over the whole view), and every part a view can show is
 *   always there: a part the read bucket lacks (yesterday's figure, the running tag, all of them on a bucket without
 *   data) keeps its place, invisible. Which parts a view has depends on the range, the metric and the data, never on
 *   the bucket read.
 * - A row too narrow for all of them hides parts in a fixed order (readFit.ts) — the qualifier, the hit rate, cache
 *   write, cache read, yesterday, output, input — from its width alone; the Token parts it hides stay one press away in
 *   the "…" menu at the row's end, with the read bucket's figures.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import type { MenuItem } from '@/components/ui/types'
import type { ReadHow } from '@/components/viz'
import type { TrendDataPoint } from '@/types'
import ReadSlot from './ReadSlot.vue'
import InsightTokenParts from './InsightTokenParts.vue'
import { NO_VALUE, compact, full, type MetricDef } from './insightFormat'
import { elapsedMinutes, hhmm, type SlotView } from './insightTime'
import { TOKEN_PARTS, TOKEN_PART_LABEL, partText, type TokenPart } from './tokenParts'
import { shapesOf, useReadFit } from './readFit'

const props = withDefaults(
  defineProps<{
    view: SlotView<TrendDataPoint>
    /** The slots' full labels (slotLabels(view).full) */
    labels: readonly string[]
    /** The bucket read (−1: none yet) and how (the pointer, or the pinned bucket) */
    idx: number
    how: ReadHow
    metric: MetricDef
    /** Yesterday per slot; null when the view has no comparison */
    compare: ReadonlyArray<TrendDataPoint | null> | null
    now: number
    part: TokenPart | null
    /** The class prefix of the parts (the pages' and theme's styles): dash-read or ux-read */
    prefix: 'dash-read' | 'ux-read'
    /** A word before the figure (the usage pages' "charged" under cost) */
    valueWord?: string
    /** The figure's ink (default: the metric's) */
    valueInk?: string
    /** Beside the running bucket's per-minute figure, the minutes it is taken over (the admin dashboard) */
    elapsedNote?: boolean
  }>(),
  { valueWord: undefined, valueInk: undefined, elapsedNote: false }
)
const emit = defineEmits<{ select: [part: TokenPart | null] }>()
const { t } = useI18n()

const row = computed(() => (props.idx >= 0 ? (props.view.live[props.idx] ?? null) : null))
const running = computed(() => props.idx === props.view.limit && props.view.partial)
const cmpRow = computed(() => (props.compare && props.idx >= 0 ? (props.compare[props.idx] ?? null) : null))
const minutes = computed(() => elapsedMinutes(props.view, props.idx, props.now))
/* Round 18 (owner: 「留白合理不夸张」): the running bucket's tag is the short word; its slot is reserved on every bucket (G7),
   so the long form ("进行中 · 截至 00:13", ~110px of blank beside a finished bucket) moved to the tag's tip. */
const tagText = computed(() => t('admin.insight.read.runningShort'))
const tagTitle = computed(() => t('admin.insight.read.running', { time: hhmm(new Date(props.now).toISOString()) ?? '' }))
const noData = computed(() => t('admin.insight.read.noData'))

/** Each slot's ghosts: the shapes of everything it can show over the view (not the bucket read). */
const g = computed(() => {
  const v = props.view
  const rows = v.live
  const { field, kind } = props.metric
  const parts = {} as Record<TokenPart, string[]>
  if (props.metric.id === 'tokens') for (const p of TOKEN_PARTS) parts[p] = shapesOf([...rows.map((r) => (r ? partText(r, p) : null)), NO_VALUE])
  return {
    time: shapesOf(props.labels),
    tag: v.partial ? shapesOf([tagText.value]) : [],
    value: shapesOf(rows.map((r) => (r ? full(r[field], kind) : null))),
    cmpWord: shapesOf([t('admin.insight.read.yesterday'), v.partial ? t('admin.insight.read.yesterdayWhole') : null]),
    cmp: props.compare ? shapesOf([...props.compare.map((r) => (r ? compact(r[field], kind) : null)), NO_VALUE]) : [],
    standard: props.metric.id === 'cost' ? shapesOf([...rows.map((r) => (r ? full(r.cost, 'money') : null)), NO_VALUE]) : [],
    perMinute:
      props.metric.id === 'requests' ? shapesOf([...rows.map((r, i) => (r ? full(r.requests / elapsedMinutes(v, i, props.now), 'requests') : null)), NO_VALUE]) : [],
    // A bucket the pointer can read without data shows "No data" in the value slot.
    none: rows.some((r) => !r),
    elapsed: props.elapsedNote && v.partial ? shapesOf([88, v.gran === 'day' ? 8888 : null].map((n) => (n == null ? null : t('admin.insight.read.byElapsed', { n })))) : [],
    parts
  }
})

const rowEl = ref<HTMLElement | null>(null)
/* What the row's layout depends on, never the bucket read: moving between buckets (with data or not) fits nothing again
   (a getter returning a new array refitted on every index change). */
const hasReading = computed(() => props.idx >= 0)
const layout = computed(() => [hasReading.value, props.metric.id, !!props.compare, props.view.partial, props.valueWord, noData.value, g.value])
const { hidden } = useReadFit(rowEl, () => layout.value)

/* The Token parts a narrow row hides, one press away */
const moreBtn = ref<HTMLElement | null>(null)
const moreOpen = ref(false)
const moreItems = computed<MenuItem[]>(() =>
  TOKEN_PARTS.filter((p) => hidden.value.includes(`part:${p}`)).map((p) => ({
    key: p,
    label: t(`admin.insight.read.${TOKEN_PART_LABEL[p]}`),
    meta: partText(row.value, p),
    checked: props.part === p
  }))
)
function pickMore(item: MenuItem) {
  const p = item.key as TokenPart
  emit('select', props.part === p ? null : p)
}
</script>

<style>
/*
 * The row takes the head's free width (the spacer after it gives way) and one fixed line; a part that would start a
 * second line is hidden instead (readFit.ts). A part a bucket lacks keeps its place, invisible ([data-blank]).
 */
.cell-head__read.rd {
  --rd-line: 24px;
  flex: 1 1 0; min-width: 0; height: var(--rd-line);
  flex-wrap: wrap; align-content: flex-start; row-gap: 0; overflow: visible;
}
.rd + .cell-head__spacer { display: none; }
.rd [data-off] { display: none !important; }
.rd [data-blank] { visibility: hidden; }
.rd .rd__none { color: var(--ink-3); font-family: var(--font-ui); font-size: var(--fs-small); font-weight: var(--fw-ui); letter-spacing: 0; }
.rd__more {
  all: unset; box-sizing: border-box; cursor: pointer; display: inline-grid; place-items: center; align-self: center;
  width: 24px; height: 24px; margin: 0 -4px; border-radius: var(--r-ctl); color: var(--ink-3);
}
.rd__more:hover { background: var(--surface-hover); color: var(--ink-1); }
.rd__more:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 0; }
.rd__more.is-on { color: var(--ink-1); background: var(--accent-soft); box-shadow: inset 0 -2px 0 var(--m-token); }
.rd__more svg { width: 14px; height: 14px; }
@media (pointer: coarse) {
  .cell-head__read.rd { --rd-line: 44px; }
  .rd__more { width: 44px; height: 44px; margin: 0 -10px; }
}
/* A phone: the row on a line of its own above the head's controls, two fixed lines */
@media (max-width: 820px) {
  .cell-head__read.rd { flex: 1 0 100%; height: calc(2 * var(--rd-line)); }
}
</style>
