import type { Directive } from 'vue'

/*
 * The page's scroll lock while a modal layer is open (overlayStack.syncOverlays, the only writer of the page's
 * overflow): body.modal-open hides the page's overflow (style.css). Round 21: locking never changes the width the page
 * is laid out in, and nothing visible moves sideways. Where it did, the page moved under the scrim and every table
 * behind the layer refitted to the new width (round 20's trace: one 395ms resize callback restyling 14k elements, in
 * the click that opened a usage record).
 * - Nothing is inferred about the platform. The lock measures the width the page has without it (one read of <html>)
 *   and gives <html> `padding-right: calc(100% - <that width>px)`: 100% is the width the root gets once the overflow
 *   is hidden, so the padding is exactly the room the hidden scrollbar leaves behind, worked out by the browser at any
 *   zoom: the app's own 8px scrollbar where a Mac's floating scrollbars keep no gutter for it, a classic scrollbar in
 *   the phone shell (`scrollbar-gutter: auto`), nothing where scrollbars take no room (phones, Firefox on a Mac).
 * - Where a stable gutter outlives the lock (the desktop shell, theme/shell.css, with scrollbars that take room of
 *   their own: Windows), the root stays as wide as it was and nothing is added: one more read of <html>, done only
 *   with a stable gutter, says so and the padding goes again. The page then looks exactly as without this module.
 * - On <html> rather than <body>: its content box stays the size it was, so nothing observing it (the windowed tables
 *   watch <html>) hears of the lock.
 * - Every resize of the window while locked (a height alone too: the page can stop or start overflowing; across the
 *   820/821px shell boundary the gutter changes kind) measures again: the lock is lifted, the width read, the lock put
 *   back, all before anything is drawn. The page keeps the width it would have without the lock at the new size.
 * - Viewport-fixed boxes anchored to the right (a toast, the support bubble's lane, the phone's tab bar) would move by
 *   the room given back: they take `--lock-gap` (v-lock-gap below) and add it to their right offset. It is the same
 *   calc as the padding, so it is only meaningful in a horizontal offset of a box fixed to the viewport (100% is then
 *   the viewport's width). Set on those elements only: on <html> it would restyle the whole page.
 * Forced layouts when a lock starts: one (reading <html>), two with a stable gutter and a scrollbar taking room
 * (as many as round 21's first version, whose second was a probe element). A stacked layer reads nothing.
 */

/** How to stop following the window while the outermost lock lasts (null: unlocked). */
let stopFollowing: (() => void) | null = null
/** The room given back, as a CSS length for a viewport-fixed box's right offset ('' while there is none). */
let gap = ''
const gapped = new Set<HTMLElement>()

const paint = (el: HTMLElement) => (gap ? el.style.setProperty('--lock-gap', gap) : el.style.removeProperty('--lock-gap'))

function setGap(next: string) {
  if (next === gap) return
  gap = next
  gapped.forEach(paint)
}

/** The room the lock gives back to the right of the page, for a viewport-fixed box's right offset ('' : none). */
export const lockGap = () => gap

/**
 * `v-lock-gap`: a viewport-fixed element anchored to the right keeps its place while a modal layer is open. It gets
 * `--lock-gap` (unset while nothing is given back) and must add it to its right offset: `right: calc(1rem +
 * var(--lock-gap, 0px))`.
 */
export const vLockGap: Directive<HTMLElement> = {
  mounted(el) {
    gapped.add(el)
    if (gap) paint(el)
  },
  unmounted(el) {
    gapped.delete(el)
  }
}

function lock(root: HTMLElement, body: HTMLElement) {
  const width = root.getBoundingClientRect().width
  const stable = (getComputedStyle(root).scrollbarGutter ?? '').startsWith('stable')
  let next = ''
  // innerWidth (whole pixels) only says whether a scrollbar takes room at all; the room itself is the calc's.
  if (width > 0 && window.innerWidth - width >= 1) {
    next = `calc(100% - ${width}px)`
    root.style.setProperty('padding-right', next)
  }
  body.classList.add('modal-open')
  if (next && stable && root.getBoundingClientRect().width - width < 0.5) {
    next = ''
    root.style.removeProperty('padding-right')
  }
  setGap(next)
}

function unlock(root: HTMLElement, body: HTMLElement) {
  body.classList.remove('modal-open')
  root.style.removeProperty('padding-right')
}

/** Locks (or releases) the page's scrolling, keeping the width the page is laid out in. */
export function setScrollLock(on: boolean) {
  const body = document.body
  const root = document.documentElement
  if (body.classList.contains('modal-open') === on) return
  if (!on) {
    stopFollowing?.()
    stopFollowing = null
    unlock(root, body)
    setGap('')
    return
  }
  lock(root, body)
  const follow = () => {
    unlock(root, body)
    lock(root, body)
  }
  // Capture: before the window's other resize listeners, so they read the page as locked at the new size.
  window.addEventListener('resize', follow, true)
  stopFollowing = () => window.removeEventListener('resize', follow, true)
}
