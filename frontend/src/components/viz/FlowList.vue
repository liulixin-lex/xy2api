<script setup lang="ts">
/**
 * FlowList — ribbons on the left, rows on the right; the list is the legend (the prototype's `XY.FlowList`,
 * kit/kpi.js). Used by the dashboard's model block and the usage page's distribution block, and open to the other
 * pages that need the same pairing.
 *
 * - Every ribbon lands centred on its row (same row height and top as the list).
 * - Hovering or keyboard-focusing a row previews it: the other rows and ribbons recede. `focus` keeps one row lit
 *   (e.g. the item the table is filtered on); `open` marks the row whose drawer is open.
 * - Round 18 (owner: one place, one field; G1/G4/G5/G7): a row reads the name, the list's figure and its share — no
 *   second line mixing other measures. The row's other figures (`details`, each with its label) are its tip (hover,
 *   focus, tap) and the drawer or page the row leads to. The name breaks only at its natural points for its kind
 *   (`nameKind`, or a row's `kind`: BreakText — a model or key name after "-", "_", ".", "/"; a group name never
 *   inside a word or brackets; an endpoint after "/" and ":"), normally on up to two lines. A name is always written
 *   whole (round 12's rule: text whole or not at all, never a "…"): one that needs a third line at this width makes
 *   every row of the list that much taller, and the ribbons follow. The rows' height is set from the names and the
 *   block's width only — never by a hover — so nothing in the list moves while a chart beside it is read.
 * - `swapKey`: a change cross-fades the block (range, metric or source changed); polling keeps it still.
 * - `icons`: a glyph at the row's end says what a press does (funnel = filters the table, arrow = opens the detail,
 *   chevron = lists the rest).
 * - `aux`: a row may carry a second action of its own (e.g. a row that filters the table also opens the users behind
 *   it): a button at the row's end, focusable, emitting `aux`.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import FlowRibbons from './FlowRibbons.vue'
import Icon from '@/components/icons/Icon.vue'
import BreakText from '@/components/common/BreakText.vue'
import { vTip, showTipNow, type TipContent } from '@/utils/tip'
import type { BreakKind } from '@/utils/breakText'

export type FlowAct = 'open' | 'filter' | 'drawer' | 'more' | 'none'

export interface FlowRow {
  id: string | number
  /** Breaks at its natural points for its kind (`kind`, else the list's `nameKind`); always written whole. */
  name: string
  /** The name's kind for its natural breaks (default: the list's `nameKind`). */
  kind?: BreakKind
  /** The main figure, formatted. */
  value: string
  /** The row's other figures, each with its label: its tip (round 18: not a second line on the row). */
  details?: ReadonlyArray<readonly [string, string]>
  /** A plain tip instead (e.g. the names an "other N" row holds). */
  meta?: string
  /** Share text; defaults to `share` as a percentage. */
  pct?: string | null
  /** 0–1: the ribbon's thickness. */
  share: number
  /** Any CSS colour (ribbon, key). */
  color: string
  /** What a press does; 'none' (or missing) leaves the row inert. */
  act?: FlowAct
  /** Overrides the end glyph. */
  icon?: 'filter' | 'chevronRight' | 'chevronDown'
  /** Accessible name for the row's action. */
  actLabel?: string
  /** A second action at the row's end (its accessible name and tip), emitted as `aux`. */
  aux?: { label: string }
}

type Id = string | number

const props = withDefaults(
  defineProps<{
    rows: readonly FlowRow[]
    rowH?: number
    rowTop?: number
    /** Ribbon width in px, or from the block's width. */
    ribbonWidth?: number | ((cellW: number) => number)
    /** The block whose width sets the ribbon width (default: the list's parent). */
    widthEl?: HTMLElement | null
    icons?: boolean
    focus?: Id | null
    open?: Id | null
    /** Changing it cross-fades the block. */
    swapKey?: string | number | null
    ariaLabel?: string
    /** The names' kind for their natural breaks: models 'slug' (the default), groups 'name', endpoints 'path'. */
    nameKind?: BreakKind
  }>(),
  { rowH: 46, rowTop: 6, ribbonWidth: undefined, widthEl: null, icons: false, focus: null, open: null, swapKey: null, ariaLabel: undefined, nameKind: 'slug' }
)

