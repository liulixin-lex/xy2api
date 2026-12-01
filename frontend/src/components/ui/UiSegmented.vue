<template>
  <div
    ref="root"
    class="seg"
    :class="{ 'seg--sm': size === 'sm' }"
    role="radiogroup"
    :aria-label="ariaLabel"
    @keydown="onKeydown"
  >
    <span ref="thumb" class="seg__thumb" aria-hidden="true"></span>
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
      :tabindex="op === tabStop ? 0 : -1"
      :title="op.title"
      @click="pick(op)"
    >
      <span class="seg__label">{{ op.label }}</span>
    </button>
  </div>
</template>

<script setup lang="ts" generic="T extends string | number">
/*
 * Segmented control (theme/kit.css .seg): a well and one coloured thumb under the chosen option. The thumb slides its
 * position and width together on the standard spring (utils/interactionSpring.ts); a new choice mid-way carries on from
 * where it is and how fast it goes. The chosen option's colour changes at once. ←/→ move the choice; a disabled option
 * is skipped and only reports the click. With reduced motion the thumb is placed at once.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createSpring, motionAllowed } from '@/utils/interactionSpring'
import type { SegmentedOption } from './types'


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

function onKeydown(e: KeyboardEvent) {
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
