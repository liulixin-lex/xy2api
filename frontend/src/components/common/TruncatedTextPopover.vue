<template>
  <span
    ref="rootRef"
    class="ttp"
    :class="{ 'is-folded': folded }"
    :tabindex="folded ? 0 : undefined"
    :role="folded ? 'button' : undefined"
    :aria-label="folded ? text : undefined"
    :aria-expanded="folded ? (popoverStyle ? 'true' : 'false') : undefined"
    @pointerenter="onPointerEnter"
    @pointerleave="onPointerLeave"
    @pointerdown="onPointerDown"
    @focus="onFocus"
    @blur="close"
    @click="onClick"
    @keydown="onKeydown"
  ><span class="ttp__text">{{ shown }}</span><Icon
      v-if="folded"
      name="infoCircle"
      size="xs"
      class="ttp__more"
      aria-hidden="true"
    /><span ref="probeRef" class="ttp__probe" aria-hidden="true"></span><Teleport to="body">
      <div
        v-if="popoverStyle"
        data-test="truncated-text-popover"
        role="tooltip"
        class="ttp-pop"
        :style="popoverStyle"
      >{{ text }}</div>
    </Teleport></span>
</template>

<script setup lang="ts">
/*
 * Secondary text in a fixed number of lines (the caller's line-clamp-N class) with no "…": the text is split into whole
 * segments (lines and sentences) and as many as fit in those lines show; the rest is folded away whole, and the full
 * text opens in a float (a small info mark says something is folded). Without `enabled` there is no float, so nothing
 * folds: the whole text shows. One root element, always laid out, so the caller's classes land on the text and its width
 * can always be measured.
 *
 * The float: a mouse opens it on hover and closes it on leave; keyboard focus opens it, Enter or Space toggles it; a tap
 * (or a click) opens it — never closes it, so a touch's compatibility mouse and focus events cannot undo the tap; a press
 * elsewhere, Escape, a scroll or blur close it.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from '@/components/icons/Icon.vue'
import { foldSegments } from './truncatedText'

const props = withDefaults(defineProps<{
  text: string
  enabled?: boolean
}>(), {
  enabled: false
})

const POPOVER_GAP = 6
const VIEWPORT_MARGIN = 8
const rootRef = ref<HTMLElement | null>(null)
const probeRef = ref<HTMLElement | null>(null)
const popoverStyle = ref<Record<string, string> | null>(null)
/** How many of the text's segments show; the rest are folded. */
const segments = computed(() => foldSegments(props.text))
const count = ref(Number.POSITIVE_INFINITY)
const folded = computed(() => props.enabled && count.value < segments.value.length)
const shown = computed(() => segments.value.slice(0, count.value).join('').replace(/\s+$/, ''))

/** The caller's line budget: line-clamp-N on the root; none = every segment shows. */
function lineBudget(el: HTMLElement): number {
  const m = /(?:^|\s)line-clamp-(\d+)(?:\s|$)/.exec(el.className)
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY
}

let lastWidth = -1
/**
 * Measures in the hidden probe (same width and type as the text) how many whole segments fit in the line budget,
 * leaving room for the info mark when something is folded. A root with no width (an ancestor hidden) keeps what it
 * had: there is nothing to measure, and showing everything until the next look would only flicker.
 */
function fit(force = false) {
  const el = rootRef.value
  const probe = probeRef.value
  const segs = segments.value
  if (!el || !probe) return
  if (!props.enabled) {
    count.value = segs.length
    return
  }
  const width = el.clientWidth
  if (width <= 0) return
  if (!force && width === lastWidth) return
  lastWidth = width
  const lines = lineBudget(el)
  const lineHeight = parseFloat(getComputedStyle(el).lineHeight)
  if (!Number.isFinite(lines) || !(lineHeight > 0)) {
    count.value = segs.length
    return
  }
  const max = lines * lineHeight + 1
  const mark = document.createElement('span')
  mark.className = 'ttp__mark-room'
  let k = segs.length
  for (; k >= 0; k--) {
    probe.textContent = segs.slice(0, k).join('').replace(/\s+$/, '')
    if (k < segs.length) probe.appendChild(mark)
    if (probe.getBoundingClientRect().height <= max) break
  }
  probe.textContent = ''
  count.value = Math.max(0, k)
}

