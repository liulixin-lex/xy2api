/**
 * Round 11 (A0 P2-02): run work after the browser has painted the next frame. A click that reloads the usage list (a
 * sort, a page, a refresh, a range) first shows its own answer — the sort arrow, the current page, the pressed
 * segment — and only then starts the reload, whose new rows are the expensive part (a full table layout at ×4 CPU
 * is over 100ms): with a quick answer both used to land in the click's frame, so the click itself took 250ms to paint.
 * A frame (≈16ms) later the reload starts; the old rows stay until the new ones arrive (useLiveTable).
 *
 * Round 19 (R21): the queued work can be cancelled (the returned function, or `signal`), and useAfterPaint() binds it to
 * the page: leaving the page within that frame drops it, so a click just before leaving no longer reloads afterwards.
 */
import { getCurrentScope, onScopeDispose } from 'vue'

export function afterPaint(fn: () => void, signal?: AbortSignal): () => void {
  let frame: number | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let cancelled = false
  const cancel = () => {
    cancelled = true
    if (frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
    if (timer !== null) clearTimeout(timer)
    frame = timer = null
    signal?.removeEventListener('abort', cancel)
  }
  if (signal?.aborted) return cancel
  signal?.addEventListener('abort', cancel, { once: true })
  const run = () => {
    timer = null
    signal?.removeEventListener('abort', cancel)
    if (!cancelled) fn()
  }
  if (typeof requestAnimationFrame !== 'function') {
    timer = setTimeout(run, 0)
    return cancel
  }
  // The rAF callback runs before this frame's paint; the timeout after it runs once the frame is out.
  frame = requestAnimationFrame(() => {
    frame = null
    if (!cancelled) timer = setTimeout(run, 0)
  })
  return cancel
}

/** Round 19 (R21): afterPaint for the current page; what is still queued when the page goes is dropped. */
export function useAfterPaint(): (fn: () => void) => void {
  const controller = new AbortController()
  if (getCurrentScope()) onScopeDispose(() => controller.abort())
  return (fn) => {
    afterPaint(fn, controller.signal)
  }
}
