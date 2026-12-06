import { onUnmounted, watch, type ComputedRef, type Ref } from 'vue'
import { trace } from './probes'
import { captureRowFocus, focusWasDropped, moveFocusToLast, type RowFocus } from './rowFocus'
import { scrollPageBy, userScrolling } from './scrollIdle'
import { isPrepend, listEnd } from './windowRows'

/*
 * The reading place in a fully rendered table (round 19, P1; round 20 fixes). The rows being read stay where they are on
 * screen when records arrive above them. Where the browser anchors the scroll (overflow-anchor) it keeps them there
 * itself; Safari before 27 has no scroll anchoring, and at a phone's width Chrome's anchoring keeps no row of the table.
 * So the table holds the row being read: its top is read once before the new rows go in, and the page is scrolled by the
 * row's shift after the patch's layout, before paint. Where the browser has already kept the row, the shift is 0.
 *
 * Round 20:
 * - The hold lasts while the refresh settles, not for one report: the fit that follows a refresh whose widest record
 *   came or went changes the rows' heights in a later report (WebKit 412: the row then moved ~400 px and stayed).
 * - It is applied at the first of the body's ResizeObserver report and the next animation frame, so a report the
 *   browser delivers a frame late (the patch inside another observer's delivery) never paints the row elsewhere first.
 * - In a table windowed against the document (`decisions`: the usage tables, also while they render in full):
 *   - decision 3: at the top of the list (its first row in view, under the page's top bar too) new records show there:
 *     the page stays where it was, also against the browser's own anchoring of the half-hidden first row;
 *   - decision 2: the row held is the round-19 row, else the nearest other row in view still on the page; when every
 *     row in view has left the page, the reader stays at the list's end (listEnd: no jump), and focus in a row that
 *     left moves to the same control on the last row, else to the table.
 */

type Token = string | number | object | symbol
type Session = {
  /** 'top': the page's scroll is kept (decision 3); 'rows': a row's top, else the body's bottom edge. */
  mode: 'top' | 'rows'
  scroller: HTMLElement | null
  y: number
  rows: Array<{ key: string; top: number }>
  /** The body's bottom edge and the view's, before the patch (decision 2). */
  bottom: number
  viewBottom: number
  /** The row or edge held once the patch is laid out (null until then). */
  held: { el: HTMLElement | null; top: number } | null
  until: number
  /** 'top': the list's first row before the patch, by key, and its top on screen (triage 2: the browser's anchoring). */
  first?: { key: string; top: number }
}

/** How long the hold follows the refresh's later layouts (the fit's writes, a late font) after the patch. */
const SETTLE_MS = 400

export type RowHoldOptions = {
  wrapper: Ref<HTMLElement | null>
  body: Ref<HTMLElement | null>
  rowKeys: ComputedRef<Token[]>
  /** The rows are all rendered (not windowed). */
  active: () => boolean
  /** Decisions 2 and 3 (a document-windowed table). */
  decisions: boolean
  /** The new rows are a refresh of these (not another page, filter or order). */
  isRefresh: (current: Token[], previous: Token[]) => boolean
  viewOf: (el: HTMLElement) => { parent: HTMLElement | null; top: () => number }
}

/** The first row whose top is in [top, bottom), by a halving search over the rows (before the patch). */
function firstRowInView(body: HTMLElement, top: number, bottom: number) {
  const rows = body.children
  let lo = 0
  let hi = rows.length - 1
  let found: { el: HTMLElement; top: number } | null = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const rowTop = rows[mid].getBoundingClientRect().top
    if (rowTop >= top) {
      found = { el: rows[mid] as HTMLElement, top: rowTop }
      hi = mid - 1
    } else lo = mid + 1
  }
  return found && found.top < bottom && found.el.dataset.rowId !== undefined ? found : null
}