let observer: ResizeObserver | null = null
onMounted(() => {
  void nextTick(() => fit(true))
  if (typeof ResizeObserver === 'function' && rootRef.value) {
    observer = new ResizeObserver(() => fit())
    observer.observe(rootRef.value)
  }
  void document.fonts?.ready.then(() => fit(true))
})
watch(() => [props.text, props.enabled], () => void nextTick(() => fit(true)))

function open() {
  const el = rootRef.value
  if (!el || !folded.value || popoverStyle.value) return
  const rect = el.getBoundingClientRect()
  // 放在空间更大的一侧，高度不超过这一侧，避免超长说明顶出屏幕
  const spaceAbove = rect.top - POPOVER_GAP - VIEWPORT_MARGIN
  const spaceBelow = window.innerHeight - rect.bottom - POPOVER_GAP - VIEWPORT_MARGIN
  const style: Record<string, string> = { left: `${rect.left}px`, width: `${rect.width}px` }
  if (spaceAbove > spaceBelow) {
    style.bottom = `${window.innerHeight - rect.top + POPOVER_GAP}px`
    style.maxHeight = `${Math.max(0, spaceAbove)}px`
  } else {
    style.top = `${rect.bottom + POPOVER_GAP}px`
    style.maxHeight = `${Math.max(0, spaceBelow)}px`
  }
  popoverStyle.value = style
  window.addEventListener('scroll', close, true)
  document.addEventListener('pointerdown', onPressElsewhere, true)
  document.addEventListener('keydown', onEscape, true)
}

function close() {
  if (!popoverStyle.value) return
  popoverStyle.value = null
  window.removeEventListener('scroll', close, true)
  document.removeEventListener('pointerdown', onPressElsewhere, true)
  document.removeEventListener('keydown', onEscape, true)
}

function onPressElsewhere(event: PointerEvent) {
  if (!rootRef.value?.contains(event.target as Node)) close()
}
/** Escape closes the float and goes on (an open panel around it closes too, as with the app's tips). */
function onEscape(event: KeyboardEvent) {
  if (event.key === 'Escape') close()
}

const isMouse = (event: PointerEvent) => event.pointerType === 'mouse'
function onPointerEnter(event: PointerEvent) {
  if (isMouse(event)) open()
}
function onPointerLeave(event: PointerEvent) {
  if (isMouse(event)) close()
}
/** A touch or pen press is about to become a click: that click is the one that opens. */
let pressFromTouch = false
function onPointerDown(event: PointerEvent) {
  pressFromTouch = !isMouse(event)
}
/** Keyboard focus opens the float; a focus that comes with a tap or a click waits for its click. */
function onFocus() {
  if (rootRef.value?.matches(':focus-visible') && !pressFromTouch) open()
}
/** A tap or a click opens the float (never toggles it shut) and does not reach the row under it. */
function onClick(event: MouseEvent) {
  pressFromTouch = false
  if (!folded.value) return
  event.stopPropagation()
  open()
}
function onKeydown(event: KeyboardEvent) {
  if (!folded.value || (event.key !== 'Enter' && event.key !== ' ')) return
  event.preventDefault()
  event.stopPropagation()
  if (popoverStyle.value) close()
  else open()
}

onBeforeUnmount(() => {
  close()
  observer?.disconnect()
})
</script>

<style scoped>
/* The caller's line-clamp only sets the budget: nothing is cut with "…" here, whole segments fold instead. */
.ttp {
  position: relative;
  display: block;
  overflow: visible;
  -webkit-line-clamp: none;
  line-clamp: none;
}
.ttp.is-folded {
  cursor: help;
}
.ttp.is-folded:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: var(--r-ctl);
}
.ttp__more {
  display: inline-block;
  width: 12px;
  height: 12px;
  margin-left: 4px;
  vertical-align: -2px;
  color: var(--ink-3);
}
.ttp__probe {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  visibility: hidden;
  pointer-events: none;
}
.ttp__probe :deep(.ttp__mark-room) {
  display: inline-block;
  width: 16px;
  height: 1px;
}
/* The float: the prototype's tip (ink on the inverse), above dropdown panels. */
.ttp-pop {
  position: fixed;
  z-index: 100000030;
  overflow: hidden;
  padding: 6px 10px;
  border-radius: var(--r-ctl);
  background: var(--color-tooltip-bg);
  color: var(--color-tooltip-text);
  font-size: var(--fs-micro);
  line-height: 1.5;
  text-align: left;
  white-space: pre-line;
  overflow-wrap: anywhere;
  pointer-events: none;
}
</style>