const emit = defineEmits<{
  pick: [row: FlowRow, el: HTMLElement]
  more: [row: FlowRow, el: HTMLElement]
  aux: [row: FlowRow, el: HTMLElement]
}>()

const ICON: Record<Exclude<FlowAct, 'none'>, 'filter' | 'chevronRight' | 'chevronDown'> = {
  filter: 'filter',
  drawer: 'chevronRight',
  open: 'chevronRight',
  more: 'chevronDown'
}

/** The least space a row keeps above and below its name or figures (the 46px row holds two 17px lines of name). */
const ROW_PAD = 4

const root = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const cellW = ref(0)
const preview = ref<Id | null>(null)
/** The rows' height: `rowH`, or taller when a name needs a third line at this width (fit). */
const fitH = ref(0)
const swapping = ref(false)

const live = (r: FlowRow) => !!r.act && r.act !== 'none'
const same = (a: Id | null | undefined, b: Id) => a != null && String(a) === String(b)

const rowHeight = computed(() => Math.max(props.rowH, fitH.value))
const rw = computed(() => {
  const w = cellW.value
  const o = props.ribbonWidth
  if (typeof o === 'function') return o(w)
  if (typeof o === 'number') return o
  return w > 480 ? 132 : w > 400 ? 112 : 92
})
const height = computed(() => props.rowTop * 2 + props.rows.length * rowHeight.value)
const ribbonItems = computed(() => props.rows.map((r) => ({ id: r.id, share: r.share, color: r.color })))
const hasFocus = computed(() => props.focus != null && props.rows.some((r) => same(props.focus, r.id)))
const dim = computed<Id | null>(() => preview.value ?? (hasFocus.value ? (props.focus as Id) : null))

const pctOf = (r: FlowRow) => (r.pct != null ? r.pct : `${(Math.max(0, r.share) * 100).toFixed(1)}%`)
/** The row's tip: its other figures as a labelled card (under its full name), or its plain note. */
const tipOf = (r: FlowRow): TipContent | '' => {
  if (r.details?.length) return { title: r.name, rows: r.details.map(([k, v]) => [k, v]) }
  return r.meta ?? ''
}
const kindOf = (r: FlowRow) => r.kind ?? props.nameKind
const iconOf = (r: FlowRow) => (r.icon ?? (live(r) ? ICON[r.act as Exclude<FlowAct, 'none'>] : null))

function measureWidth() {
  const host = props.widthEl ?? root.value?.parentElement ?? root.value
  cellW.value = host?.clientWidth ?? 0
}

/**
 * A part's height as laid out: its box's computed height, not its rect on screen. The rect goes through every transform
 * on the way, and a panel still sliding in (motion.css motion-enter, a translate easing out) read a 21px figure as
 * 21.00003px: the row came out 50px instead of 49 and the page 6px taller on some loads (rounds 19–21). Snapped to the
 * layout grid (1/64px), so the computed values' decimals add up exactly.
 */
function boxHeight(el: Element | null): number {
  if (!el) return 0
  const h = parseFloat(getComputedStyle(el).height)
  return Number.isFinite(h) ? Math.round(h * 64) / 64 : 0
}

