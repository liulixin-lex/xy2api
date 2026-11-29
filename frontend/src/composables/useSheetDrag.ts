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
 * Returns whether the last press on a handle moved: a grab's click after a drag is not a tap.
 */
export function useSheetDrag(options: SheetDragOptions) {
  let id: number | null = null
  let y0 = 0
  let t0 = 0
  let dy = 0
  let moved = false
  let bound: HTMLElement[] = []

  const sheet = () => toValue(options.sheet) ?? null

  function onDown(e: PointerEvent) {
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

  function onEnd(e: PointerEvent) {
    if (id !== e.pointerId) return
    id = null
    const el = sheet()
    if (!el || !moved) return
    el.classList.remove('is-dragging')
    const shut = shouldCloseSheet(dy, performance.now() - t0, el.offsetHeight)
    el.style.transform = ''
    if (shut) options.onClose()
  }

  function bind() {
    unbind()
    if (!toValue(options.enabled)) return
    bound = toValue(options.handles).filter((h): h is HTMLElement => !!h)
    for (const h of bound) {
      h.addEventListener('pointerdown', onDown)
      h.addEventListener('pointermove', onMove)
      h.addEventListener('pointerup', onEnd)
      h.addEventListener('pointercancel', onEnd)
    }
  }

  function unbind() {
    for (const h of bound) {
      h.removeEventListener('pointerdown', onDown)
      h.removeEventListener('pointermove', onMove)
      h.removeEventListener('pointerup', onEnd)
      h.removeEventListener('pointercancel', onEnd)
    }
    bound = []
    const el = sheet()
    if (el && id != null) {
      el.classList.remove('is-dragging')
      el.style.transform = ''
    }
    id = null
  }

  watch(() => [toValue(options.enabled), ...toValue(options.handles)], bind, { flush: 'post', immediate: true })
  onBeforeUnmount(unbind)

  return {
    /** The last press on a handle became a drag (so the click that follows is not a tap) */
    dragged: () => moved
  }
}
