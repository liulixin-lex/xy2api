import { computed, onBeforeUnmount, onMounted, ref, type Ref } from 'vue'
import { useAppearance } from '@/composables/useAppearance'
import { lockGap } from '@/utils/scrollLock'
import {
  BUBBLE_STORAGE_KEY,
  clampBubblePoint,
  parseBubblePosition,
  resolveBubblePoint,
  resolveDefaultBubblePoint,
  snapBubble,
  type BubbleBounds,
  type BubblePoint,
  type BubblePosition,
} from './snapBubble'

const DRAG_THRESHOLD_PX = 4
const EDGE_MARGIN_PX = 16
const HEADER_HEIGHT_PX = 64
export const BUBBLE_SIZE_PX = 60
export const BUBBLE_SIZE_SMALL_PX = 56
/** How much of a docked bubble shows at its edge (round 10): a half-moon inside the page's gutter. */
export const BUBBLE_PEEK_PX = 12
const SMALL_SCREEN_PX = 640
const EASE = '200ms cubic-bezier(0.2, 0, 0, 1)'

/**
 * The width the bubble lives in: what a fixed box from left: 0 to right: 0 spans, the page's own width left of a classic
 * scrollbar (Windows, Linux, macOS with scrollbars always shown) or of the gutter `scrollbar-gutter: stable` keeps for
 * it (theme/shell.css), so a bubble at the right edge, and above all a docked half-moon, never sits under the scrollbar.
 * It is the bubble's lane too (SupportBubble.vue), so the half-moon shows its full 12px inside it; the root's
 * clientWidth alone can count a reserved gutter in (round 10 review #9). While a modal layer is open it leaves out the
 * room the scroll lock gave back to the page as well (utils/scrollLock.ts): the page and the lane keep their width.
 */
function viewportWidth(): number {
  const probe = document.createElement('div')
  probe.style.cssText = `position:fixed;left:0;right:${lockGap() || '0px'};top:0;height:0;visibility:hidden;pointer-events:none`
  document.body.appendChild(probe)
  const width = probe.getBoundingClientRect().width
  probe.remove()
  return width || document.documentElement.clientWidth || window.innerWidth
}

function readSafeAreas(): { top: number; bottom: number } {
  if (typeof document === 'undefined' || !document.body) return { top: 0, bottom: 0 }
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)'
  document.body.appendChild(probe)
  const style = getComputedStyle(probe)
  const areas = { top: parseFloat(style.paddingTop) || 0, bottom: parseFloat(style.paddingBottom) || 0 }
  probe.remove()
  return areas
}

/** The position the user dragged the bubble to, or null before they ever did (the default spot is then computed). */
function loadPosition(): BubblePosition | null {
  try {
    const raw = localStorage.getItem(BUBBLE_STORAGE_KEY)
    return raw === null ? null : parseBubblePosition(raw)
  } catch {
    return null
  }
}

function savePosition(position: BubblePosition) {
  try {
    localStorage.setItem(BUBBLE_STORAGE_KEY, JSON.stringify(position))
  } catch {
    // Private mode: the position only lasts for this page.
  }
}

/**
 * Drag-and-snap behaviour for the support bubble, after the CustomPageView
 * open-button drag: pointer capture, a 4px threshold, and the click that ends a
 * drag is swallowed. The bubble snaps to the nearer side edge on pointerup,
 * pointercancel and lostpointercapture and is re-clamped on resize/rotation.
 */
export interface BubbleReserve {
  /** Space the page keeps along the bottom edge for itself (a phone's tab bar): the bubble never goes there. */
  bottom: number
  /** Where the bubble first sits: its bottom this far above that edge (clear of a pager or a primary button). */
  defaultClear: number
}

