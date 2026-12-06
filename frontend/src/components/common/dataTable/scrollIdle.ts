/*
 * Whether the reader is scrolling anything on the page: one passive listener for every table (round 19, P1, the owner:
 * "刷新和滚动流畅丝滑，毫无卡顿"). A table never refits its columns, and a windowed table never shows a refresh's
 * records, while a scroll is under way: a layout of the table inside a scroll's frame cost up to 40 ms at 6x CPU, and
 * on iOS a scroll write from the table would stop the reader's momentum.
 *
 * Round 20 (decision 6, the owner: 「响应尽可能快，不要让用户等太久」): the wait ends as early as the browser can tell.
 * - `scrollend` ends a scroll at once, momentum included, and the waiters run inside that event, so records that are
 *   already measured are shown in the frame the scroll ends in.
 * - Without `scrollend` (Safari before 26.2), a scroll ends SCROLL_IDLE_MS after its last event: during momentum the
 *   browser sends one every frame, so a short pause is enough.
 * - A scrollend that never comes (its scroll box went away mid-scroll, a finger resting on the screen) holds the waiters
 *   SCROLL_STALE_MS after the last scroll event at most.
 * - The table's own page scroll (a hold that keeps the reader's row in place) is not the reader's: announced with
 *   noteOwnScroll, its scroll event neither starts a scroll nor delays one.
 */

export const SCROLL_IDLE_MS = 200
export const SCROLL_STALE_MS = 1000

export type ScrollIdle = {
  userScrolling(): boolean
  /** Runs `run` now when no scroll is under way, else once it ends; returns its cancel. */
  whenScrollIdle(run: () => void): () => void
  /** The table is about to scroll the page to `y` itself: the scroll event that follows is not the reader's. */
  noteOwnScroll(y: number): void
  /**
   * Round 20 phase 2 (Gd): `run` is told each time the reader starts a scroll (a scroll event while none was under
   * way: after scrollend, or SCROLL_IDLE_MS without one where there is no scrollend). Returns its removal.
   */
  onScrollStart(run: () => void): () => void
  /** Round 20 phase 2 (Gd): milliseconds since the reader's last scroll event (Infinity: none yet). */
  sinceScroll(): number
  /** Listens to the page's scrolls (again). */
  attach(): void
  /**
   * Stops listening: nothing is known to scroll any more, so whoever waits for the scroll to end goes now (a table
   * mounted while the last one goes keeps no wait that would never end).
   */
  detach(): void
  dispose(): void
}

type Clock = () => number

export function createScrollIdle(win: Window, now: Clock = () => performance.now(), attachNow = true): ScrollIdle {
  const hasScrollEnd = 'onscrollend' in win
  let lastScrollAt = Number.NEGATIVE_INFINITY
  /*
   * Round 20 (review 3, #10): what is scrolling, each scroll target (the document or an element) with its last scroll
   * event's time. A target's scrollend ends its own scroll only: a sideways box that stops while the page still coasts
   * leaves the page's scroll on. A target whose scrollend never comes (gone mid-scroll) counts SCROLL_STALE_MS after its
   * last event at most.
   */
  const active = new Map<EventTarget, number>()
  let ownY: number | null = null
  const waiters = new Set<() => void>()
  const starts = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let attached = false

  /** The newest scroll event of a target still scrolling (stale targets dropped); -Infinity when none is. */
  const latestActive = () => {
    const at = now()
    let latest = Number.NEGATIVE_INFINITY
    for (const [target, last] of active) {
      if (at - last < SCROLL_STALE_MS) latest = Math.max(latest, last)
      else active.delete(target)
    }
    return latest
  }
  const userScrolling = () => (hasScrollEnd ? latestActive() > Number.NEGATIVE_INFINITY : now() - lastScrollAt < SCROLL_IDLE_MS)

  function runWaiters() {
    const run = [...waiters]
    waiters.clear()
    run.forEach((fn) => fn())
  }
  function release() {
    timer = undefined
    if (userScrolling()) {
      arm()
      return
    }
    active.clear()
    runWaiters()
  }
  function arm() {
    if (timer !== undefined) return
    // With scrollend the timer only covers a scrollend that never comes: it wakes when the last target's cap would end.
    const wait = hasScrollEnd ? Math.max(16, SCROLL_STALE_MS - (now() - latestActive())) : SCROLL_IDLE_MS
    timer = setTimeout(release, Number.isFinite(wait) ? wait : 16)
  }

  function whenScrollIdle(run: () => void) {
    if (!userScrolling()) {
      run()
      return () => {}
    }
    waiters.add(run)
    arm()
    return () => {
      waiters.delete(run)
    }
  }

  /** The page's scroll is reported at the document (or <html>, or the window itself): one target. */
  const targetOf = (event: Event): EventTarget => {
    const target = event.target
    return !target || target === win || target === win.document.documentElement ? win.document : target
  }
  const onScroll = (event: Event) => {
    const target = targetOf(event)
    if (target === win.document && ownY !== null) {
      const own = Math.abs(win.scrollY - ownY) < 1
      ownY = null
      if (own) return
    }
    const starting = starts.size > 0 && !userScrolling()
    lastScrollAt = now()
    active.set(target, lastScrollAt)
    if (starting) starts.forEach((run) => run())
  }
  const onScrollEnd = (event: Event) => {
    active.delete(targetOf(event))
    if (!waiters.size || userScrolling()) return
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    release()
  }
  const options = { capture: true, passive: true } as const
  function attach() {
    if (attached) return
    attached = true
    win.addEventListener('scroll', onScroll, options)
    if (hasScrollEnd) win.addEventListener('scrollend', onScrollEnd, options)
  }
  function detach() {
    if (!attached) return
    attached = false
    win.removeEventListener('scroll', onScroll, options)
    win.removeEventListener('scrollend', onScrollEnd, options)
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    active.clear()
    lastScrollAt = Number.NEGATIVE_INFINITY
    ownY = null
    runWaiters()
  }
  if (attachNow) attach()

  return {
    userScrolling,
    whenScrollIdle,
    noteOwnScroll(y: number) {
      ownY = y
    },
    onScrollStart(run: () => void) {
      starts.add(run)
      return () => {
        starts.delete(run)
      }
    },
    sinceScroll: () => now() - lastScrollAt,
    attach,
    detach,
    dispose() {
      waiters.clear()
      starts.clear()
      detach()
    }
  }
}

