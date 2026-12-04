<script setup lang="ts">
/*
 * The keys page's endpoint chips: a name (and "default"), the address that copies on a click, a copy mark and a speed
 * test. The explanation (the endpoint's description and "click to copy" / "copied") shows on hover or keyboard focus.
 *
 * Round 18 (G6, the owner's screenshot: only the explanation's arrow showed): it used to sit above the chip inside the
 * paper, which clips what leaves it, right under the sticky page bar, which covered the rest. It is now mounted on
 * body above the bars' layer, placed below the chip (the chips sit at the paper's top, under the bar), above it only
 * when there is no room below and room between the bars and the chip, and against the viewport's edges when neither
 * fits; it follows a scroll. The address breaks only after its '/' and ':' (BreakText path), and the chips wrap inside
 * the row (max-width 100%), so a long address never runs out of the paper.
 */
import { computed, nextTick, onBeforeUnmount, reactive, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { useClipboard } from '@/composables/useClipboard'
import BreakText from '@/components/common/BreakText.vue'
import type { CustomEndpoint } from '@/types'

const props = defineProps<{
  apiBaseUrl: string
  customEndpoints: CustomEndpoint[]
}>()

const { t } = useI18n()
const { copiedKey: copiedEndpoint, copyToClipboard } = useClipboard()

const allEndpoints = computed(() => {
  const items: Array<{ name: string; endpoint: string; description: string; isDefault: boolean }> = []
  if (props.apiBaseUrl) {
    items.push({
      name: t('keys.endpoints.title'),
      endpoint: props.apiBaseUrl,
      description: '',
      isDefault: true,
    })
  }
  for (const ep of props.customEndpoints) {
    items.push({ ...ep, isDefault: false })
  }
  return items
})

function copy(url: string) {
  void copyToClipboard(url)
}

function tooltipHint(endpoint: string): string {
  return copiedEndpoint.value === endpoint
    ? t('keys.endpoints.copiedHint')
    : t('keys.endpoints.clickToCopy')
}

function speedTestUrl(endpoint: string): string {
  return `https://www.tcptest.cn/http/${encodeURIComponent(endpoint)}`
}

/* ---- the explanation: one floating card for the chip under the pointer or focus ---- */
const EDGE = 8
const GAP = 8
/** Where the arrow may sit inside the card, from either end. */
const ARROW_INSET = 14
const tipId = `ep-tip-${useId()}`
const tipEl = ref<HTMLElement | null>(null)
const tipIndex = ref<number | null>(null)
const tipItem = computed(() => (tipIndex.value == null ? null : (allEndpoints.value[tipIndex.value] ?? null)))
const tipPos = reactive({ left: 0, top: 0, arrow: 0, below: true, placed: false })
let anchor: HTMLElement | null = null
let frame = 0

/** The bottom of the sticky bars over the page (shell .bars) above the anchor: the card never goes under them. */
function barsBottom(anchorTop: number): number {
  let bottom = EDGE
  for (const bar of document.querySelectorAll<HTMLElement>('.bars')) {
    const r = bar.getBoundingClientRect()
    if (r.height > 0 && r.bottom <= anchorTop + 1) bottom = Math.max(bottom, r.bottom + EDGE)
  }
  return bottom
}

function place() {
  const el = tipEl.value
  if (!el || !anchor || !anchor.isConnected) return
  const r = anchor.getBoundingClientRect()
  const w = el.offsetWidth
  const h = el.offsetHeight
  const vw = window.innerWidth
  const vh = window.innerHeight
  const ceiling = barsBottom(r.top)
  const below = r.bottom + GAP
  const above = r.top - GAP - h
  let top: number
  let isBelow = true
  if (below + h <= vh - EDGE) top = below
  else if (above >= ceiling) {
    top = above
    isBelow = false
  } else top = Math.max(ceiling, Math.min(below, vh - h - EDGE))
  const center = r.left + r.width / 2
  const left = Math.max(EDGE, Math.min(center - w / 2, vw - w - EDGE))
  tipPos.left = Math.round(left)
  tipPos.top = Math.round(top)
  tipPos.arrow = Math.round(Math.max(ARROW_INSET, Math.min(center - left, w - ARROW_INSET)))
  tipPos.below = isBelow
  tipPos.placed = true
}

function placeSoon() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    place()
  })
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') hideTip()
}

async function showTip(index: number, event: Event) {
  anchor = event.currentTarget as HTMLElement
  const first = tipIndex.value == null
  tipIndex.value = index
  tipPos.placed = false
  if (first) {
    window.addEventListener('scroll', placeSoon, true)
    window.addEventListener('resize', placeSoon)
    document.addEventListener('keydown', onKeydown, true)
  }
  await nextTick()
  place()
}

function hideTip(index?: number, event?: FocusEvent | MouseEvent) {
  if (index != null && tipIndex.value !== index) return
  // (focus or the pointer moving inside the same chip keeps it)
  const next = event && 'relatedTarget' in event ? (event.relatedTarget as Node | null) : null
  if (next && anchor?.contains(next)) return
  // A click copies through the clipboard fallback, which takes the focus for a moment: while the pointer is still on
  // the chip the card stays and says "copied" (the owner's screenshot: a click left only its arrow).
  if (event?.type === 'focusout' && anchor?.matches(':hover')) return
  // The pointer leaving a chip that has the keyboard focus keeps it too.
  if (event?.type === 'mouseleave' && anchor?.querySelector(':focus-visible')) return
  tipIndex.value = null
  anchor = null
  window.removeEventListener('scroll', placeSoon, true)
  window.removeEventListener('resize', placeSoon)
  document.removeEventListener('keydown', onKeydown, true)
  if (frame) cancelAnimationFrame(frame)
  frame = 0
}

