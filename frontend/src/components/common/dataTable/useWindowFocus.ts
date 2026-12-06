import { nextTick, onMounted, onUnmounted, type ComputedRef, type Ref } from 'vue'
import { trace } from './probes'

/*
 * Keyboard focus in a document-windowed table (round 20).
 * - The row holding focus stays mounted wherever the window goes (the pin: the window's rangeExtractor keeps it), until
 *   another row takes focus.
 * - Sequential focus across the window's edges goes where the fully rendered table's would (round 20 xb). The window
 *   adds no tab stop of its own: right after a Tab key, a landing that passed over unmounted rows only is corrected to
 *   the row the full render would have reached:
 *   - forward, from before the table or a mounted row, to a later mounted row or past the table: the first stop of the
 *     first unmounted row in between;
 *   - backward, mirrored: the last stop of the last unmounted row in between.
 *   A landing that passed over a mounted row is the browser's own answer (it stops nowhere in a row) and stays. A stop is
 *   what this browser stops at: a link or button once a Tab landing has shown that it does, and not once a Tab has
 *   passed over a mounted row's links (learned on the page; until then not in WebKit, where Safari's default does not,
 *   and yes elsewhere). A browser that stops at nothing in a row never lands in one, and is never corrected.
 */

/** What sequential focus can stop at in a row (the row itself first, when it takes focus), in document order. */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const TEXT_STOP = 'input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=image], [type=range], [type=color], [type=file]), select, textarea, [tabindex], [contenteditable]:not([contenteditable=false])'

const focusablesOf = (tr: HTMLElement) =>
  [tr, ...Array.from(tr.querySelectorAll<HTMLElement>(FOCUSABLE))].filter(
    (el) => el.matches(FOCUSABLE) && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  )

export type WindowFocusOptions = {
  wrapper: Ref<HTMLElement | null>
  body: Ref<HTMLElement | null>
  sortedData: ComputedRef<any[]>
  shouldVirtualize: ComputedRef<boolean>
  pinnedKey: Ref<string | null>
  keyText: (row: any, index: number) => string
}

