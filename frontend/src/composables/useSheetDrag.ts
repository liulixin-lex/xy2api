import { onBeforeUnmount, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { SHEET_DRAG_SLOP, shouldCloseSheet } from '@/components/layout/phoneShell'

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
 * springs back. A drag that starts on a control in the head (a button, a field, a segmented control) is the control's.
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

  const sheet = () => toValue(options.sheet) ?? null

  function onDown(e: PointerEvent) {
    swallow = false
    if (!toValue(options.enabled) || (e.button != null && e.button > 0)) return
    const target = e.target as Element | null
    if (target?.closest('button, a, input, select, textarea, [role="radio"], [role="tab"], .seg') && !target.closest('.m-grab')) return
    const el = sheet()
    if (!el) return
    id = e.pointerId
    y0 = e.clientY
    t0 = performance.now()
    dy = 0
    moved = false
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
    reset()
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
