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
  dispose(): void
}

type Clock = () => number

export function createScrollIdle(win: Window, now: Clock = () => performance.now()): ScrollIdle {
  const hasScrollEnd = 'onscrollend' in win
  let lastScrollAt = Number.NEGATIVE_INFINITY
  let scrollOpen = false
  let ownY: number | null = null
  const waiters = new Set<() => void>()
  const starts = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const userScrolling = () =>
    hasScrollEnd ? scrollOpen && now() - lastScrollAt < SCROLL_STALE_MS : now() - lastScrollAt < SCROLL_IDLE_MS

  function release() {
    timer = undefined
    if (userScrolling()) {
      arm()
      return
    }
    scrollOpen = false
    const run = [...waiters]
    waiters.clear()
    run.forEach((fn) => fn())
  }
  function arm() {
    if (timer !== undefined) return
    // With scrollend the timer only covers a scrollend that never comes: it wakes when that cap would end.
    const wait = hasScrollEnd ? Math.max(16, SCROLL_STALE_MS - (now() - lastScrollAt)) : SCROLL_IDLE_MS
    timer = setTimeout(release, wait)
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

  const onScroll = (event: Event) => {
    const page = event.target === win.document || event.target === win.document.documentElement
    if (page && ownY !== null) {
      const own = Math.abs(win.scrollY - ownY) < 1
      ownY = null
      if (own) return
    }
    const starting = starts.size > 0 && !userScrolling()
    lastScrollAt = now()
    scrollOpen = true
    if (starting) starts.forEach((run) => run())
  }
  const onScrollEnd = () => {
    scrollOpen = false
    if (!waiters.size) return
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    release()
  }
  const options = { capture: true, passive: true } as const
  win.addEventListener('scroll', onScroll, options)
  if (hasScrollEnd) win.addEventListener('scrollend', onScrollEnd, options)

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
    dispose() {
      win.removeEventListener('scroll', onScroll, options)
      win.removeEventListener('scrollend', onScrollEnd, options)
      if (timer !== undefined) clearTimeout(timer)
      waiters.clear()
      starts.clear()
    }
  }
}

const shared: ScrollIdle | null = typeof window === 'undefined' ? null : createScrollIdle(window)

/** Round 20 phase 2 (Gd): told when the reader starts a scroll anywhere on the page; returns its removal. */
export const onScrollStart = (run: () => void) => (shared ? shared.onScrollStart(run) : () => {})
/** Round 20 phase 2 (Gd): milliseconds since the reader's last scroll event. */
export const sinceScroll = () => shared?.sinceScroll() ?? Number.POSITIVE_INFINITY
export const userScrolling = () => shared?.userScrolling() ?? false
export const whenScrollIdle = (run: () => void) => (shared ? shared.whenScrollIdle(run) : (run(), () => {}))
export const scrollIdle = () => new Promise<void>((resolve) => whenScrollIdle(resolve))
/** Scrolls the page to `y` as the table's own move (a hold), not the reader's scroll. */
export function scrollPageTo(y: number) {
  if (Math.abs(window.scrollY - y) < 0.5) return
  window.scrollTo({ top: y, behavior: 'instant' })
  // Where the page landed (a scroll past the end is clamped): the event that follows reports that place.
  shared?.noteOwnScroll(window.scrollY)
}
/** Scrolls the page by `dy` as the table's own move (a hold's correction, relative to wherever the page now is). */
export function scrollPageBy(dy: number) {
  if (Math.abs(dy) < 0.5) return
  window.scrollBy(0, dy)
  shared?.noteOwnScroll(window.scrollY)
}