/*
 * Round 20 (review 3, #16): one tracker for every table, listening only while a table holds it (holdScrollIdle, from a
 * table's mount to its unmount): a page without a table runs no scroll handler. What tables register (a scroll start's
 * hook) stays with the tracker across holds.
 */
let shared: ScrollIdle | null = null
let holders = 0
const sharedIdle = () => (shared ??= typeof window === 'undefined' ? null : createScrollIdle(window, undefined, false))

/** A table needs to know about the reader's scrolls from now on; returns its release (the last one stops listening). */
export function holdScrollIdle(): () => void {
  const idle = sharedIdle()
  if (!idle) return () => {}
  if (holders++ === 0) idle.attach()
  let held = true
  return () => {
    if (!held) return
    held = false
    if (--holders === 0) idle.detach()
  }
}

/** Round 20 phase 2 (Gd): told when the reader starts a scroll anywhere on the page; returns its removal. */
export const onScrollStart = (run: () => void) => sharedIdle()?.onScrollStart(run) ?? (() => {})
/** Round 20 phase 2 (Gd): milliseconds since the reader's last scroll event. */
export const sinceScroll = () => sharedIdle()?.sinceScroll() ?? Number.POSITIVE_INFINITY
export const userScrolling = () => sharedIdle()?.userScrolling() ?? false
export const whenScrollIdle = (run: () => void) => {
  const idle = sharedIdle()
  if (idle) return idle.whenScrollIdle(run)
  run()
  return () => {}
}
export const scrollIdle = () => new Promise<void>((resolve) => whenScrollIdle(resolve))
/** Scrolls the page to `y` as the table's own move (a hold), not the reader's scroll. Always instant (the root is smooth). */
export function scrollPageTo(y: number) {
  if (Math.abs(window.scrollY - y) < 0.5) return
  window.scrollTo({ top: y, behavior: 'instant' })
  // Where the page landed (a scroll past the end is clamped): the event that follows reports that place.
  sharedIdle()?.noteOwnScroll(window.scrollY)
}
/**
 * Scrolls the page by `dy` as the table's own move (a hold's correction, relative to wherever the page now is).
 * Round 20 (review 3, #6): an instant absolute scroll, never `scrollBy(0, dy)`: the root has `scroll-behavior: smooth`
 * (style.css), so the numeric form glided the row being read and the scroll position recorded after it was the old one.
 */
export function scrollPageBy(dy: number) {
  if (Math.abs(dy) < 0.5) return
  scrollPageTo(window.scrollY + dy)
}