/** The rows' height: two lines of name fit `rowH`; a name that needs a third line (or the figures) makes it taller. */
const rowHeights = new Map<string, number>()
async function fit() {
  await nextTick()
  const host = list.value
  if (!host || !host.isConnected || !host.getBoundingClientRect().width) return
  let need = 0
  const rows = host.querySelectorAll<HTMLElement>(':scope > .mrow-li > .mrow')
  for (const [i, el] of rows.entries()) {
    const key = textOf(props.rows[i])
    const known = rowHeights.get(key)
    if (known !== undefined) { need = Math.max(need, known); continue }
    const nm = el.querySelector<HTMLElement>('.mrow__nm')
    const fig = el.querySelector<HTMLElement>('.mrow__v')
    const pc = el.querySelector<HTMLElement>('.mrow__pc')
    const figs = boxHeight(fig) + boxHeight(pc) + 2
    const height = Math.max(boxHeight(nm), figs)
    if (rowHeights.size >= 128) rowHeights.clear()
    rowHeights.set(key, height)
    need = Math.max(need, height)
  }
  const h = need > 0 ? Math.ceil(need + 2 * ROW_PAD) : 0
  if (h !== fitH.value) fitH.value = h
}

function onOver(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return
  const r = (e.target as Element).closest<HTMLElement>('.mrow, .mrow__aux')
  if (r) preview.value = props.rows.find((x) => same(r.dataset.id, x.id))?.id ?? null
}
function onLeave(e: PointerEvent) {
  if (e.pointerType === 'mouse') preview.value = null
}
function onFocusIn(e: FocusEvent) {
  const r = (e.target as Element).closest<HTMLElement>('.mrow, .mrow__aux')
  if (r && r.matches(':focus-visible')) preview.value = props.rows.find((x) => same(r.dataset.id, x.id))?.id ?? null
}
function onFocusOut() {
  preview.value = null
}
function onClick(r: FlowRow, e: MouseEvent) {
  const el = e.currentTarget as HTMLElement
  if (!live(r)) {
    if (tipOf(r)) showTipNow(el)
    return
  }
  if (r.act === 'more') emit('more', r, el)
  else emit('pick', r, el)
}

let ro: ResizeObserver | null = null
let swapT: ReturnType<typeof setTimeout> | undefined
/** The block's width at the last fit: a height change alone (a neighbour growing the row) does not refit. */
let fitW = -1
const refit = () => {
  rowHeights.clear()
  measureWidth()
  void fit()
}

// Only what sets a row's size refits (round 11, M): the texts, the glyph at the end and the second action. A parent
// handing over new row objects with the same texts (the usage page does on every table page, sort and refresh) used
// to re-measure the block, from a pre-flush watcher that forced a layout of the page before it was patched: 77ms of
// script and 220ms of layout with 4x CPU on one page change. The fit runs after the patch, in the same tick, so the
// new texts are never painted unfitted.
const textOf = (r: FlowRow) => [r.name, kindOf(r), r.value, pctOf(r), r.act ?? '', r.icon ?? '', r.aux?.label ?? ''].join('\u0002')
const texts = computed(() => props.rows.map(textOf).join('\u0003'))
watch(texts, fit, { flush: 'post' })
watch([rw, () => props.icons], refit, { flush: 'post' })
watch(
  () => props.swapKey,
  (k, old) => {
    if (k === old || old === undefined) return
    swapping.value = false
    void nextTick(() => {
      swapping.value = true
      clearTimeout(swapT)
      swapT = setTimeout(() => (swapping.value = false), 260)
    })
  }
)

onMounted(() => {
  refit()
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width ?? 0
      if (Math.abs(w - fitW) < 0.5) return
      fitW = w
      refit()
    })
    const host = props.widthEl ?? root.value?.parentElement
    if (host) ro.observe(host)
  }
  document.fonts?.addEventListener?.('loadingdone', refit)
  void document.fonts?.ready.then(refit)
})
onBeforeUnmount(() => {
  document.fonts?.removeEventListener?.('loadingdone', refit)
  ro?.disconnect()
  clearTimeout(swapT)
})

defineExpose({ fit: refit })
</script>

