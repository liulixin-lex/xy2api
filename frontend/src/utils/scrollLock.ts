/*
 * The page's scroll lock while a modal layer is open (overlayStack.syncOverlays): body.modal-open hides the page's
 * overflow (style.css). Round 21: locking must not change the width the page is laid out in. Where it did, the page
 * moved sideways under the scrim and every table behind the layer refitted to the new width (round 20's trace: one
 * 395ms resize callback restyling 14k elements, in the click that opened a usage record).
 * - The desktop shell keeps the scrollbar's gutter on <html> (theme/shell.css `scrollbar-gutter: stable`). Where the
 *   browser's scrollbars take room of their own (classic scrollbars: Windows, a Mac set to always show them), the
 *   gutter outlives the lock as an empty strip where the scrollbar was, and nothing more is needed.
 * - Where they float over the page (a Mac's default), the app's own scrollbar (style.css ::-webkit-scrollbar, 8px in
 *   Chrome and Safari) still takes room, but no gutter is kept for it once hidden; the phone shell keeps no gutter at
 *   all (`auto`), so a classic scrollbar there goes too. <html> then takes that width back as right padding, from its
 *   width measured just before the lock (exact at any zoom), and gives it up with the lock. On <html> rather than
 *   <body>: its content box stays the size it was, so nothing observing it (the windowed tables watch <html>) hears of
 *   the lock.
 * Scrollbars that take no room (phones, Firefox on a Mac) leave nothing to give back: nothing changes.
 */

/** The padding this module put on <html> (null: none), and how to stop following the window while it is there. */
let padded: { stop: () => void } | null = null

/**
 * Whether the browser's own scrollbars take room, as opposed to floating over the page. A non-auto scrollbar-width
 * turns ::-webkit-scrollbar off for the probe (Chrome, Safari), so the probe shows the platform's scrollbar;
 * `!important` in the style attribute wins over a test harness forcing `scrollbar-width: auto !important` everywhere.
 */
function classicScrollbars(): boolean {
  const probe = document.createElement('div')
  probe.style.cssText =
    'position:absolute;top:0;left:-10000px;width:100px;height:100px;overflow:scroll;visibility:hidden;pointer-events:none;scrollbar-width:thin !important'
  document.body.appendChild(probe)
  const room = probe.offsetWidth - probe.clientWidth
  probe.remove()
  return room > 0
}

/** Whether <html> keeps a gutter for its hidden scrollbar: a stable gutter (the desktop shell) and scrollbars that take room. */
const keepsGutter = (root: HTMLElement) => (getComputedStyle(root).scrollbarGutter ?? '').startsWith('stable') && classicScrollbars()

function release(root: HTMLElement) {
  if (!padded) return
  padded.stop()
  padded = null
  root.style.removeProperty('padding-right')
}

/** Locks (or releases) the page's scrolling, keeping the width the page is laid out in. */
export function setScrollLock(on: boolean) {
  const body = document.body
  const root = document.documentElement
  if (body.classList.contains('modal-open') === on) return
  if (!on) {
    body.classList.remove('modal-open')
    release(root)
    return
  }
  release(root)
  // The width the page is laid out in now: the viewport less the scrollbar or the gutter kept for it.
  const width = root.getBoundingClientRect().width
  const taken = window.innerWidth - width
  if (width > 0 && taken >= 0.5 && !keepsGutter(root)) {
    // Padding in % is of the viewport's width once the scrollbar has gone: the page keeps exactly `width`. A window
    // resized while locked keeps the page following it, less the room the scrollbar took (none where <html> now keeps
    // a gutter of its own: the window crossed into the desktop shell).
    root.style.setProperty('padding-right', `calc(100% - ${width}px)`)
    const follow = () => root.style.setProperty('padding-right', keepsGutter(root) ? '0px' : `${taken}px`)
    window.addEventListener('resize', follow)
    padded = { stop: () => window.removeEventListener('resize', follow) }
  }
  body.classList.add('modal-open')
}
