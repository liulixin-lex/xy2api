<template>
  <div
    ref="root"
    class="seg"
    :class="{ 'seg--sm': size === 'sm', 'seg--folded': folded }"
    :role="folded ? undefined : 'radiogroup'"
    :aria-label="folded ? undefined : ariaLabel"
    @keydown="onKeydown"
  >
    <span ref="thumb" class="seg__thumb" aria-hidden="true"></span>
    <!-- Folded in the page bar (round 19): the chosen option alone and a chevron; it opens a menu of them all -->
    <button
      v-if="folded"
      ref="foldBtn"
      type="button"
      class="seg__opt seg__fold"
      aria-haspopup="menu"
      :aria-expanded="foldOpen ? 'true' : 'false'"
      :aria-label="ariaLabel ? `${ariaLabel}: ${chosen?.label ?? ''}` : undefined"
      :title="chosen?.title"
      data-test="seg-fold"
      @click="foldOpen = !foldOpen"
      @keydown="onFoldKeydown"
    >
      <span class="seg__label">{{ chosen?.label }}</span>
      <Icon name="chevronDown" size="xs" class="seg__caret" />
    </button>
    <button
      v-for="op in options"
      :key="String(op.value)"
      type="button"
      role="radio"
      class="seg__opt"
      :data-value="String(op.value)"
      :data-cat="op.tone || undefined"
      :aria-checked="isOn(op) ? 'true' : 'false'"
      :aria-disabled="op.disabled ? 'true' : undefined"
      :aria-hidden="folded ? 'true' : undefined"
      :tabindex="!folded && op === tabStop ? 0 : -1"
      :title="op.title"
      @click="pick(op)"
    >
      <span class="seg__label">{{ op.label }}</span>
    </button>
    <UiMenu
      v-if="folded"
      v-model:open="foldOpen"
      :anchor="foldBtn"
      :items="foldItems"
      placement="bottom-start"
      :aria-label="ariaLabel"
      @select="onFoldPick"
    />
  </div>
</template>

<script setup lang="ts" generic="T extends string | number">
/*
 * Segmented control (theme/kit.css .seg): a well and one coloured thumb under the chosen option. The thumb slides its
 * position and width together on the standard spring (utils/interactionSpring.ts); a new choice mid-way carries on from
 * where it is and how fast it goes. The chosen option's colour changes at once. ←/→ move the choice; a disabled option
 * is skipped and only reports the click. With reduced motion the thumb is placed at once.
 *
 * Round 19 (item 5): in the page bar's scope slot, once the header has folded everything else and the bar is still
 * short of room (shellBar rangeFolded), the control shows the chosen option alone with a chevron; it opens a menu of
 * all the options, the chosen one marked. A pick clicks the hidden option itself, so the page's own click handlers
 * (InsightRange's "custom" popover, the ops board's) run as they do on a real press, and a popover a page anchors on an
 * option still has a box: the hidden options stay laid out, invisible, under the folded button.
 */
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createSpring, motionAllowed } from '@/utils/interactionSpring'
import Icon from '@/components/icons/Icon.vue'
import UiMenu from './UiMenu.vue'
import { SHELL_BAR_KEY } from '@/components/layout/shellBar'
import type { MenuItem, SegmentedOption } from './types'


const props = withDefaults(
  defineProps<{
    modelValue: T
    options: SegmentedOption<T>[]
    size?: 'md' | 'sm'
    ariaLabel?: string
  }>(),
  { size: 'md', ariaLabel: undefined }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: T): void
  /** A disabled option was clicked */
  (e: 'disabled', value: T): void
}>()

const root = ref<HTMLElement | null>(null)
const thumb = ref<HTMLElement | null>(null)
let placed: { x: number; w: number } | null = null
const slide = createSpring()
let observer: ResizeObserver | null = null

const isOn = (op: SegmentedOption<T>) => op.value === props.modelValue
/** The option that takes Tab: the chosen one, or the first enabled one while none is. */
const tabStop = computed(() => props.options.find(isOn) ?? props.options.find((o) => !o.disabled))

function pick(op: SegmentedOption<T>) {
  if (op.disabled) {
    emit('disabled', op.value)
    return
  }
  if (!isOn(op)) emit('update:modelValue', op.value)
}

/* ---- Folded in the page bar (round 19) ---- */
const bar = inject(SHELL_BAR_KEY, null)
/** In the header's scope slot (PageBar teleports it there): known once mounted */
const inBar = ref(false)
const folded = computed(() => inBar.value && !!bar?.state.rangeFolded)
const foldOpen = ref(false)
const foldBtn = ref<HTMLButtonElement | null>(null)
const chosen = computed(() => props.options.find(isOn))
const foldItems = computed<MenuItem[]>(() =>
  props.options.map((o) => ({ key: String(o.value), label: o.label, checked: isOn(o), disabled: o.disabled }))
)
// A full refit of the bar replays its levels from the unfolded one within a frame: only a control still unfolded a frame
// later closes its menu (a real widening), so a refit under an open menu does not shut it.
// Round 19 (review): focus on a control that folding hides (an option, or the folded button as the bar unfolds) would
// fall to the page's body: it moves to what stands in its place.
watch(folded, (f) => {
  const held = !!root.value?.contains(document.activeElement)
  if (!f) requestAnimationFrame(() => !folded.value && (foldOpen.value = false))
  if (held) {
    void nextTick(() =>
      (f ? foldBtn.value : root.value?.querySelector<HTMLElement>('.seg__opt[aria-checked="true"]'))?.focus({ preventScroll: true })
    )
  }
})
function onFoldKeydown(e: KeyboardEvent) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  foldOpen.value = true
}
function onFoldPick(item: MenuItem) {
  const btn = root.value?.querySelector<HTMLElement>(`.seg__opt[data-value="${CSS.escape(item.key)}"]`)
  // Focus back on the folded button first (the menu item it was on goes with the menu); a popover the click opens
  // then takes it from there.
  foldBtn.value?.focus({ preventScroll: true })
  btn?.click()
}

