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
 * Segmented control (theme/kit.css .seg, fx-liquid.css): a shallow well and one coloured drop under the chosen
 * option. The drop moves its position and width together; with the liquid layer it stretches and settles back, and
 * a press squeezes it. ←/→ move the choice; a disabled option is skipped and only reports the click.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { moveSegThumb } from '@/utils/liquidGlass'
import { isMotionReduced } from '@/composables/useAppearance'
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
let slide: Animation | null = null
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
  if (!animate || !prev || (prev.x === x && prev.w === w) || isMotionReduced() || typeof th.animate !== 'function') return
  slide?.cancel()
  if (moveSegThumb(el, th, prev.x, prev.w, x, w)) return
  // Without the liquid layer: position and width move together (FLIP on transform), 220ms --ease-move.
  slide = th.animate(
    [{ transform: `translateX(${prev.x}px) scaleX(${prev.w / w})` }, { transform: `translateX(${x}px) scaleX(1)` }],
    { duration: 220, easing: 'cubic-bezier(.77,0,.175,1)' }
  )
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
  slide?.cancel()
  if (frame) cancelAnimationFrame(frame)
})
</script>
