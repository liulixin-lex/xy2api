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
  ><span v-if="!folded" class="ttp__text">{{ text }}</span><span v-else class="ttp__fold" aria-hidden="true" data-test="ttp-fold"><Icon
      name="document"
      size="xs"
      class="ttp__more"
    /><span class="ttp__count">{{ foldLabel }}</span></span><span ref="probeRef" class="ttp__probe" aria-hidden="true"></span><Teleport to="body">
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
 * Secondary text in a fixed number of lines (the caller's line-clamp-N class), shown whole or not at all (round 12
 * review, Astra must-fix 5: the owner's rule, no cut and no partial start either). A text that fits those lines shows
 * whole; a longer one shows none of itself, only a small text mark with its length (the document icon and "412 字"),
 * and the full text opens in a float. Until round 12 the first sentences that fit showed, the rest folded away: a
 * partial start of the text. Without `enabled` there is no float and nothing folds: the whole text shows. One root
 * element, always laid out, so the caller's classes land on it and its width can always be measured.
 *
 * The float: a mouse opens it on hover and closes it on leave; keyboard focus opens it, Enter or Space toggles it; a tap
 * (or a click) opens it — never closes it, so a touch's compatibility mouse and focus events cannot undo the tap; a press
 * elsewhere, Escape, blur or a scroll that takes the mark out of sight close it (a scroll that keeps it in sight moves
 * the float along).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'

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
/** Whether the whole text fits the caller's lines; a text that does not shows only the mark. */
const fits = ref(true)
const folded = computed(() => props.enabled && !fits.value)
// The mark's words ("412 字"): a host app without vue-i18n (a test) gets the bare count.
const i18n = (() => {
  try {
    return useI18n()
  } catch {
    return null
  }
})()
const foldLabel = computed(() => {
  const n = Array.from(props.text.trim()).length
  return i18n ? i18n.t('common.foldedText', { n }) : String(n)
})

/** The caller's line budget: line-clamp-N on the root; none = the whole text shows. */
function lineBudget(el: HTMLElement): number {
  const m = /(?:^|\s)line-clamp-(\d+)(?:\s|$)/.exec(el.className)
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY
}

let lastWidth = -1
/**
 * Measures the whole text in the hidden probe (same width and type as the text) against the line budget. A root with no
 * width (an ancestor hidden) keeps what it had: there is nothing to measure, and switching until the next look would
 * only flicker.
 */
function fit(force = false) {
  const el = rootRef.value
  const probe = probeRef.value
  if (!el || !probe) return
  if (!props.enabled) {
    fits.value = true
    return
  }
  const width = el.clientWidth
  if (width <= 0) return
  if (!force && width === lastWidth) return
  lastWidth = width
  const lines = lineBudget(el)
  const lineHeight = parseFloat(getComputedStyle(el).lineHeight)
  if (!Number.isFinite(lines) || !(lineHeight > 0)) {
    fits.value = true
    return
  }
  probe.textContent = props.text.replace(/\s+$/, '')
  fits.value = probe.getBoundingClientRect().height <= lines * lineHeight + 1
  probe.textContent = ''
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

/** Places the float by its anchor, on the side with more room. */
function place(el: HTMLElement) {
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
}

function open() {
  const el = rootRef.value
  if (!el || !folded.value || popoverStyle.value) return
  place(el)
  window.addEventListener('scroll', onScroll, true)
  document.addEventListener('pointerdown', onPressElsewhere, true)
  document.addEventListener('keydown', onEscape, true)
}

function close() {
  if (!popoverStyle.value) return
  popoverStyle.value = null
  window.removeEventListener('scroll', onScroll, true)
  document.removeEventListener('pointerdown', onPressElsewhere, true)
  document.removeEventListener('keydown', onEscape, true)
}

/**
 * A scroll moves the float along while its anchor stays in sight and closes it once the anchor is out of sight (scrolled
 * away or under a frozen column). Keyboard focus scrolls a mark beyond a table's edge into view; that scroll used to
 * close the float it had just opened, so Tab never showed a long note at 1440 or 1920.
 */
function onScroll() {
  const el = rootRef.value
  if (el && inSight(el)) place(el)
  else close()
}
function inSight(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect()
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false
  const hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null
  return !!hit && el.contains(hit)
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
/* The caller's line-clamp only sets the budget: nothing is cut with "…" here; a longer text shows only its mark. */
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
/* The mark: the text's own ink (a red error stays red), small, on one line. */
.ttp__fold {
  display: inline-flex;
  max-width: 100%;
  align-items: center;
  gap: 4px;
  color: inherit;
  font-size: var(--fs-micro);
  line-height: 18px;
  white-space: nowrap;
}
.ttp__more {
  display: inline-block;
  width: 12px;
  height: 12px;
  flex: none;
}
.ttp__count {
  font-variant-numeric: tabular-nums;
}
.ttp__probe {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  visibility: hidden;
  pointer-events: none;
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
/* Round 17: the dark theme's tip is a dark ground (--tip-ground), lifted off the page by the theme's hairline and shadow;
   the light tip keeps no shadow. */
:root[data-theme="dark"] .ttp-pop {
  box-shadow: var(--tip-shadow);
}
</style>
