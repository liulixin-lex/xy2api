<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, nextTick } from 'vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'

const props = withDefaults(defineProps<{
  content?: string
  trigger?: 'hover' | 'click'
  widthClass?: string
}>(), {
  trigger: 'hover',
  widthClass: 'w-64',
})

const show = ref(false)
const triggerRef = useTemplateRef<HTMLElement>('trigger')
const tooltipRef = useTemplateRef<HTMLElement>('tooltip')
/**
 * Round 18 (G6): where the bubble is, in viewport coordinates (it is position: fixed; until round 18 it took the
 * document's, so on a scrolled page it landed the scroll's height below its icon, or off the screen). Above the icon
 * when it fits there, below when it fits there, else on the side with more room, its height capped to that room and
 * its text scrolling; shifted sideways to stay 8px inside the viewport, its arrow still pointing at the icon. It sits
 * above the floating page bar and any sticky header (its layer is the overlay stack's).
 */
const placement = ref<'top' | 'bottom'>('top')
const tooltipStyle = ref<Record<string, string>>({ top: '0px', left: '0px' })
const arrowLeft = ref('50%')
const EDGE = 8
const GAP = 8

function openTooltip() {
  show.value = true
  nextTick(updatePosition)
}

function closeTooltip() {
  show.value = false
}

// Opened by a click it is a sub-layer of the overlay stack: Escape closes it first, also inside a dialog, and a
// dialog opening above closes it. The hover variant stays a plain tooltip that neither takes focus nor registers.
const clickLayer = useOverlayLayer(() => show.value && props.trigger === 'click', { root: tooltipRef, modal: false, floor: 99999, onEscape: closeTooltip })

function onEnter() {
  if (props.trigger !== 'hover') return
  openTooltip()
}

function isInside(container: HTMLElement | null, target: EventTarget | null): boolean {
  return target instanceof Node && !!container?.contains(target)
}

// 悬停模式下指针在触发图标与提示框之间往返时保持打开，便于选中提示里的文字。
function onLeave(event: MouseEvent) {
  if (props.trigger !== 'hover') return
  if (isInside(tooltipRef.value, event.relatedTarget)) return
  closeTooltip()
}

function onTooltipLeave(event: MouseEvent) {
  if (props.trigger !== 'hover') return
  if (isInside(triggerRef.value, event.relatedTarget)) return
  closeTooltip()
}

function onClick(event: MouseEvent) {
  if (props.trigger !== 'click') return
  event.stopPropagation()
  if (show.value) {
    closeTooltip()
    return
  }
  openTooltip()
}

function onDocumentClick(event: MouseEvent) {
  if (props.trigger !== 'click' || !show.value) return
  const target = event.target as Node | null
  if (!target) return
  if (triggerRef.value?.contains(target) || tooltipRef.value?.contains(target)) return
  closeTooltip()
}


function onViewportChange(event?: Event) {
  if (!show.value) return
  // The bubble's own text scrolling (a long tip in a short room) moves nothing.
  if (event?.target instanceof Node && tooltipRef.value?.contains(event.target)) return
  updatePosition()
}

function updatePosition() {
  const el = triggerRef.value
  const tip = tooltipRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const viewW = window.innerWidth
  const viewH = window.innerHeight
  const centre = rect.left + rect.width / 2
  // Its natural size, measured uncapped (a cap from the last placement would change the height read here); the cap is
  // set on the element itself, synchronously, so the measure is of this layout.
  const body = tip?.querySelector<HTMLElement>('.help-tip__body') ?? null
  if (body) body.style.maxHeight = ''
  // Measured at the viewport's left edge, where nothing squeezes it (a bubble last placed near the right edge would
  // read narrower there and be placed at that width).
  if (tip) {
    tip.style.left = '0px'
    tip.style.top = '0px'
  }
  const width = tip?.offsetWidth ?? 0
  const height = tip?.offsetHeight ?? 0
  const above = rect.top - GAP - EDGE
  const below = viewH - rect.bottom - GAP - EDGE
  const onTop = height <= above || (height > below && above >= below)
  const room = Math.max(0, onTop ? above : below)
  const shown = Math.min(height, room)
  if (body && height > room) body.style.maxHeight = `${room}px`
  const left = Math.max(EDGE, Math.min(centre - width / 2, viewW - width - EDGE))
  placement.value = onTop ? 'top' : 'bottom'
  const next = { top: `${onTop ? rect.top - GAP - shown : rect.bottom + GAP}px`, left: `${left}px` }
  // Written on the element too: an unchanged value is not written again by the render, and the measure moved it.
  if (tip) {
    tip.style.top = next.top
    tip.style.left = next.left
  }
  tooltipStyle.value = next
  arrowLeft.value = `${Math.max(12, Math.min(centre - left, width - 12))}px`
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick, true)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick, true)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
})
</script>