export function useFloatingBubble(leftInset: Ref<number>, reserve: Ref<BubbleReserve> = ref({ bottom: 0, defaultClear: EDGE_MARGIN_PX })) {
  const { motionReduced: reducedMotion } = useAppearance()
  const viewport = ref({ width: typeof window === 'undefined' ? 1024 : window.innerWidth, height: typeof window === 'undefined' ? 768 : window.innerHeight })
  const safeArea = ref({ top: 0, bottom: 0 })
  const position = ref<BubblePosition | null>(loadPosition())
  const side = computed(() => position.value?.side ?? 'right')
  const dragPoint = ref<BubblePoint | null>(null)
  let drag: { pointerId: number; startX: number; startY: number; origin: BubblePoint; moved: boolean } | null = null
  let suppressClick = false

  const size = computed(() => (viewport.value.width < SMALL_SCREEN_PX ? BUBBLE_SIZE_SMALL_PX : BUBBLE_SIZE_PX))
  const bounds = computed<BubbleBounds>(() => ({
    viewportWidth: viewport.value.width,
    viewportHeight: viewport.value.height,
    size: size.value,
    margin: EDGE_MARGIN_PX,
    leftInset: leftInset.value,
    topInset: HEADER_HEIGHT_PX + safeArea.value.top,
    bottomInset: safeArea.value.bottom + reserve.value.bottom,
  }))
  const point = computed(
    () => dragPoint.value ?? (position.value ? resolveBubblePoint(position.value, bounds.value) : resolveDefaultBubblePoint(bounds.value, reserve.value.defaultClear))
  )
  const dragging = computed(() => dragPoint.value !== null)
  const style = computed(() => ({
    width: `${size.value}px`,
    height: `${size.value}px`,
    transform: `translate3d(${Math.round(point.value.x)}px, ${Math.round(point.value.y)}px, 0)`,
    // Only the move: the docked cut is the lane's fixed edge (SupportBubble.vue), never animated (round 10 review #9).
    transition: dragging.value || reducedMotion.value ? 'none' : `transform ${EASE}, translate ${EASE}`,
  }))
  /** How far a docked bubble moves out past its edge so that only BUBBLE_PEEK_PX of it shows (signed: + to the right). */
  const peekOut = computed(() => (side.value === 'right' ? 1 : -1) * (size.value + EDGE_MARGIN_PX - BUBBLE_PEEK_PX))

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary) return
    suppressClick = false
    drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, origin: { ...point.value }, moved: false }
    const target = event.currentTarget as HTMLElement | null
    target?.setPointerCapture?.(event.pointerId)
  }

  function onPointerMove(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
    drag.moved = true
    suppressClick = true
    dragPoint.value = clampBubblePoint({ x: drag.origin.x + dx, y: drag.origin.y + dy }, bounds.value)
    event.preventDefault()
  }

  function onPointerEnd(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return
    const moved = drag.moved
    drag = null
    const target = event.currentTarget as HTMLElement | null
    if (target?.hasPointerCapture?.(event.pointerId)) target.releasePointerCapture(event.pointerId)
    if (!moved || !dragPoint.value) return
    position.value = snapBubble(dragPoint.value, bounds.value)
    dragPoint.value = null
    savePosition(position.value)
  }

  /** Returns false for the click that ends a drag (keyboard clicks have detail 0 and always pass). */
  function acceptClick(event: MouseEvent): boolean {
    const swallow = suppressClick && event.detail !== 0
    suppressClick = false
    return !swallow
  }

  function onResize() {
    viewport.value = { width: viewportWidth(), height: window.innerHeight }
  }

  // A scrollbar appearing or going away (the page grew or shrank) changes the width without a resize event.
  let scrollbarWatch: ResizeObserver | null = null

  onMounted(() => {
    safeArea.value = readSafeAreas()
    onResize()
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    if (typeof ResizeObserver !== 'undefined') {
      scrollbarWatch = new ResizeObserver(() => {
        if (viewportWidth() !== viewport.value.width) onResize()
      })
      scrollbarWatch.observe(document.documentElement)
    }
  })

  onBeforeUnmount(() => {
    window.removeEventListener('resize', onResize)
    window.removeEventListener('orientationchange', onResize)
    scrollbarWatch?.disconnect()
  })

  return {
    position,
    side,
    point,
    peekOut,
    size,
    bounds,
    dragging,
    style,
    viewport,
    acceptClick,
    handlers: {
      pointerdown: onPointerDown,
      pointermove: onPointerMove,
      pointerup: onPointerEnd,
      pointercancel: onPointerEnd,
      lostpointercapture: onPointerEnd,
    },
  }
}