<template>
  <div
    ref="root"
    class="flow"
    :class="{ 'flow--go': icons, 'is-swap': swapping }"
    :style="{ height: `${height}px`, '--rw': `${rw}px` }"
  >
    <FlowRibbons class="flow__ribbon" :items="ribbonItems" :row-h="rowHeight" :row-top="rowTop" :width="rw" :dim="dim" />
    <div
      ref="list"
      class="flow__rows"
      :class="{ 'is-previewing': preview != null, 'is-focused': hasFocus && preview == null }"
      role="list"
      :aria-label="ariaLabel"
      :style="{ top: `${rowTop}px` }"
      @pointerover="onOver"
      @pointerleave="onLeave"
      @focusin="onFocusIn"
      @focusout="onFocusOut"
    >
      <div v-for="r in rows" :key="r.id" class="mrow-li" :class="{ 'has-aux': !!r.aux }" role="listitem">
        <component
          :is="live(r) ? 'button' : 'div'"
          v-tip="tipOf(r)"
          :type="live(r) ? 'button' : undefined"
          class="mrow"
          :class="{
            'is-open': same(open, r.id),
            'is-on': same(focus, r.id),
            'is-hl': same(preview, r.id),
            'is-inert': !live(r),
            'has-tip': !!tipOf(r)
          }"
          :data-id="r.id"
          :data-act="live(r) ? r.act : undefined"
          :aria-pressed="r.act === 'filter' ? String(same(focus, r.id)) : undefined"
          :aria-label="live(r) && r.actLabel ? r.actLabel : undefined"
          :tabindex="!live(r) && tipOf(r) ? 0 : undefined"
          :style="{ '--c': r.color, height: `${rowHeight}px` }"
          @click="onClick(r, $event)"
        >
          <span class="mrow__nm"><i class="mrow__key"></i><span class="mrow__name" aria-hidden="true"><BreakText :text="r.name" :kind="kindOf(r)" /></span><span class="sr-only">{{ r.name }}</span></span>
          <span class="mrow__v num">{{ r.value }}</span>
          <span class="mrow__pc num">{{ pctOf(r) }}</span>
          <span v-if="icons" class="mrow__go" aria-hidden="true"><Icon v-if="iconOf(r)" :name="iconOf(r)!" size="xs" /></span>
        </component>
        <button
          v-if="r.aux"
          v-tip="r.aux.label"
          type="button"
          class="mrow__aux"
          :class="{ 'is-hl': same(preview, r.id) }"
          :data-id="r.id"
          :aria-label="r.aux.label"
          @click="emit('aux', r, $event.currentTarget as HTMLElement)"
        >
          <Icon name="users" size="xs" />
        </button>
      </div>
    </div>
  </div>
</template>

