<script setup lang="ts">
/**
 * FlowList — ribbons on the left, rows on the right; the list is the legend (the prototype's `XY.FlowList`,
 * kit/kpi.js). Used by the dashboard's model block and the usage page's distribution block, and open to the other
 * pages that need the same pairing.
 *
 * - Every ribbon lands centred on its row (same row height and top as the list).
 * - Hovering or keyboard-focusing a row previews it: the other rows and ribbons recede. `focus` keeps one row lit
 *   (e.g. the item the table is filtered on); `open` marks the row whose drawer is open.
 * - Text is never cut (T1). The name is written in full: when it does not fit one line it takes two, and the small
 *   line under it folds away. The small line folds whole segments (" · ", or the names of "其他 N 个" at "、") from the
 *   end, the same depth for every ordinary row so the columns stay aligned; what was folded is in the row's tip
 *   (hover, focus, tap). Rows that act (open a drawer, filter, list the rest) show the full text where they lead.
 * - `swapKey`: a change cross-fades the block (range, metric or source changed); polling keeps it still.
 * - `icons`: a glyph at the row's end says what a press does (funnel = filters the table, arrow = opens the detail,
 *   chevron = lists the rest).
 * - `aux`: a row may carry a second action of its own (e.g. a row that filters the table also opens the users behind
 *   it): a button at the row's end, focusable, emitting `aux`.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import FlowRibbons from './FlowRibbons.vue'
import Icon from '@/components/icons/Icon.vue'
import { vTip, showTipNow } from '@/utils/tip'
import { metaAlternatives } from './core/flowFit'

export type FlowAct = 'open' | 'filter' | 'drawer' | 'more' | 'none'

export interface FlowRow {
  id: string | number
  /** Written in full; two lines when one does not fit. */
  name: string
  /** The main figure, formatted. */
  value: string
  /** The small line: segments joined by " · " (or names by "、" ending in " 等"). */
  meta?: string
  /** Explicit fold steps for the small line, longest first (overrides the separators). */
  metaAlts?: string[]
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
  }>(),
  { rowH: 46, rowTop: 6, ribbonWidth: undefined, widthEl: null, icons: false, focus: null, open: null, swapKey: null, ariaLabel: undefined }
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

const root = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const cellW = ref(0)
const preview = ref<Id | null>(null)
/** Per row: which fold step of the small line is shown, whether the name takes two lines. */
const fold = ref<number[]>([])
const wrap = ref<boolean[]>([])
const swapping = ref(false)

const live = (r: FlowRow) => !!r.act && r.act !== 'none'
const same = (a: Id | null | undefined, b: Id) => a != null && String(a) === String(b)

const rw = computed(() => {
  const w = cellW.value
  const o = props.ribbonWidth
  if (typeof o === 'function') return o(w)
  if (typeof o === 'number') return o
  return w > 480 ? 132 : w > 400 ? 112 : 92
})
const height = computed(() => props.rowTop * 2 + props.rows.length * props.rowH)
const ribbonItems = computed(() => props.rows.map((r) => ({ id: r.id, share: r.share, color: r.color })))
const hasFocus = computed(() => props.focus != null && props.rows.some((r) => same(props.focus, r.id)))
const dim = computed<Id | null>(() => preview.value ?? (hasFocus.value ? (props.focus as Id) : null))
const alts = computed(() => props.rows.map((r) => metaAlternatives(r)))

const pctOf = (r: FlowRow) => (r.pct != null ? r.pct : `${(Math.max(0, r.share) * 100).toFixed(1)}%`)
const metaShown = (i: number) => {
  const a = alts.value[i] ?? ['']
  if (wrap.value[i]) return ''
  return a[Math.min(fold.value[i] ?? 0, a.length - 1)] ?? ''
}
/** The row's tip: the full small line, only when part of it is folded away. */
const tipOf = (i: number) => {
  const a = alts.value[i] ?? ['']
  const k = wrap.value[i] ? a.length - 1 : (fold.value[i] ?? 0)
  return k > 0 && a[0] ? a[0] : ''
}
const iconOf = (r: FlowRow) => (r.icon ?? (live(r) ? ICON[r.act as Exclude<FlowAct, 'none'>] : null))

function measureWidth() {
  const host = props.widthEl ?? root.value?.parentElement ?? root.value
  cellW.value = host?.clientWidth ?? 0
}

function natW(el: Element) {
  const r = document.createRange()
  r.selectNodeContents(el)
  return r.getBoundingClientRect().width
}
function boxW(el: HTMLElement) {
  const cs = getComputedStyle(el)
  return el.getBoundingClientRect().width - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0')
}

/**
 * Picks the fold step of every row: a name that does not fit takes two lines (its small line folds whole); ordinary
 * rows fold their small line to the same depth; rows with their own steps ("其他") fold on their own.
 */