function onKeydown(e: KeyboardEvent) {
  if (folded.value) return
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  const live = props.options.filter((o) => !o.disabled)
  if (!live.length) return
  e.preventDefault()
  const i = live.findIndex(isOn)
  // From no enabled choice, Left lands on the last option and Right on the first.
  const next = i < 0
    ? live[e.key === 'ArrowLeft' ? live.length - 1 : 0]
    : live[(i + (e.key === 'ArrowLeft' ? -1 : 1) + live.length) % live.length]
  emit('update:modelValue', next.value)
  void nextTick(() => root.value?.querySelector<HTMLElement>(`.seg__opt[data-value="${CSS.escape(String(next.value))}"]`)?.focus())
}

/** Puts the thumb under the chosen option; `animate` slides it there from where it was. */
function place(animate: boolean) {
  const el = root.value
  const th = thumb.value
  if (!el || !th) return
  const btn = el.querySelector<HTMLElement>('.seg__opt[aria-checked="true"]')
  if (!btn || !btn.offsetWidth) {
    th.style.opacity = '0'
    return
  }
  th.style.opacity = '1'
  const x = btn.offsetLeft
  const w = btn.offsetWidth
  const prev = placed
  th.style.width = `${w}px`
  th.style.transform = `translateX(${x}px)`
  placed = { x, w }
  if (!prev || (prev.x === x && prev.w === w)) return
  if (!animate || !motionAllowed() || typeof th.animate !== 'function') {
    slide.cancel()
    return
  }
  // Round 14: the elastic spring overshoots about 7% of the move; the thumb's edges are held inside the options' run so
  // a long jump bounces without the thumb poking out of the control.
  const opts = el.querySelectorAll<HTMLElement>('.seg__opt')
  const first = opts[0]
  const last = opts[opts.length - 1]
  const minX = first ? first.offsetLeft : -Infinity
  const maxX = last ? last.offsetLeft + last.offsetWidth : Infinity
  slide.move(th, [prev.x, prev.w], [x, w], 'elastic', ([left, width]) => {
    const l = Math.max(minX, left)
    const r = Math.min(maxX, left + width)
    return 'translateX(' + l + 'px) scaleX(' + Math.max(0, r - l) / w + ')'
  })
}

/* The thumb is measured in the next frame, with the frame's own layout, never right after the choice changes: a page
   that re-renders on that change (a filter switching a whole-page table) would otherwise lay out twice. Mounting, a
   resize and the fonts arriving go through the same frame. */
let frame = 0
let frameAnimates = false
function placeSoon(animate: boolean) {
  frameAnimates = frameAnimates || animate
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    const a = frameAnimates
    frameAnimates = false
    place(a)
  })
}
watch(
  () => props.modelValue,
  () => placeSoon(true)
)
watch(
  () => props.options.map((o) => `${o.value}:${o.label}`).join('|'),
  () => placeSoon(false)
)

onMounted(() => {
  inBar.value = !!bar && !!root.value?.closest('.cbar__scope')
  placeSoon(false)
  if (typeof ResizeObserver !== 'undefined' && root.value) {
    observer = new ResizeObserver(() => placeSoon(false))
    observer.observe(root.value)
  }
  // Web fonts change the labels' widths once they arrive.
  void document.fonts?.ready.then(() => placeSoon(false))
})

onBeforeUnmount(() => {
  observer?.disconnect()
  slide.cancel()
  if (frame) cancelAnimationFrame(frame)
})
</script>

<style scoped>
/* Folded (round 19): the button wears the chosen option's thumb; the options stay laid out, unseen, under it (a page's
   popover anchored on one still has a box there) and give the run no width. Each is held to the button's box (left and
   right): a longer one ran past the bar's end, and the bar read that as overflow and folded further (the English
   channel monitor at 821px). */
.seg--folded > .seg__thumb {
  display: none;
}
.seg--folded > .seg__opt:not(.seg__fold) {
  position: absolute;
  left: 2px;
  right: 2px;
  top: 2px;
  overflow: hidden;
  visibility: hidden;
  pointer-events: none;
}
.seg--folded > .seg__fold {
  gap: 2px;
  padding-right: 8px;
  border-radius: var(--seg-thumb-radius);
  background: var(--seg-thumb-bg, var(--ink-1));
  color: var(--seg-thumb-ink, var(--ink-inverse));
}
.seg--folded > .seg__fold:hover {
  color: var(--seg-thumb-ink, var(--ink-inverse));
}
.seg__fold .seg__caret {
  margin: 0 0 0 3px;
  opacity: 0.75;
}
.seg__fold[aria-expanded='true'] .seg__caret {
  transform: rotate(180deg);
}
</style>