<style>
/* Ported from the prototype's kit.css (.flow / .mrow). Class names stay theirs: theme/fx-typeset.css styles them. */
.flow { position: relative; margin: 2px 0 10px; }
.flow.is-swap { animation: flow-swap var(--motion-fade, 180ms) var(--ease-out); }
@keyframes flow-swap { from { opacity: 0.25; } }
.flow__ribbon { position: absolute; left: var(--cell-pad-x); top: 0; overflow: visible; }
.flow__rows { position: absolute; left: calc(var(--cell-pad-x) + var(--rw, 112px)); right: 0; top: 0; }
/* Round 18: the name on the left (one or two lines, centred), the figure over its share on the right */
.mrow {
  all: unset; box-sizing: border-box; position: relative; width: 100%;
  display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: auto auto; align-content: center; column-gap: 12px; row-gap: 2px;
  padding: 0 var(--cell-pad-x) 0 12px; border-top: 1px solid var(--line);
  /* Round 11 review 10: only opacity eases (the preview dimming); the highlight's colour switches with the state. */
  transition: opacity var(--motion-fast) var(--ease-out);
}
.flow--go .mrow { grid-template-columns: minmax(0, 1fr) auto 12px; column-gap: 8px; padding-right: calc(var(--cell-pad-x) - 6px); }
.mrow-li { position: relative; }
.mrow-li:first-child > .mrow { border-top-color: transparent; }
.flow .mrow-li.has-aux > .mrow { padding-right: calc(var(--cell-pad-x) + 34px); }
.mrow__aux {
  all: unset; box-sizing: border-box; position: absolute; top: 1px; right: calc(var(--cell-pad-x) - 8px); bottom: 0; width: 36px;
  display: grid; place-items: center; color: var(--ink-3); cursor: pointer; border-radius: var(--r-ctl);
  transition: opacity var(--motion-fast) var(--ease-out);
}
.mrow__aux:hover { background: var(--surface-hover); color: var(--ink-1); }
.mrow__aux:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; color: var(--ink-1); }
.mrow__aux svg { width: 14px; height: 14px; }
.flow__rows.is-previewing .mrow__aux:not(.is-hl) { opacity: 0.38; }
@media (pointer: coarse) {
  .mrow__aux { width: 44px; }
  .flow .mrow-li.has-aux > .mrow { padding-right: calc(var(--cell-pad-x) + 42px); }
}
button.mrow { cursor: pointer; }
button.mrow:hover { background: var(--surface-hover); }
.mrow:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
.flow__rows.is-previewing .mrow:not(.is-hl) { opacity: 0.38; }
.flow__rows.is-focused .mrow:not(.is-on) { opacity: 0.55; }
.mrow.is-open, .mrow.is-on { background: var(--accent-soft); opacity: 1; }
.mrow.is-open::before, .mrow.is-on::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 2px; background: var(--accent); }
.mrow.is-inert .mrow__name, .mrow.is-inert .mrow__v { color: var(--ink-3); }
.mrow__nm {
  grid-column: 1; grid-row: 1 / span 2; align-self: center;
  display: flex; align-items: flex-start; gap: 8px; min-width: 0; font-size: var(--fs-ui); font-weight: var(--fw-medium); color: var(--ink-1);
}
.mrow__key { width: 7px; height: 7px; margin-top: 5px; background: var(--c); flex: none; }
/* Breaks only at its kind's natural points (BreakText); a CJK word stays whole (keep-all); a single piece wider than
   the column is the one case that breaks inside (break-word). A name is written whole; past two lines its row grows. */
.mrow__name { min-width: 0; line-height: 17px; word-break: keep-all; overflow-wrap: break-word; }
/* A piece wider than the whole name column (a long bracket kept whole) breaks inside as a last resort, so it never runs
   into the figure and share beside it (re-check #2); pieces that fit on a line of their own still never break. */
.mrow__name .bt-seg { white-space: pre-wrap; }
.mrow__name .bt { overflow-wrap: break-word; }
.mrow__v { grid-column: 2; grid-row: 1; align-self: end; font-size: var(--fs-ui); color: var(--ink-1); text-align: right; font-weight: var(--fw-medium); white-space: nowrap; }
.mrow.has-tip:not(button) { cursor: help; }
.mrow__pc { grid-column: 2; grid-row: 2; align-self: start; font-size: var(--fs-micro); color: var(--ink-3); text-align: right; white-space: nowrap; }
.mrow__go { grid-column: 3; grid-row: 1 / span 2; display: grid; place-items: center; color: var(--ink-4); transition: opacity var(--motion-fast) var(--ease-out); }
.mrow__go svg { width: 12px; height: 12px; }
button.mrow:hover .mrow__go, .mrow.is-on .mrow__go { color: var(--accent-ink); }
/* Round 11 D2: with a mouse the glyph shows on the row under the pointer, the focused row and the row in force, not a
   column of the same funnel down every row; its column keeps its width. Touch keeps it, there is no hover to find it. */
@media (hover: hover) and (pointer: fine) {
  .mrow__go { opacity: 0; }
  button.mrow:hover .mrow__go, .mrow:focus-visible .mrow__go, .mrow.is-on .mrow__go, .mrow.is-hl .mrow__go { opacity: 1; }
}
:root[data-motion="reduce"] .flow.is-swap, :root[data-static] .flow.is-swap { animation: none; }
</style>