onBeforeUnmount(() => hideTip())
</script>

<template>
  <div v-if="allEndpoints.length > 0" class="ep-list flex min-w-0 max-w-full flex-wrap gap-2">
    <div
      v-for="(item, index) in allEndpoints"
      :key="index"
      class="ep-chip flex min-w-0 max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs transition-colors hover:border-primary-200 dark:border-dark-600 dark:bg-dark-800 dark:hover:border-primary-700"
    >
      <div class="ep-label flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
        <span class="ep-label__name font-medium text-gray-600 dark:text-gray-300">{{ item.name }}</span>
        <span
          v-if="item.isDefault"
          class="shrink-0 whitespace-nowrap rounded bg-primary-50 px-1 py-px text-[12px] font-medium leading-tight text-primary-600 dark:bg-primary-900/30 dark:text-primary-400"
        >{{ t('keys.endpoints.default') }}</span>
      </div>

      <div
        class="ep-url flex min-w-0 max-w-full items-center gap-1.5 border-l border-gray-300 pl-1.5 dark:border-dark-500"
        data-test="endpoint-url"
        @mouseenter="showTip(index, $event)"
        @mouseleave="hideTip(index, $event)"
        @focusin="showTip(index, $event)"
        @focusout="hideTip(index, $event)"
      >
        <code
          class="min-w-0 cursor-pointer whitespace-normal font-mono text-gray-500 decoration-gray-400 decoration-dashed underline-offset-2 hover:text-primary-600 hover:underline focus:text-primary-600 focus:underline focus:outline-none dark:text-gray-400 dark:decoration-gray-500 dark:hover:text-primary-400 dark:focus:text-primary-400"
          role="button"
          tabindex="0"
          :aria-describedby="tipIndex === index ? tipId : undefined"
          @click="copy(item.endpoint)"
          @keydown.enter.prevent="copy(item.endpoint)"
          @keydown.space.prevent="copy(item.endpoint)"
        ><BreakText :text="item.endpoint" kind="path" /></code>

        <button
          type="button"
          class="shrink-0 rounded p-0.5 transition-colors"
          :class="copiedEndpoint === item.endpoint
            ? 'text-emerald-500 dark:text-emerald-400'
            : 'text-gray-400 hover:text-primary-500 dark:text-gray-500 dark:hover:text-primary-400'"
          :aria-label="tooltipHint(item.endpoint)"
          @click="copy(item.endpoint)"
        >
          <svg v-if="copiedEndpoint === item.endpoint" class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
          </svg>
          <svg v-else class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
        </button>

        <a
          :href="speedTestUrl(item.endpoint)"
          target="_blank"
          rel="noopener noreferrer"
          class="shrink-0 rounded p-0.5 text-gray-400 transition-colors hover:text-amber-500 dark:text-gray-500 dark:hover:text-amber-400"
          :title="t('keys.endpoints.speedTest')"
        >
          <svg class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
          </svg>
        </a>
      </div>
    </div>
  </div>

  <Teleport to="body">
    <div
      v-if="tipItem"
      :id="tipId"
      ref="tipEl"
      role="tooltip"
      class="ep-tip w-max rounded border border-slate-200 bg-white px-3 py-2.5 text-left shadow-[0_14px_36px_-20px_rgba(15,23,42,0.35)] ring-1 ring-slate-200/80 dark:border-slate-700 dark:bg-slate-900 dark:ring-slate-700/70"
      :class="{ 'is-placed': tipPos.placed, 'is-above': !tipPos.below }"
      :style="{ left: `${tipPos.left}px`, top: `${tipPos.top}px`, '--ep-arrow-x': `${tipPos.arrow}px` }"
      data-test="endpoint-tip"
    >
      <p
        v-if="tipItem.description"
        class="break-words text-xs leading-5 text-slate-600 dark:text-slate-200"
      >
        {{ tipItem.description }}
      </p>
      <p
        class="flex items-center gap-1.5 text-[12px] leading-4 text-primary-600 dark:text-primary-300"
        :class="tipItem.description ? 'mt-1.5' : ''"
      >
        <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-primary-500 dark:bg-primary-300"></span>
        {{ tooltipHint(tipItem.endpoint) }}
      </p>
      <div class="ep-tip__arrow border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900" aria-hidden="true"></div>
    </div>
  </Teleport>
</template>

<style scoped>
.ep-label__name { overflow-wrap: anywhere; }
.ep-url code :deep(.bt-seg) { display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }

/* The floating card: fixed on body, above the sticky bars' layer (--z-bar 40) as every popover (--z-pop); at most
   24rem wide and the viewport less 8px each side; hidden until placed so it never flashes at the corner. */
.ep-tip {
  position: fixed;
  z-index: var(--z-pop, 80);
  max-width: min(24rem, calc(100vw - 16px));
  pointer-events: none;
  visibility: hidden;
}
.ep-tip.is-placed {
  visibility: visible;
}
/* The arrow points at the chip: on the card's top edge below it, on its bottom edge above it. */
.ep-tip__arrow {
  position: absolute;
  left: var(--ep-arrow-x, 50%);
  top: 0;
  width: 12px;
  height: 12px;
  border-top-width: 1px;
  border-left-width: 1px;
  transform: translate(-50%, -50%) rotate(45deg);
}
.ep-tip.is-above .ep-tip__arrow {
  top: auto;
  bottom: 0;
  border-top-width: 0;
  border-left-width: 0;
  border-right-width: 1px;
  border-bottom-width: 1px;
  transform: translate(-50%, 50%) rotate(45deg);
}
</style>