<template>
  <div
    ref="trigger"
    class="group relative ml-1 inline-flex items-center align-middle"
    @mouseenter="onEnter"
    @mouseleave="onLeave"
    @click="onClick"
  >
    <!-- Trigger Icon -->
    <slot name="trigger">
      <svg
        class="hint-mark h-4 w-4 cursor-help"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        stroke-width="2"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
        />
      </svg>
    </slot>

    <!-- Teleport to body to escape modal overflow clipping -->
    <Teleport to="body">
      <!-- before: 伪元素朝触发图标一侧延伸一段透明区域，盖住提示框与图标之间的空隙，让指针能连续移入提示框。 -->
      <Transition name="help-tip">
      <div
        ref="tooltip"
        v-show="show"
        role="tooltip"
        :class="[
          'fixed z-[99999] max-w-[calc(100vw-16px)] rounded-lg bg-gray-900 text-xs leading-relaxed text-dark-50 shadow-xl ring-1 ring-white/10 selection:bg-primary-200 selection:text-gray-900 before:absolute before:inset-x-0 before:h-3 dark:bg-gray-800 dark:selection:bg-primary-200 dark:selection:text-gray-900',
          placement === 'top' ? 'before:top-full' : 'before:bottom-full',
          props.widthClass,
        ]"
        :data-placement="placement"
        :style="{ top: tooltipStyle.top, left: tooltipStyle.left, zIndex: clickLayer.zIndex.value }"
        @mouseleave="onTooltipLeave"
      >
        <button
          v-if="props.trigger === 'click'"
          type="button"
          class="absolute right-1.5 top-1.5 z-[1] rounded p-1 text-gray-300 transition-colors hover:bg-white/10 hover:text-dark-50"
          aria-label="Close"
          @click.stop="closeTooltip"
        >
          <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
        <!-- The text scrolls inside the bubble when the room on its side is shorter than it (the arrow stays outside). -->
        <div class="help-tip__body overflow-y-auto overscroll-contain p-3" data-test="help-tip-body">
          <slot>{{ content }}</slot>
        </div>
        <div
          class="absolute h-2 w-2 -translate-x-1/2 rotate-45 bg-gray-900 dark:bg-gray-800"
          :class="placement === 'top' ? '-bottom-1' : '-top-1'"
          :style="{ left: arrowLeft }"
        ></div>
      </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
/* Comes 4px down out of its icon on the standard spring and fades in; leaves on the fast one (utils/interactionSpring.ts
   writes the springs; without linear() the cubic-beziers hold). The bubble is placed with the translate property, so
   transform is free for this. With reduced motion it appears at once (styles/motion.css). */
.help-tip-enter-active {
  transition: opacity 160ms var(--ease-out), transform var(--spring-standard-dur, 200ms) var(--spring-standard, var(--ease-out));
}
.help-tip-leave-active {
  transition: opacity 120ms var(--ease-in), transform var(--spring-fast-dur, 120ms) var(--spring-fast, var(--ease-in));
}
.help-tip-enter-from,
.help-tip-leave-to {
  opacity: 0;
  transform: translateY(4px);
}
</style>
