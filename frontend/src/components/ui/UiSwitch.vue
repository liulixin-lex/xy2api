<template>
  <button
    ref="el"
    type="button"
    role="switch"
    class="tgl"
    :class="{ 'tgl--neutral': tone === 'neutral', 'tgl--sm': size === 'sm' }"
    :aria-checked="modelValue ? 'true' : 'false'"
    :aria-label="ariaLabel"
    :disabled="disabled"
    @click="toggle"
    @pointerdown="hold"
    @pointerup="letGo"
    @pointerleave="letGo"
    @pointercancel="letGo"
  >
    <span class="tgl__track"><span class="tgl__knob"></span></span>
    <span v-if="label" class="tgl__label">{{ label }}</span>
  </button>
</template>

<script setup lang="ts">
/*
 * The redesign's switch (theme/kit.css .tgl): a track and a knob. The knob moves on the fast spring
 * (utils/interactionSpring.ts): held down it stretches toward its way out, let go it springs back, and a change, from a
 * click or from outside, carries it across from wherever it is, at the speed it has. tone="neutral" is for columns where
 * on is the normal state (ink, not the accent). With reduced motion the knob is placed at once by the stylesheet.
 */
import { onBeforeUnmount, ref, watch } from 'vue'
import { createSpring, motionAllowed } from '@/utils/interactionSpring'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    label?: string
    ariaLabel?: string
    tone?: 'accent' | 'neutral'
    size?: 'md' | 'sm'
    disabled?: boolean
  }>(),
  { label: undefined, ariaLabel: undefined, tone: 'accent', size: 'md', disabled: false }
)

const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void }>()

const el = ref<HTMLButtonElement | null>(null)
/** How far a held knob stretches (from its outer edge, so it never leaves the track). */
const STRETCH = 1.25

const spring = createSpring()
/** Where the knob is headed: x in px and its horizontal scale. */
let pose = { x: 0, s: 1 }
let held = false

function knob() {
  return el.value?.querySelector<HTMLElement>('.tgl__knob') ?? null
}
/** The knob's resting pose for a state. */
function rest(k: HTMLElement, on: boolean, s = 1) {
  const track = k.parentElement as HTMLElement
  const travel = Math.max(0, track.clientWidth - k.offsetWidth - 2 * k.offsetLeft)
  return { x: on ? travel - (s - 1) * k.offsetWidth : 0, s }
}

/** Springs the knob to its pose for `on` (stretched by `s`), from where it is now. `pose` must be where it is. */
function go(on: boolean, s: number) {
  const k = knob()
  if (!k) return
  if (!motionAllowed() || typeof k.animate !== 'function') {
    spring.cancel()
    k.style.transform = ''
    pose = rest(k, on)
    return
  }
  const start = [pose.x, pose.s]
  pose = rest(k, on, s)
  k.style.transformOrigin = '0 50%'
  // The stylesheet places a knob at rest; a stretched one keeps its pose inline until it is let go.
  k.style.transform = s === 1 ? '' : `translateX(${pose.x}px) scaleX(${s})`
  spring.move(k, start, [pose.x, pose.s], 'elastic', ([x, sx]) => `translateX(${x}px) scaleX(${sx})`)
}

function hold(event: PointerEvent) {
  if (props.disabled || event.button !== 0 || held) return
  const k = knob()
  if (!k) return
  if (!spring.running) pose = rest(k, props.modelValue)
  held = true
  go(props.modelValue, STRETCH)
}

function letGo() {
  if (!held) return
  held = false
  // A click follows the release: let its change (if any) carry the knob; otherwise it springs back where it was.
  requestAnimationFrame(() => {
    if (!held && pose.s !== 1) go(props.modelValue, 1)
  })
}

function toggle() {
  if (props.disabled) return
  emit('update:modelValue', !props.modelValue)
}

watch(
  () => props.modelValue,
  (on) => {
    held = false
    const k = knob()
    if (!k) return
    if (!spring.running && pose.s === 1) pose = rest(k, !on)
    go(on, 1)
  },
  { flush: 'post' }
)

onBeforeUnmount(() => spring.cancel())
</script>