async function fit() {
  // Measure from the unfolded state: every name on one line, every small line whole.
  wrap.value = props.rows.map(() => false)
  fold.value = props.rows.map(() => 0)
  await nextTick()
  const host = list.value
  if (!host || !host.isConnected || !host.getBoundingClientRect().width) return
  const els = Array.from(host.querySelectorAll<HTMLElement>(':scope > .mrow-li > .mrow'))
  const need: number[] = []
  const wr: boolean[] = []
  els.forEach((el, i) => {
    const a = alts.value[i] ?? ['']
    const nm = el.querySelector<HTMLElement>('.mrow__name')
    const mt = el.querySelector<HTMLElement>('.mrow__mt')
    if (!nm || !mt) {
      need.push(0)
      wr.push(false)
      return
    }
    const w2 = natW(nm) > boxW(nm) + 0.01
    wr.push(w2)
    if (w2) {
      need.push(a.length - 1)
      return
    }
    const w = boxW(mt)
    let k = 0
    const keep = mt.textContent
    while (k < a.length - 1) {
      mt.textContent = a[k]
      if (natW(mt) <= w + 0.01) break
      k++
    }
    mt.textContent = keep
    need.push(k)
  })
  const own = (i: number) => !!props.rows[i]?.metaAlts || (props.rows[i]?.meta ?? '').includes('、')
  let level = 0
  need.forEach((k, i) => {
    if (!own(i) && !wr[i]) level = Math.max(level, k)
  })
  fold.value = need.map((k, i) => (own(i) || wr[i] ? k : Math.min(Math.max(level, k), (alts.value[i]?.length ?? 1) - 1)))
  wrap.value = wr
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
    if (tipOf(props.rows.indexOf(r))) showTipNow(el)
    return
  }
  if (r.act === 'more') emit('more', r, el)
  else emit('pick', r, el)
}

let ro: ResizeObserver | null = null
let swapT: ReturnType<typeof setTimeout> | undefined
const refit = () => {
  measureWidth()
  void fit()
}

// Only what sets a row's width refits (round 11, M): the texts, the glyph at the end and the second action. A parent
// handing over new row objects with the same texts (the usage page does on every table page, sort and refresh) used
// to re-measure the block, from a pre-flush watcher that forced a layout of the page before it was patched: 77ms of
// script and 220ms of layout with 4x CPU on one page change. The fit runs after the patch, in the same tick, so the
// new texts are never painted unfitted.
const textOf = (r: FlowRow) =>
  [r.name, r.value, r.meta ?? '', (r.metaAlts ?? []).join('\u0001'), r.pct ?? '', r.act ?? '', r.icon ?? '', r.aux?.label ?? ''].join('\u0002')
const texts = computed(() => props.rows.map(textOf).join('\u0003'))
watch(texts, refit, { flush: 'post' })
watch(rw, () => void fit())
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
    ro = new ResizeObserver(refit)
    const host = props.widthEl ?? root.value?.parentElement
    if (host) ro.observe(host)
  }
  void document.fonts?.ready.then(refit)
})
onBeforeUnmount(() => {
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
    <FlowRibbons class="flow__ribbon" :items="ribbonItems" :row-h="rowH" :row-top="rowTop" :width="rw" :dim="dim" />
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
      <div v-for="(r, i) in rows" :key="r.id" class="mrow-li" :class="{ 'has-aux': !!r.aux }" role="listitem">
        <component
          :is="live(r) ? 'button' : 'div'"
          v-tip="tipOf(i)"
          :type="live(r) ? 'button' : undefined"
          class="mrow"
          :class="{
            'is-open': same(open, r.id),
            'is-on': same(focus, r.id),
            'is-hl': same(preview, r.id),
            'is-inert': !live(r),
            'is-wrap': wrap[i],
            'is-cut': !!tipOf(i)
          }"
          :data-id="r.id"
          :data-act="live(r) ? r.act : undefined"
          :aria-pressed="r.act === 'filter' ? String(same(focus, r.id)) : undefined"
          :aria-label="live(r) && r.actLabel ? r.actLabel : undefined"
          :tabindex="!live(r) && tipOf(i) ? 0 : undefined"
          :style="{ '--c': r.color, height: `${rowH}px` }"
          @click="onClick(r, $event)"
        >
          <span class="mrow__nm"><i class="mrow__key"></i><span class="mrow__name">{{ r.name }}</span></span>
          <span class="mrow__v num">{{ r.value }}</span>
          <span class="mrow__mt num">{{ metaShown(i) }}</span>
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
.mrow__nm { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: var(--fs-ui); font-weight: var(--fw-medium); color: var(--ink-1); }
.mrow__key { width: 7px; height: 7px; background: var(--c); flex: none; }
.mrow__name { min-width: 0; overflow-wrap: anywhere; }
.mrow:not(.is-wrap) .mrow__name { white-space: nowrap; }
.mrow__v { font-size: var(--fs-ui); color: var(--ink-1); text-align: right; font-weight: var(--fw-medium); white-space: nowrap; }
.mrow__mt { font-size: var(--fs-micro); color: var(--ink-3); padding-left: 15px; white-space: nowrap; min-width: 0; }
.mrow.is-wrap .mrow__nm { grid-row: span 2; align-items: flex-start; }
.mrow.is-wrap .mrow__key { margin-top: 5px; }
.mrow.is-wrap .mrow__name { line-height: 17px; }
.mrow.is-wrap .mrow__mt { display: none; }
div.mrow.is-cut { cursor: help; }
.mrow__pc { font-size: var(--fs-micro); color: var(--ink-3); text-align: right; white-space: nowrap; }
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