export function useRowHold(o: RowHoldOptions) {
  let session: Session | null = null
  let observer: ResizeObserver | null = null
  let frame = 0
  let focus: RowFocus | null = null

  const scrollOf = (s: Session) => (s.scroller ? s.scroller.scrollTop : window.scrollY)
  const scrollBy = (s: Session, dy: number) => {
    if (s.scroller) s.scroller.scrollTop += dy
    // The page's scroll as the table's own (not the reader's: the hold goes on through it).
    else scrollPageBy(dy)
  }

  function end() {
    session = null
    observer?.disconnect()
    if (frame) cancelAnimationFrame(frame)
    frame = 0
  }

  /** Once the patch is laid out: what is held, and where it is now. */
  function resolve(s: Session) {
    if (s.held || s.mode === 'top') return
    const body = o.body.value
    if (!body) return
    for (const row of s.rows) {
      const el = body.querySelector<HTMLElement>(`:scope > tr[data-row-id="${CSS.escape(row.key)}"]`)
      if (el) {
        s.held = { el, top: row.top }
        return
      }
    }
    if (o.decisions) s.held = { el: null, top: listEnd(s.bottom, s.viewBottom) }
  }

  /**
   * Round 20 triage 2 (decision 3, WebKit): the browser's own scroll anchoring scrolls the page to keep the half-hidden
   * first row where it was, and the scroll event it sends reads as the reader's (userScrolling), so the hold ended
   * without putting the page back. A page that moved while that row kept its place on screen was moved by the anchoring,
   * not by the reader.
   */
  function anchoredOnFirst(s: Session) {
    if (s.mode !== 'top' || !s.first || Math.abs(scrollOf(s) - s.y) < 0.5) return false
    const el = o.body.value?.querySelector<HTMLElement>(`:scope > tr[data-row-id="${CSS.escape(s.first.key)}"]`)
    return !!el && Math.abs(el.getBoundingClientRect().top - s.first.top) < 0.5
  }

  /** Puts the held row (or edge, or the page) back where it was. */
  function correct() {
    const s = session
    if (!s) return
    if (performance.now() > s.until || (userScrolling() && !anchoredOnFirst(s))) return end()
    if (s.mode === 'top') {
      const shift = scrollOf(s) - s.y
      if (Math.abs(shift) >= 0.5) {
        trace('rowsKeptAtTop')
        scrollBy(s, -shift)
      }
      return
    }
    resolve(s)
    const held = s.held
    const body = o.body.value
    if (!held || !body || (held.el && !held.el.isConnected)) return end()
    const now = held.el ? held.el.getBoundingClientRect().top : body.getBoundingClientRect().bottom
    const shift = now - held.top
    if (Math.abs(shift) >= 0.5) {
      trace('rowsHeld')
      scrollBy(s, shift)
    }
  }

  const onReport = () => correct()

  function start(s: Session) {
    session = s
    // A fresh observation reports after this patch's layout even when the body keeps its size; later reports follow the
    // refresh's own layouts (the fit's) while it settles.
    observer ??= new ResizeObserver(onReport)
    observer.disconnect()
    const body = o.body.value
    if (body) observer.observe(body)
    if (frame) cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      correct()
    })
  }

  /** The rows in view before the patch, the round-19 row first and the rest by their distance from it. */
  function viewedRows(body: HTMLElement, top: number, bottom: number) {
    const seen: Array<{ key: string; top: number }> = []
    let first = -1
    for (const tr of Array.from(body.children) as HTMLElement[]) {
      const key = tr.dataset.rowId
      if (key === undefined) continue
      const rect = tr.getBoundingClientRect()
      if (rect.top >= bottom) break
      if (rect.bottom <= top) continue
      if (first < 0 && rect.top >= top) first = seen.length
      seen.push({ key, top: rect.top })
    }
    const at = first < 0 ? 0 : first
    return seen
      .map((row, i) => ({ row, d: Math.abs(i - at) + (i < at ? 0.5 : 0) }))
      .sort((a, b) => a.d - b.d)
      .map(({ row }) => row)
  }

  watch(
    o.rowKeys,
    (current, previous) => {
      end()
      focus = null
      if (!o.active() || typeof ResizeObserver === 'undefined' || userScrolling()) return
      const body = o.body.value
      const wrapper = o.wrapper.value
      const first = body?.firstElementChild
      if (!first || !wrapper || !body) return
      const refresh = o.decisions ? o.isRefresh(current, previous) : isPrepend(current, previous)
      if (!refresh) return
      if (o.decisions) focus = captureRowFocus(body)
      const view = o.viewOf(wrapper)
      const scroller = wrapper.scrollTop > 0 ? wrapper : view.parent
      const y = scroller ? scroller.scrollTop : window.scrollY
      if (y < 1) return
      const clip = scroller?.getBoundingClientRect()
      const top = Math.max(0, clip ? clip.top : view.top())
      const bottom = Math.min(window.innerHeight, clip?.bottom ?? Infinity)
      const until = performance.now() + SETTLE_MS
      const firstRect = first.getBoundingClientRect()
      if (firstRect.bottom > top) {
        // The top of the list in view: new records show there (round 19's rule; decision 3 also against the browser's
        // anchoring of a first row half under the page's top bar).
        const key = (first as HTMLElement).dataset.rowId
        if (o.decisions && isPrepend(current, previous)) {
          start({ mode: 'top', scroller, y, rows: [], bottom: 0, viewBottom: bottom, held: null, until, first: key === undefined ? undefined : { key, top: firstRect.top } })
        }
        return
      }
      if (o.decisions) {
        const rows = viewedRows(body, top, bottom)
        if (rows.length) start({ mode: 'rows', scroller, y, rows, bottom: body.getBoundingClientRect().bottom, viewBottom: bottom, held: null, until })
        return
      }
      const found = firstRowInView(body, top, bottom)
      if (found) start({ mode: 'rows', scroller, y, rows: [{ key: found.el.dataset.rowId as string, top: found.top }], bottom: 0, viewBottom: bottom, held: null, until })
    },
    { flush: 'pre' }
  )

  if (o.decisions) {
    watch(
      o.rowKeys,
      (current) => {
        const was = focus
        focus = null
        if (!was || current.some((key) => String(key) === was.key) || !focusWasDropped()) return
        const body = o.body.value
        const last = body ? (Array.from(body.querySelectorAll<HTMLElement>(':scope > tr[data-row-id]')).pop() ?? null) : null
        moveFocusToLast(last, o.wrapper.value?.querySelector<HTMLElement>(':scope > table') ?? null, was)
      },
      { flush: 'post' }
    )
  }

  onUnmounted(() => {
    end()
    observer = null
  })
}