export function useWindowFocus(o: WindowFocusOptions) {
  const { body: bodyRef, pinnedKey } = o
  let navDir = 0
  let navAll = false
  let navScroll: { x: number; y: number; left: number; top: number } | null = null
  let navClear = 0
  let linksAreStops: boolean | null = null
  const linksStop = () => linksAreStops ?? !(typeof navigator !== 'undefined' && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|OPR/.test(navigator.userAgent))
  const isNavStop = (el: HTMLElement, all: boolean) => all || el.matches(TEXT_STOP) || linksStop()

  const onNavKey = (event: KeyboardEvent) => {
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey) return
    navDir = event.shiftKey ? -1 : 1
    // Option-Tab in Safari stops at every item: for that key, not learned as the page's setting.
    navAll = event.altKey
    // Where the page and the box were before the key: a corrected landing is focused from here. The browser's own
    // landing (a mounted row further on) has already scrolled to itself, and the corrected row, focused from there, was
    // scrolled into view from the wrong place (Chromium, admin 412: 54px lower than the full render's).
    const wrapper = o.wrapper.value
    navScroll = { x: window.scrollX, y: window.scrollY, left: wrapper?.scrollLeft ?? 0, top: wrapper?.scrollTop ?? 0 }
    if (navClear) clearTimeout(navClear)
    // The browser moves focus in the key's default action, before this task ends.
    navClear = window.setTimeout(() => {
      navDir = 0
      navClear = 0
    })
  }

  async function onNavFocus(event: FocusEvent) {
    const dir = navDir
    const all = navAll
    const scrollAt = navScroll
    if (!dir) return
    navDir = 0
    const to = event.target as HTMLElement | null
    if (!to || !(to instanceof HTMLElement)) return
    if (!all && !to.matches(TEXT_STOP)) linksAreStops = true
    const body = bodyRef.value
    const data = o.sortedData.value ?? []
    if (!body || !o.shouldVirtualize.value || !data.length) return
    const from = event.relatedTarget as HTMLElement | null
    // An element's place against the rows: a row's index, -1 before the body (the header, the box), the count after it.
    const placeOf = (el: HTMLElement | null, fallback: number) => {
      if (!el) return fallback
      const tr = el.closest('tr[data-row-id]') as HTMLElement | null
      if (tr && tr.parentElement === body && tr.dataset.index !== undefined) return Number(tr.dataset.index)
      if (body.contains(el)) return null
      return el.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : data.length
    }
    const a = placeOf(from, dir > 0 ? -1 : data.length)
    const b = placeOf(to, dir > 0 ? data.length : -1)
    if (a === null || b === null || (b - a) * dir <= 1) return
    // A mounted row passed over shows that the browser stops nowhere in a row (rows render the same cells): the full
    // render would pass over the unmounted ones too. If this browser's stops were taken to include its links and
    // buttons, they are not (Firefox on macOS without "Keyboard navigation", too).
    // Round 20 (review 3, #9): a row the switch to the window still keeps but hides (data-dt-hidden, display none) is
    // not one the browser passed over: it could not stop there. Such rows count as unmounted.
    const passed = Array.from(body.children).filter((tr) => {
      const index = (tr as HTMLElement).dataset.index
      return index !== undefined && !tr.hasAttribute('data-dt-hidden') && (Number(index) - a) * dir > 0 && (b - Number(index)) * dir > 0
    }) as HTMLElement[]
    if (passed.length) {
      if (!all && passed.some((tr) => focusablesOf(tr).some((el) => el.tabIndex >= 0 && !el.matches(TEXT_STOP)))) linksAreStops = false
      return
    }
    trace('navFixes')
    // Every row in between is unmounted: the first may hold a stop, as the mounted rows do. A few rows without one end
    // the search, and the row pinned before it is pinned again.
    const pinnedBefore = pinnedKey.value
    // Focus that fell to the body in the flush (an element taken out of the document loses its focus without an event)
    // is still this landing's to move; focus anywhere else was moved by someone else meanwhile.
    const stillOurs = () => document.activeElement === to || document.activeElement === document.body || document.activeElement === null
    for (let i = a + dir, tries = 0; (b - i) * dir > 0 && tries < 3; i += dir, tries++) {
      const key = o.keyText(data[i], i)
      pinnedKey.value = key
      await nextTick()
      if (!stillOurs()) return
      const row = body.querySelector<HTMLElement>(`:scope > tr[data-row-id="${CSS.escape(key)}"]`)
      const stops = row ? focusablesOf(row).filter((el) => isNavStop(el, all)) : []
      const stop = dir > 0 ? stops[0] : stops[stops.length - 1]
      if (stop) {
        // From where the key was pressed, as the fully rendered table's Tab would have scrolled (in this task: no frame
        // is painted at either place in between).
        const wrapper = o.wrapper.value
        if (scrollAt && (window.scrollX !== scrollAt.x || window.scrollY !== scrollAt.y)) window.scrollTo({ left: scrollAt.x, top: scrollAt.y, behavior: 'instant' })
        if (scrollAt && wrapper && (wrapper.scrollLeft !== scrollAt.left || wrapper.scrollTop !== scrollAt.top)) wrapper.scrollTo({ left: scrollAt.left, top: scrollAt.top, behavior: 'instant' })
        stop.focus()
        return
      }
    }
    if (!stillOurs()) return
    pinnedKey.value = pinnedBefore
    // The browser's own landing, if the flush took its focus away (it is the answer when no row in between has a stop).
    if (document.activeElement !== to && to.isConnected) {
      await nextTick()
      if (document.activeElement === document.body || document.activeElement === null) to.focus({ preventScroll: true })
    }
  }

  onMounted(() => {
    document.addEventListener('keydown', onNavKey, true)
    // Bubbling, so it runs after the body's own focusin (onBodyFocusIn), which pins the row the browser landed in.
    document.addEventListener('focusin', onNavFocus)
  })
  onUnmounted(() => {
    document.removeEventListener('keydown', onNavKey, true)
    document.removeEventListener('focusin', onNavFocus)
    if (navClear) clearTimeout(navClear)
  })

  /** Keyboard focus in a row: the row stays mounted, wherever the window goes, until another row takes focus. */
  const onBodyFocusIn = (event: FocusEvent) => {
    const tr = (event.target as Element | null)?.closest?.('tr[data-row-id]') as HTMLElement | null
    if (tr && tr.parentElement === bodyRef.value && tr.dataset.rowId !== pinnedKey.value) pinnedKey.value = tr.dataset.rowId ?? null
  }

  return { onBodyFocusIn }
}
