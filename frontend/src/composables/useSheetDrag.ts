import { onBeforeUnmount, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { SHEET_DRAG_SLOP, shouldCloseSheet } from '@/components/layout/phoneShell'
import { motionAllowed, springSample, springs, type SpringProfile } from '@/utils/interactionSpring'

interface SheetDragOptions {
  /** The panel that follows the finger (only its transform is written while dragging) */
  sheet: MaybeRefOrGetter<HTMLElement | null | undefined>
  /** Where a drag may start: the grab, and the sheet's head */
  handles: MaybeRefOrGetter<Array<HTMLElement | null | undefined>>
  /** Whether dragging is on (the phone sheet is showing) */
  enabled: MaybeRefOrGetter<boolean>
  onClose: () => void
}

/**
 * Pull a bottom sheet down to close it (the phone prototype's mobile.js bindDrag, Vaul's thresholds): the sheet
 * follows the finger (transform only); let go past a quarter of its height or with a flick and it closes, else it
 * springs back. Either way the release hands the finger's speed to a spring (utils/interactionSpring.ts): back up on the
 * soft one, or on down and out of the screen on the fast one while the sheet's own layer closes behind it (the class
 * is-dragging keeps its stylesheet transitions off until the spring is done). A drag that starts on a control in the head (a button, a field, a segmented control) is the control's.
 * A cancelled gesture (pointercancel: the browser took it over to scroll, the system interrupted it) only springs back.
 * The click a drag's release produces is not a tap (`consumeClick`): only that one pointer click is swallowed, so Enter,
 * Space and an assistive technology's activation (a click with no pointer, detail 0) always reach the grab.
 */
export function useSheetDrag(options: SheetDragOptions) {
  let id: number | null = null
  let y0 = 0
  let t0 = 0
  let dy = 0
  let moved = false
  /** The last release ended a drag: the pointer click it produces is the drag's */
  let swallow = false
  let bound: HTMLElement[] = []
  /** The finger's last positions, for its speed at the release */
  let trail: Array<{ t: number; y: number }> = []
  /** The spring a release started (back up or out) */
  let settling: { el: HTMLElement; animation: Animation } | null = null

  const sheet = () => toValue(options.sheet) ?? null

  /** The finger's speed over its last ~80ms, in px per second (down is positive). */
  function speed(): number {
    const last = trail[trail.length - 1]
    if (!last) return 0
    const first = trail.find((p) => last.t - p.t <= 80) ?? last
    return last.t > first.t ? ((last.y - first.y) / (last.t - first.t)) * 1000 : 0
  }

  /** Ends a release's spring at once: the sheet takes its own style again. */
  function finishSettling() {
    if (!settling) return
    const { el, animation } = settling
    settling = null
    animation.cancel()
    el.classList.remove('is-dragging')
    el.style.transform = ''
  }

  /**
   * Springs the sheet from `from` (moving at `velocity` px/s) to `to`, its transitions still off. `hold` keeps the end
   * pose until the spring is cleared (a sheet leaving the screen must not flash back before its layer unmounts it).
   */
  function settle(el: HTMLElement, from: number, velocity: number, to: number, profile: SpringProfile, hold: boolean) {
    const { duration } = springs[profile]
    const count = Math.ceil(duration / 8)
    // Leaving, the sheet stays opaque: its layer's closed style may already be transparent with transitions off.
    const frames: Keyframe[] = Array.from({ length: count + 1 }, (_, i) => ({
      transform: `translateY(${i === count ? to : springSample(from, velocity, to, (duration * i) / count / 1000, profile).value}px)`,
      ...(hold ? { opacity: 1 } : {})
    }))
    el.style.transform = ''
    const animation = el.animate(frames, { duration, easing: 'linear', fill: hold ? 'forwards' : 'none' })
    settling = { el, animation }
    animation.onfinish = () => {
      if (settling?.animation === animation) finishSettling()
    }
  }

  function onDown(e: PointerEvent) {
    swallow = false
    if (!toValue(options.enabled) || (e.button != null && e.button > 0)) return
    const target = e.target as Element | null
    if (target?.closest('button, a, input, select, textarea, [role="radio"], [role="tab"], .seg') && !target.closest('.m-grab')) return
    const el = sheet()
    if (!el) return
    finishSettling()
    id = e.pointerId
    y0 = e.clientY
    t0 = performance.now()
    dy = 0
    moved = false
    trail = [{ t: t0, y: e.clientY }]
    try {
      ;(e.currentTarget as HTMLElement).setPointerCapture(id)
    } catch {
      /* the pointer may already be gone */
    }
  }

  function onMove(e: PointerEvent) {
    if (id !== e.pointerId) return
    const el = sheet()
    if (!el) return
    const d = Math.max(0, e.clientY - y0)
    if (!moved && d < SHEET_DRAG_SLOP) return
    if (!moved) {
      moved = true
      el.classList.add('is-dragging')
    }
    dy = d
    el.style.transform = `translateY(${dy}px)`
    const now = performance.now()
    trail.push({ t: now, y: e.clientY })
    if (trail.length > 8) trail.shift()
  }

  /** Back where it was: no transform, no drag under way. */
  function reset() {
    const el = sheet()
    if (el && moved) {
      el.classList.remove('is-dragging')
      el.style.transform = ''
    }
    id = null
    moved = false
    dy = 0
  }

  function onEnd(e: PointerEvent) {
    if (id !== e.pointerId) return
    const el = sheet()
    const wasDrag = moved
    const shut = !!el && wasDrag && shouldCloseSheet(dy, performance.now() - t0, el.offsetHeight)
    if (el && wasDrag && motionAllowed() && typeof el.animate === 'function') {
      // Released: the spring takes the sheet from where the finger left it, at the finger's speed.
      const from = dy
      id = null
      moved = false
      dy = 0
      if (shut) settle(el, from, Math.max(0, speed()), el.offsetHeight + 24, 'fast', true)
      else settle(el, from, speed(), 0, 'soft', false)
    } else reset()
    swallow = wasDrag
    if (shut) options.onClose()
  }

  function onCancel(e: PointerEvent) {
    if (id !== e.pointerId) return
    reset()
    swallow = false
  }

  function bind() {
    unbind()
    if (!toValue(options.enabled)) return
    bound = toValue(options.handles).filter((h): h is HTMLElement => !!h)
    for (const h of bound) {
      h.addEventListener('pointerdown', onDown)
      h.addEventListener('pointermove', onMove)
      h.addEventListener('pointerup', onEnd)
      h.addEventListener('pointercancel', onCancel)
    }
  }

  function unbind() {
    for (const h of bound) {
      h.removeEventListener('pointerdown', onDown)
      h.removeEventListener('pointermove', onMove)
      h.removeEventListener('pointerup', onEnd)
      h.removeEventListener('pointercancel', onCancel)
    }
    bound = []
    reset()
    swallow = false
  }

  onBeforeUnmount(finishSettling)

  watch(() => [toValue(options.enabled), ...toValue(options.handles)], bind, { flush: 'post', immediate: true })
  onBeforeUnmount(unbind)

  return {
    /** A drag is under way (the finger has moved the sheet) */
    dragged: () => moved,
    /**
     * Call from the grab's click: true when this is the pointer click the last drag's release produced (not a tap;
     * swallowed once). A click with no pointer (Enter, Space, an assistive technology: detail 0) is never swallowed.
     */
    consumeClick: (e: MouseEvent) => {
      const mine = swallow && e.detail > 0
      swallow = false
      return mine
    }
  }
}
