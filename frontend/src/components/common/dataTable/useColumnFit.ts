import { onUnmounted, ref, useId, type ComputedRef, type Ref } from 'vue'
import type { Column } from '../types'
import { createFitSheet } from './fitSheet'
import { fitNote, trace } from './probes'
import { userScrolling, whenScrollIdle } from './scrollIdle'

/*
 * Round 18 (G2, the owner's choice 乙): every data column is as wide as its content, header included (from 768px its
 * header cell is 1px wide in the table's sizing, so the column is its widest cell). The room the columns leave goes to
 * the blank before the actions (.dt-filler: the one column without a width, so the browser gives it all of the excess),
 * except what goes first to the wrapped columns' one-line room and then to the gaps between data columns: evenly, at
 * most GAP_MAX each, as extra side padding on the data cells (--dt-gap-half a side; the first and last cells keep their
 * insets). The gap is worked out from what the layout already shows (the room is the blank plus the gaps now applied),
 * so it is the same answer however often it is read. When the content is wider than the box there is no extra gap and
 * no blank: the table scrolls sideways. A phone keeps its layout (no gap, no boost).
 *
 * Round 19 (P1): when the table fits. The fit's inputs are the box's width, the layout (wide or a phone, fixed or not),
 * the columns and what the wrapped columns render; a refresh that changes none of them fits nothing. Every fit runs in
 * the ResizeObserver's callback for the box, after the browser has laid the frame out: its reads force no layout, and
 * its writes are laid out once, before the frame is painted. A change noticed elsewhere (new content, the columns, a
 * header cell's own width) observes the box again, so the observer reports it after the next layout ("kick"). The
 * observer ignores a change of height (rows in or out, a row growing) and a header cell's resize that follows the fit's
 * own writes. While the reader scrolls, a fit waits for the scroll to end; the first fit with rows never waits.
 *
 * Round 20 (E1): the fit's values go to the elements that read them, through the table's own sheet (fitSheet), never
 * on the wrapper, where every element inherited them and each change restyled the whole table (Dec 5: a gap and boost
 * change declared on the wrapper took the S2 refresh from no long task to 57 ms at 4x CPU, 1700 px). They are not
 * registered (@property): a registered value declared on each cell costs every new row (about 45 ms of style per 100
 * new rows at 4x, 342 against 300 ms; A: 282), which made the next page show later than A. Unregistered values inherit,
 * so a cell's children take none of their own (DataTable.vue) and a change restyles the cells, not their content; a
 * .dt-gap-reader below a cell gets its own.
 */

export const GAP_MAX = 40
/** A cap on the content kept per column (a long-lived log page sees new content on every refresh). */
const SIG_CACHE_MAX = 2000

export const wideLayout = () =>
  typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 768px)').matches

/** `fixed`: the cap never grows to the column's one-line width (Column.wrapFixed; review 3, #11). */
export type WrapBox = { col: number; cap: number; fixed?: boolean; class: string; style: Record<string, string> }

/** What the document window adds to the fit (late-bound: the window is set up after the fit). */
export type FitHooks = {
  /** The rows are windowed against the document: the wrap widths are the window's, per record. */
  windowed(): boolean
  /** What every record's measure depends on changed (columns, wide or phone, zoom, fonts). */
  layoutChanged(): void
  /** After each layout check (the body's place, what the rows' heights depend on). */
  afterCheck(): void
  /** Right before the fit writes (the window's extent hold). */
  beforeWrite(wrapper: HTMLElement): void
  /** A record not on screen has a frozen identity of more than two lines (the window's measures). */
  identityTall(): boolean
}

export type ColumnFitOptions = {
  wrapper: Ref<HTMLElement | null>
  body: Ref<HTMLElement | null>
  probe: Ref<HTMLElement | null>
  columns: () => Column[]
  stickyFirstColumn: () => boolean
  hasRows: ComputedRef<boolean>
  wrapBoxes: ComputedRef<Array<WrapBox | null>>
  cellClasses: ComputedRef<string[]>
  dataGapCount: ComputedRef<number>
  hooks: FitHooks
}

type WrapWidth = { sig: string; width: number }

/*
 * Round 20 phase 2 (the accounts flip rule, track A): what each mounted table's columns need, by its scroll box (the
 * wrapper DataTable exposes as tableWrapperEl). A page that picks between scrolling as a whole and a bounded region
 * (AccountsView's measureFit, usePaperList's measure) holds only that box; it asks here by it, so no list page has to
 * pass anything on. A box with no fit attached (not mounted yet, or gone) answers null.
 */
const needByBox = new WeakMap<Element, () => number | null>()
/** The fit's own column need for the table in this scroll box (columnNeed below), or null without a fit. */
export function columnNeedOf(box: Element): number | null {
  return needByBox.get(box)?.() ?? null
}

const wrapSignature = (box: HTMLElement) => `${box.getElementsByTagName('*').length}\u0001${box.textContent ?? ''}`

export function useColumnFit(options: ColumnFitOptions) {
  const { wrapper: wrapperRef, body: bodyRef, probe: probeRef, hasRows, wrapBoxes, cellClasses, dataGapCount, hooks } = options

  const isScrollable = ref(false)
  /**
   * What the frozen parts cover of the scroll area: the left frozen columns, the right one and the sticky header. The
   * wrapper's scroll padding keeps them out of the area a focused cell is scrolled into (mobile list plan).
   */
  const freezeInsets = ref({ left: 0, right: 0, top: 0 })

  /* ---- The table's own rules ---- */
  const fitId = useId()
  const fitRoot = `[data-dt-fit="${fitId}"]`
  /** The table's rows and the probe's copies (a probe table is a direct child of a .dt-probe in the wrapper). */
  const fitRows = `:is(${fitRoot} > table, ${fitRoot} > .dt-probe > table) > :is(thead, tbody) > tr`
  const gapSelector = `${fitRows} > .dt-col, ${fitRows} > td .dt-gap-reader`
  /**
   * A wrapped column's boxes: in a cell, and in a sizing row's carrier (DataTableSizerRow: the window's column widths
   * come from it while the widest record is not mounted; without its boost the column was that much narrower).
   */
  const boostSelector = (col: number) => `${fitRows} > td > .dt-wrap[data-wcol="${col}"], ${fitRows} > td > .dt-sz-carrier > .dt-wrap[data-wcol="${col}"]`
  const identityCells = `${fitRows} > :is(td, th):is(.sticky-col-left, .sticky-col-left-second)`
  /**
   * Round 20 phase 2 (track A): what reads the visible width (--dt-view-w): a frozen identity's cap (DataTable's styles:
   * .table-identity, .table-identity-box and .ld-c in a frozen cell). The value is a rule on them here, as the gap is: on
   * the wrapper it was inherited by every element of the table, and each change restyled them all. The region's own
   * gutter changes the width after a page/box switch, and that write landed in a later frame (often mid-scroll): 200-350
   * ms of style at 4x CPU with Gd's 100 rows drawn. Review 4 (#13): the document window's copies of its rows
   * (measureClones: .dt-probe > .dt-sandbox > table) read it too, or a copied identity measured against 100vw.
   */
  const viewWidthReaders = `:is(${fitRoot} > table, ${fitRoot} > .dt-probe > table, ${fitRoot} > .dt-probe > .dt-sandbox > table) > :is(thead, tbody) > tr > .sticky-col :is(.table-identity, .table-identity-box, .ld-c)`
  const sheet = typeof document === 'undefined' ? null : createFitSheet(document)
  onUnmounted(() => sheet?.dispose())

  let gapExtra = 0
  /** The last fit changed a boost or the gap (round 19): the header cells' resizes that follow are its own echo. */
  let fitWrote = false
  let checkOverflowAfterFit = false
  const setGap = (next: number) => {
    if (next === gapExtra) return
    gapExtra = next
    fitWrote = true
    // Written as 0 too (not removed): a cell without a value of its own would take an outer table's.
    sheet?.set(gapSelector, '--dt-gap-half', `${next / 2}px`)
  }
  /*
   * Round 18 (the owner: a column is as wide as its content; whitespace "reasonable, not exaggerated"): a column that
   * may wrap (Column.wrap) wraps only when the table has no room for it. Before any extra gap, the room first widens the
   * wrapped columns to their one-line width (--dt-boost on the wrap box's cap), the smallest need first and only whole
   * (a column a little wider but still wrapped gains nothing); then the gaps, then the blank.
   */
  let boostApplied: number[] = []
  const setBoosts = (next: number[]) => {
    const count = Math.max(next.length, boostApplied.length)
    for (let i = 0; i < count; i++) {
      const value = next[i] ?? 0
      if (value === (boostApplied[i] ?? 0)) continue
      fitWrote = true
      sheet?.set(boostSelector(i), '--dt-boost', value > 0 ? `${value}px` : null)
    }
    boostApplied = next
  }

  /*
   * A phone's frozen identity (round 18 fix pass, R-render #5, #11): a wrapped identity may take up to min(60vw, 260px)
   * (the styles); where even that leaves a value on more than two lines, or a piece that cannot break makes the track
   * wider than that, freezing it would make the rows tall or cover the other columns, so the identity scrolls with the
   * table instead: the column keeps its place, only its frozen offset and its edge shade go. Round 20 (E1): written to
   * the identity cells alone (a class on the wrapper restyled every row of the table).
   */
  let identityScrolls = false
  const setIdentityScrolls = (next: boolean) => {
    if (next === identityScrolls) return
    identityScrolls = next
    sheet?.set(identityCells, 'left', next ? 'auto' : null)
    sheet?.set(`${identityCells}::after`, 'display', next ? 'none' : null)
  }

  const measureFreeze = (wrapper: HTMLElement) => {
    // Every header row (round 18): a frozen column under a group header has its cell in the second row. Each frozen
    // column has one header cell (its own, or one spanning both rows), so the sum is the frozen width either way.
    const head = wrapper.querySelector<HTMLElement>(':scope > table > thead')
    const width = (el: Element) => el.getBoundingClientRect().width
    // An identity that scrolls with the table (a phone) is not frozen.
    const frozenLeft = identityScrolls ? '.sticky-col-left-first' : '.sticky-col-left, .sticky-col-left-first, .sticky-col-left-second'
    const left = Array.from(head?.querySelectorAll(`:scope > tr > :is(${frozenLeft})`) ?? []).reduce((sum, th) => sum + width(th), 0)
    const rightCell = head?.querySelector(':scope > tr > .sticky-col-right')
    // A phone's touch strip on the frozen right column's left covers 8px more.
    const strip = rightCell ? getComputedStyle(rightCell, '::before') : null
    const stripWidth = strip && strip.content !== 'none' && strip.position === 'absolute' ? parseFloat(strip.width) || 0 : 0
    const next = {
      left: Math.round(left),
      right: Math.round(rightCell ? width(rightCell) + stripWidth : 0),
      top: Math.round(head?.getBoundingClientRect().height ?? 0)
    }
    const now = freezeInsets.value
    if (now.left !== next.left || now.right !== next.right || now.top !== next.top) freezeInsets.value = next
  }

  const measureIdentity = (wrapper: HTMLElement) => {
    let scrolls = false
    if (!wideLayout() && options.stickyFirstColumn()) {
      // Too wide to freeze (re-check #1: one unbreakable 62-character e-mail made a 650px frozen track that covered
      // every other column): wider than its cap (the styles' min(60vw, 260px)) plus its padding.
      const cap = Math.min((typeof window === 'undefined' ? 0 : window.innerWidth) * 0.6, 260) + 48
      // Round 21: not the rows the switch to a document window hides (data-dt-hidden: no layout, nothing to read).
      for (const cell of wrapper.querySelectorAll<HTMLElement>(':scope > table > tbody.table-body > tr:not([data-dt-hidden]) > :is(td.sticky-col-left, td.sticky-col-left-second)')) {
        if (cap > 48 && cell.getBoundingClientRect().width > cap) {
          scrolls = true
          break
        }
      }
      // Round 20: a document-windowed table knows every record's reading from its measures (most rows are not mounted).
      if (hooks.windowed() && hooks.identityTall()) scrolls = true
      const boxes = scrolls ? [] : wrapper.querySelectorAll<HTMLElement>(':scope > table > tbody.table-body > tr:not([data-dt-hidden]) > :is(td.sticky-col-left, td.sticky-col-left-second) > .dt-wrap')
      let line = 0
      for (const box of boxes) {
        const texts = box.querySelectorAll<HTMLElement>('.bt')
        for (const el of texts.length ? Array.from(texts) : [box]) {
          if (!line) {
            const style = getComputedStyle(el)
            line = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 14) * 1.4
          }
          if (el.getBoundingClientRect().height > 2 * line + 2) {
            scrolls = true
            break
          }
        }
        if (scrolls) break
      }
    }
    setIdentityScrolls(scrolls)
  }

  /**
   * Round 20 (accounts flip fix): whether the table overflows its box, read from the table's own width, not the box's
   * scrollWidth. The frozen columns' edge shades the scrollable class switches on stick out past a table that fits (a
   * page that scrolls as a whole does not clip its table's box), and scrollWidth counts them: the class kept itself on
   * after a moment's overflow, shading a table that does not scroll. A table not laid out (no width) falls back to the
   * box's scrollWidth. A box drawn scaled (a dialog's entrance at 0.98: its drawn width differs from its laid-out
   * offsetWidth) reads its layout as before, scrollWidth against clientWidth: the drawn table would read narrower than
   * the box it overflows, and the transform ending reports no resize to correct it.
   */
  const overflows = (wrapper: HTMLElement, width: number) => {
    if (Math.abs(wrapper.getBoundingClientRect().width - wrapper.offsetWidth) > 1) return wrapper.scrollWidth > width
    const tableWidth = wrapper.querySelector<HTMLElement>(':scope > table')?.getBoundingClientRect().width
    return (tableWidth || wrapper.scrollWidth) - width > 0.5
  }

  /** The visible width last written (--dt-view-w): written again only when it changes (round 19). */
  let viewWidth = -1
  // First loads and page changes keep the initial fit. A refresh can replace part of a settled page.
  let fittingRefresh = false
  const checkScrollable = () => {
    const wrapper = wrapperRef.value
    if (!wrapper) return
    // The visible width, for the frozen identity column's cap from 1024px (see the styles).
    const width = wrapper.clientWidth
    if (width !== viewWidth) {
      viewWidth = width
      sheet?.set(viewWidthReaders, '--dt-view-w', `${width}px`)
    }
    // In a full table, a shrinking cap can still be transitioning when the new gap is already in force: the overflow is
    // read on the fit's own animation frame before the scrollable class is published.
    if (fittingRefresh && fitWrote && !hooks.windowed() && typeof requestAnimationFrame !== 'undefined') checkOverflowAfterFit = true
    else isScrollable.value = overflows(wrapper, width)
    measureIdentity(wrapper)
    measureFreeze(wrapper)
    hooks.afterCheck()
  }

  /**
   * The sticky header's own height (both rows of a grouped header) as --table-head-h on the scroll box, which keeps that
   * much at its top out of reach of focus scrolling and scrollIntoView (scroll-padding-top). Read when the header
   * resizes, never per frame.
   */
  const measureHead = (measured?: number) => {
    const wrapper = wrapperRef.value
    if (!wrapper) return
    const height = measured ?? wrapper.querySelector<HTMLElement>(':scope > table > thead')?.getBoundingClientRect().height
    if (height === undefined) return
    const value = `${height}px`
    if (wrapper.style.getPropertyValue('--table-head-h') !== value) wrapper.style.setProperty('--table-head-h', value)
  }

  /*
   * Round 19 (P1): a wrapped column's one-line need without touching the live table. Each wrap box's one-line width is
   * read from a copy of it in the probe (.dt-probe: a hidden, contained table inside the box, so the copy keeps the
   * cell's font and the page's cell rules while laying it out lays out nothing else), and only for content the table has
   * not measured yet. Widths are kept by what a box renders (its text and element count, never the row's raw field) and
   * per row, so a column's need is its widest row now on the page: it shrinks when that row leaves, and a refresh whose
   * rows render what was already measured reads nothing at all.
   */
  /** One-line widths by column key, then by rendered content. */
  const widthsBySig = new Map<string, Map<string, number>>()
  /** Each row's wrap cells (by row key, then column key): what they render and its one-line width. */
  const rowWraps = new Map<string, Map<string, WrapWidth>>()
  /** Rows whose wrap cells changed since the last measure (the body's MutationObserver), or every row. */
  const dirtyRows = new Set<HTMLElement>()
  let allRowsDirty = true

  const resetWidths = () => {
    widthsBySig.clear()
    // Round 20: a document-windowed table's one-line widths are its measures, per record: each keeps its last value
    // until it is measured again, so a fit in between still sees every record.
    if (!hooks.windowed()) rowWraps.clear()
    dirtyRows.clear()
    allRowsDirty = true
  }

  /**
   * The one-line widths of the given wrap boxes, read from copies laid out together in the probe: one row of cells with
   * the columns' own cell classes, each copy uncapped and on one line. The probe is emptied again before returning.
   */
  const probeWidths = (items: Array<{ box: HTMLElement; col: number }>): number[] => {
    const probe = probeRef.value
    if (!probe || !items.length) return items.map(() => 0)
    trace('probes')
    const row = document.createElement('tr')
    const copies = items.map(({ box, col }) => {
      const cell = document.createElement('td')
      cell.className = cellClasses.value[col] ?? ''
      const copy = box.cloneNode(true) as HTMLElement
      copy.style.maxWidth = 'none'
      copy.style.whiteSpace = 'nowrap'
      cell.appendChild(copy)
      row.appendChild(cell)
      return copy
    })
    const table = document.createElement('table')
    table.appendChild(document.createElement('tbody')).appendChild(row)
    probe.appendChild(table)
    const widths = copies.map((copy) => copy.getBoundingClientRect().width)
    probe.replaceChildren()
    return widths
  }

  /**
   * Brings the rows' wrap widths up to date with what the changed rows now render (every row after a change of columns,
   * fonts or zoom). Below 768px nothing is boosted: the rows wait, all of them, for a wide layout.
   */
  const measureWrapped = (wrapper: HTMLElement) => {
    // Round 20: a document-windowed table's one-line widths are its records' measures (the window's sandbox).
    if (hooks.windowed()) {
      dirtyRows.clear()
      return
    }
    const boxes = wrapBoxes.value
    // Review 3 (#11): a fixed cap is never boosted, so its one-line widths are not needed.
    if (!boxes.some((box) => box && !box.fixed) || !wideLayout()) {
      dirtyRows.clear()
      allRowsDirty = true
      return
    }
    const rows = allRowsDirty ? Array.from(wrapper.querySelectorAll<HTMLElement>(':scope > table > tbody > tr[data-row-id]')) : Array.from(dirtyRows)
    allRowsDirty = false
    dirtyRows.clear()
    const columns = options.columns()
    const missing = new Map<string, { box: HTMLElement; col: number; key: string; sig: string; cells: Array<Map<string, WrapWidth>> }>()
    for (const tr of rows) {
      const id = tr.dataset.rowId
      if (id === undefined || !tr.isConnected) continue
      let cells = rowWraps.get(id)
      if (!cells) rowWraps.set(id, (cells = new Map()))
      for (const box of tr.querySelectorAll<HTMLElement>(':scope > td > .dt-wrap[data-wcol]')) {
        const col = Number(box.dataset.wcol)
        const key = columns[col]?.key
        if (key === undefined || !boxes[col] || boxes[col]!.fixed) continue
        const sig = wrapSignature(box)
        if (cells.get(key)?.sig === sig) continue
        const known = widthsBySig.get(key)?.get(sig)
        if (known !== undefined) {
          cells.set(key, { sig, width: known })
          continue
        }
        // One copy per distinct content: the same e-mail on many rows is measured once.
        const at = `${key}\u0000${sig}`
        const wanted = missing.get(at)
        if (wanted) wanted.cells.push(cells)
        else missing.set(at, { box, col, key, sig, cells: [cells] })
      }
    }
    if (!missing.size) return
    const items = [...missing.values()]
    const widths = probeWidths(items)
    items.forEach((item, i) => {
      let known = widthsBySig.get(item.key)
      if (!known) widthsBySig.set(item.key, (known = new Map()))
      if (known.size >= SIG_CACHE_MAX) known.clear()
      known.set(item.sig, widths[i])
      for (const cells of item.cells) cells.set(item.key, { sig: item.sig, width: widths[i] })
    })
  }

  /** Each wrapped column's need beyond its cap to show its widest row on one line, smallest first. */
  const wrapNeeds = (): Array<{ col: number; need: number }> => {
    const needs: Array<{ col: number; need: number }> = []
    const columns = options.columns()
    wrapBoxes.value.forEach((box, col) => {
      // A fixed cap (review 3, #11) takes no part in sharing the spare room.
      if (!box || box.fixed) return
      const key = columns[col].key
      let widest = 0
      for (const cells of rowWraps.values()) {
        const width = cells.get(key)?.width ?? 0
        if (width > widest) widest = width
      }
      const need = Math.ceil(widest - box.cap)
      if (need > 0) needs.push({ col, need })
    })
    return needs.sort((a, b) => a.need - b.need || a.col - b.col)
  }

  let lastFitWidth = 0
  let fitPending = false
  let fitHasRows = false
  let inObserver = false
  let kickFrame = 0
  let echoFrame = 0
  let refreshFitFrame = 0
  /** Round 21: a phone identity's release, in the frame of the rows that need it (releaseTallIdentity). */
  let releaseFrame = 0
  let cancelIdleFit: (() => void) | null = null
  let lastWide: boolean | null = null
  let lastRatio = 0
  let resizeObserver: ResizeObserver | null = null
  let resizeHandler: (() => void) | null = null
  let bodyObserver: MutationObserver | null = null
  let stopFontWatch: (() => void) | null = null

  const fitGaps = (wrapper: HTMLElement) => {
    trace('fits')
    if (userScrolling()) trace('fitsWhileScrolling')
    const gaps = dataGapCount.value
    const table = wrapper.querySelector<HTMLElement>(':scope > table')
    const filler = wrapper.querySelector<HTMLElement>(':scope > table > thead > tr > th.dt-filler')
    // No rows yet (the skeleton, the empty state): no gap. Worked out from the header alone it would be the cap, and the
    // first rows would arrive into it wider than the box for a frame. A page that lays its table out itself
    // (table-layout: fixed and widths of its own: the accounts page) keeps it: the blank takes nothing there.
    const fixedLayout = !!table && getComputedStyle(table).tableLayout === 'fixed'
    if (fixedLayout !== wrapper.classList.contains('dt-fixed-layout')) wrapper.classList.toggle('dt-fixed-layout', fixedLayout)
    // A lone data column (or one beside the frozen actions) has no gap to share but still gets its one-line room.
    if (!table || !filler || fixedLayout || !hasRows.value || !wideLayout()) {
      setBoosts([])
      return setGap(0)
    }
    const needs = wrapNeeds()
    const tableWidth = table.getBoundingClientRect().width
    const boxWidth = wrapper.clientWidth
    const shrank = boxWidth < lastFitWidth
    lastFitWidth = boxWidth
    if (shrank && tableWidth > boxWidth + 0.5 && boostApplied.some(Boolean)) {
      // Round 19: after a shrink the old caps and gaps can take less space than their nominal widths. Release them
      // before paint, then distribute the actual remaining room from the unboosted layout in the next report.
      setBoosts([])
      setGap(0)
      scheduleFit()
      return
    }
    // What the columns need without any extra gap or one-line room: the table less its blank, the gaps and what the
    // boosts add now (round 19: a boost adds only what its column's content still takes beyond the cap).
    const needOf = new Map(needs.map(({ col, need }) => [col, need]))
    const boosted = boostApplied.reduce((sum, value, col) => sum + Math.min(value || 0, needOf.get(col) ?? 0), 0)
    const fillerWidth = filler.getBoundingClientRect().width
    const need = tableWidth - fillerWidth - gaps * gapExtra - boosted
    // The room: the box's width (the table's own while it fits: the box's to the fraction).
    let spare = Math.min(tableWidth, boxWidth) - need
    const nextBoosts: number[] = []
    for (const { col, need: more } of needs) {
      if (more > spare) break
      nextBoosts[col] = more
      spare -= more
    }
    setBoosts(nextBoosts)
    fitNote(() => ({ tableWidth, boxWidth, filler: fillerWidth, gaps, gapExtra, boosted, needs: needs.map(({ col, need }) => `${col}:${need}`).join(' '), spare, boosts: nextBoosts.map((v, i) => (v ? `${i}:${v}` : '')).filter(Boolean).join(' ') }))
    if (!(spare > 0) || gaps <= 0) return setGap(0)
    const next = Math.min(GAP_MAX, Math.floor((spare / gaps) * 2) / 2)
    // Half a pixel either way is the same gap: a rounding in the layout does not move every column.
    if (Math.abs(next - gapExtra) <= 0.5 && gaps * gapExtra <= spare + 0.01) return
    setGap(next)
  }

  const runFit = (wrapper: HTMLElement) => {
    fitPending = false
    measureWrapped(wrapper)
    fitWrote = false
    // Round 20 (x2, fix 11): the window keeps its box's present height through whatever the fit's writes do to it.
    hooks.beforeWrite(wrapper)
    fitGaps(wrapper)
    fitHasRows = hasRows.value
    if (fitWrote && !echoFrame && typeof requestAnimationFrame !== 'undefined') {
      echoFrame = requestAnimationFrame(() => {
        echoFrame = 0
        fitWrote = false
        if (checkOverflowAfterFit) {
          checkOverflowAfterFit = false
          isScrollable.value = overflows(wrapper, wrapper.clientWidth)
        }
      })
    }
  }

  const kick = () => {
    const wrapper = wrapperRef.value
    if (!wrapper) return
    if (!resizeObserver || inObserver) {
      // No observer (an old browser): the next frame. Inside the observer's own callback a new observation would only
      // report a frame later anyway (and count as skipped): ask in the next frame.
      if (!kickFrame && typeof requestAnimationFrame !== 'undefined') {
        kickFrame = requestAnimationFrame(() => {
          kickFrame = 0
          if (resizeObserver) kick()
          else if (wrapperRef.value) {
            runFit(wrapperRef.value)
            checkScrollable()
          }
        })
      }
      return
    }
    resizeObserver.unobserve(wrapper)
    resizeObserver.observe(wrapper)
  }

  /** Something the fit reads may have changed: fit after the next layout, or once the reader stops scrolling. */
  const scheduleFit = () => {
    fitPending = true
    if (cancelIdleFit) return
    if ((!fitHasRows && hasRows.value) || !userScrolling()) return kick()
    cancelIdleFit = whenScrollIdle(() => {
      cancelIdleFit = null
      kick()
    })
  }

  const cancelFit = () => {
    cancelIdleFit?.()
    cancelIdleFit = null
    if (kickFrame) cancelAnimationFrame(kickFrame)
    if (echoFrame) cancelAnimationFrame(echoFrame)
    if (refreshFitFrame) cancelAnimationFrame(refreshFitFrame)
    if (releaseFrame) cancelAnimationFrame(releaseFrame)
    refreshFitFrame = 0
    releaseFrame = 0
    kickFrame = 0
    echoFrame = 0
  }

  /** An observed element's width from its entry; NaN when the entry carries no size (a change, to be safe). */
  const lastWidths = new WeakMap<Element, number>()
  const widthMoved = (entry: ResizeObserverEntry) => {
    const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect?.width
    if (width === undefined || Number.isNaN(width)) return true
    const before = lastWidths.get(entry.target)
    lastWidths.set(entry.target, width)
    return before === undefined || Math.abs(width - before) > 0.25
  }
  /**
   * A header cell's own width: its content box, which is what is observed (observeHeaderCells). The gaps are the cells'
   * padding, so the fit's own gap writes never move it and are never reported. Compared by border box, a cell reported
   * later for another reason was measured against its width from before such a write and read as moved: in a document
   * window the collapsed line under the header changes when the top spacer becomes the first body row (each cell's
   * content 0.5 px shorter at the list's top than in its middle), so every scroll between them refitted, and the gaps
   * of a refresh that the full render keeps moved by half a pixel mid-scroll (parity, user 1920 S2).
   */
  const cellMoved = (entry: ResizeObserverEntry) => {
    const width = entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect?.width
    if (width === undefined || Number.isNaN(width)) return true
    const before = lastWidths.get(entry.target)
    lastWidths.set(entry.target, width)
    return before === undefined || Math.abs(width - before) > 0.25
  }

  /** A change of what every record's measure depends on: the wrap widths are measured again (zoom, fonts). */
  const layoutChanged = (widths: boolean) => {
    if (widths) resetWidths()
    hooks.layoutChanged()
  }

  const onTableResize = (entries: readonly ResizeObserverEntry[]) => {
    const wrapper = wrapperRef.value
    if (!wrapper) return
    inObserver = true
    try {
      const head = wrapper.querySelector(':scope > table > thead')
      let atBox = false
      let boxMoved = false
      let cellsMoved = false
      let headMoved = false
      for (const entry of entries) {
        if (entry.target === wrapper) {
          atBox = true
          if (widthMoved(entry)) boxMoved = true
        } else if (entry.target === head) headMoved = true
        else if (cellMoved(entry)) cellsMoved = true
      }
      // The header's height before any fit writes: its next resize reports what a changed cap did.
      const headHeight = headMoved ? head?.getBoundingClientRect().height : undefined
      if (atBox) {
        const wide = wideLayout()
        if (wide !== lastWide) {
          if (lastWide !== null) {
            layoutChanged(false)
            // Round 20: the body is watched only from 768px (watchBody); a switch either way changes that.
            if (wrapBoxes.value.some(Boolean)) watchBody(true)
          }
          lastWide = wide
          boxMoved = true
        }
        // A zoom renders text at another size: its one-line widths are measured again.
        const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
        if (ratio !== lastRatio) {
          if (lastRatio) layoutChanged(true)
          lastRatio = ratio
          boxMoved = true
        }
      }
      // A header cell that changed width on its own (a wider value in a column that does not wrap) changes the room;
      // the cells' resizes right after the fit's own writes do not.
      if (cellsMoved && !fitWrote) fitPending = true
      // A windowed refresh's records have already taken this frame's layout: a width change they bring is fitted at the
      // next rendering opportunity, reading the rows there (a second refresh cannot publish stale caps).
      if (hooks.windowed() && fittingRefresh && atBox && !boxMoved && cellsMoved && fitPending && fitHasRows && wideLayout() && !userScrolling()) {
        if (!refreshFitFrame) {
          refreshFitFrame = requestAnimationFrame(() => {
            refreshFitFrame = 0
            if (!fitPending) return
            if (userScrolling()) return scheduleFit()
            runFit(wrapper)
            checkScrollable()
          })
        }
        if (headMoved) measureHead(headHeight)
        return
      }
      let fitted = false
      if (atBox && (boxMoved || fitPending)) {
        if ((!fitHasRows && hasRows.value) || !userScrolling()) {
          runFit(wrapper)
          fitted = true
        } else scheduleFit()
      } else if (fitPending) scheduleFit()
      if (headMoved) measureHead(headHeight)
      if (boxMoved || cellsMoved || headMoved || fitted) checkScrollable()
    } finally {
      inObserver = false
    }
  }

  /*
   * What the rows render changed (the body's MutationObserver, only while a column wraps): new rows, and rows whose wrap
   * boxes changed (a value edited in place, a cell's own component updating). Rows that leave take their widths with
   * them (pruneRows).
   */
  const onBodyMutations = (records: MutationRecord[]) => {
    const body = bodyRef.value
    let changed = false
    for (const record of records) {
      const node = record.target
      const el = node.nodeType === 1 ? (node as Element) : node.parentElement
      if (!el) continue
      if (el === body) {
        record.addedNodes.forEach((added) => {
          if (added instanceof HTMLElement && added.dataset.rowId !== undefined) {
            dirtyRows.add(added)
            changed = true
          }
        })
        continue
      }
      const tr = (el.closest('.dt-wrap') ?? (record.type === 'childList' && el.tagName === 'TR' ? el : null))?.closest<HTMLElement>('tr[data-row-id]')
      if (tr && tr.parentElement === body) {
        dirtyRows.add(tr)
        changed = true
      }
    }
    if (changed) scheduleFit()
  }
  const watchBody = (wanted: boolean) => {
    // Round 20: rows a document window mounts and unmounts are not new content (a record's change is seen by its
    // signature); and below 768px nothing is boosted, so a phone's wrapped column (the accounts' status) does not watch
    // the rows a bounded window mounts while it scrolls.
    const on = wanted && wideLayout() && !hooks.windowed()
    bodyObserver?.disconnect()
    bodyObserver = null
    const body = bodyRef.value
    if (!on || !body || typeof MutationObserver === 'undefined') return
    bodyObserver = new MutationObserver(onBodyMutations)
    bodyObserver.observe(body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] })
  }

  /**
   * The header's column cells, every row of a grouped header: a column that changes width without the table changing
   * size moves the frozen edges and changes the room left for the gaps. Their content boxes are observed, which the gaps
   * (padding) never change, so applying a gap reports nothing back. Cells no longer in the header are let go.
   */
  const observedHeads = new Set<Element>()
  const observeHeaderCells = () => {
    const observer = resizeObserver
    const head = wrapperRef.value?.querySelector(':scope > table > thead')
    if (!observer || !head) return
    for (const th of observedHeads) {
      if (th.isConnected && head.contains(th)) continue
      observer.unobserve(th)
      observedHeads.delete(th)
    }
    head.querySelectorAll(':scope > tr > th.dt-col, :scope > tr > th.dt-select').forEach((th) => {
      if (observedHeads.has(th)) return
      observedHeads.add(th)
      observer.observe(th)
    })
  }

  /**
   * Round 20 phase 2 (the flip rule): what the columns need now, without what the fit gives back once it runs — the
   * table less its blank (.dt-filler), the extra gaps (gapExtra on each of the dataGapCount gaps) and what the one-line
   * boosts add (only what each boosted column's content still takes beyond its cap). It is fitGaps's own `need`, read
   * at the time of asking: a wider value that lands in gaps fitted to the narrower one before it widens the table for a
   * moment (a frame, more while the browser is busy), and this reads the same before and after the fit catches up. Read
   * where layout is already clean (an animation frame after a ResizeObserver report): it reads two boxes and forces
   * nothing more (with a boost applied, a few more: boostAdds). Null with no table laid out.
   */
  const columnNeed = (): number | null => {
    const wrapper = wrapperRef.value
    const table = wrapper?.querySelector<HTMLElement>(':scope > table')
    const width = table?.getBoundingClientRect().width
    if (!wrapper || !width) return null
    const filler = wrapper.querySelector<HTMLElement>(':scope > table > thead > tr > th.dt-filler')
    return width - (filler?.getBoundingClientRect().width ?? 0) - dataGapCount.value * gapExtra - boostAdds(wrapper)
  }
  /** A header cell's least width (its one line, its padding, a width of its own), read from a copy in the probe. */
  const headMinWidth = (th: HTMLElement) => {
    const probe = probeRef.value
    if (!probe) return 0
    const table = document.createElement('table')
    const copy = th.cloneNode(true) as HTMLElement
    table.appendChild(document.createElement('thead')).appendChild(document.createElement('tr')).appendChild(copy)
    probe.appendChild(table)
    const width = copy.getBoundingClientRect().width
    probe.replaceChildren()
    return width
  }
  /**
   * Review 4 (#6): what the boosts add to the table's width now. A boosted column is only as much wider as its boost
   * takes it past the column's other widths: its header's own line (a header wider than the boosted content keeps the
   * column as wide without the boost), a width of its own. A boost that widens nothing is not taken back, so a real
   * overflow never reads as a fit.
   */
  const boostAdds = (wrapper: HTMLElement): number => {
    if (!boostApplied.some(Boolean)) return 0
    const needOf = new Map(wrapNeeds().map(({ col, need }) => [col, need]))
    const boxes = wrapBoxes.value
    let adds = 0
    boostApplied.forEach((value, col) => {
      const used = Math.min(value || 0, needOf.get(col) ?? 0)
      const box = boxes[col]
      if (!(used > 0) || !box) return
      const th = wrapper.querySelector<HTMLElement>(`:scope > table > thead > tr > th[data-col="${col}"]`)
      if (!th) return
      const style = getComputedStyle(th)
      const unboosted = Math.max(box.cap + (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0), headMinWidth(th))
      adds += Math.max(0, Math.min(used, th.getBoundingClientRect().width - unboosted))
    })
    return adds
  }
  let needBox: Element | null = null

  const detach = () => {
    if (needBox) needByBox.delete(needBox)
    needBox = null
    resizeObserver?.disconnect()
    resizeObserver = null
    bodyObserver?.disconnect()
    bodyObserver = null
    stopFontWatch?.()
    stopFontWatch = null
    cancelFit()
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler)
      resizeHandler = null
    }
  }

  const attach = () => {
    const wrapper = wrapperRef.value
    if (!wrapper) return
    // Round 20 phase 2: the flip rule asks for the column need by this box (columnNeedOf).
    needBox = wrapper
    needByBox.set(wrapper, columnNeed)
    watchBody(wrapBoxes.value.some(Boolean))
    // Web fonts arriving (or a font setting) change the text's widths: measure the wrapped content again.
    const fonts = typeof document === 'undefined' ? undefined : document.fonts
    if (fonts && typeof fonts.addEventListener === 'function') {
      const onFonts = () => {
        layoutChanged(true)
        scheduleFit()
      }
      fonts.addEventListener('loadingdone', onFonts)
      stopFontWatch = () => fonts.removeEventListener('loadingdone', onFonts)
    }
    if (typeof ResizeObserver !== 'undefined') {
      // The observer's first report (after the first layout, before the first paint) makes the first fit.
      const head = wrapper.querySelector(':scope > table > thead')
      resizeObserver = new ResizeObserver(onTableResize)
      resizeObserver.observe(wrapper)
      // The table too: a page may narrow its columns after the wrapper's resize (the accounts page recomputes its column
      // widths from the new width), and only the table's own size change tells that it no longer scrolls sideways.
      const table = wrapper.querySelector(':scope > table')
      if (table) resizeObserver.observe(table)
      if (head) resizeObserver.observe(head)
      observeHeaderCells()
    } else {
      // No ResizeObserver: the window's resize.
      runFit(wrapper)
      checkScrollable()
      measureHead()
      resizeHandler = () => {
        runFit(wrapper)
        checkScrollable()
        measureHead()
      }
      window.addEventListener('resize', resizeHandler)
    }
  }
  onUnmounted(detach)

  return {
    fitId,
    isScrollable,
    freezeInsets,
    checkScrollable,
    measureHead,
    scheduleFit,
    observeHeaderCells,
    watchBody,
    attach,
    /** The table's size tracking is attached (an observer, or the window's resize). */
    tracking: () => !!(resizeObserver || resizeHandler),
    /** Some column may wrap (its body is watched for new content). */
    hasWrapColumns: () => wrapBoxes.value.some(Boolean),
    hasObserver: () => !!resizeObserver,
    resetWidths,
    /** Every row's wrap widths are read again at the next fit (another set of columns, the full render back). */
    markAllRowsDirty() {
      allRowsDirty = true
    },
    /**
     * What the fit reads from the records' one-line widths: each wrapped column's need beyond its cap (a document window
     * compares it before and after measuring records again, and fits again only when it changed).
     */
    wrapNeedsKey: () => wrapNeeds().map(({ col, need }) => `${col}:${need}`).join(' '),
    /** A record's one-line widths, measured off screen (a document window). */
    setRecordWraps(key: string, widths: Map<string, number>) {
      rowWraps.set(key, new Map([...widths].map(([col, width]) => [col, { sig: '', width }])))
    },
    /** Rows that left the page take their one-line widths with them; it may have been a column's widest. */
    pruneRows(kept: Set<string>) {
      if (!rowWraps.size) return
      let dropped = false
      for (const id of rowWraps.keys()) {
        if (kept.has(id)) continue
        rowWraps.delete(id)
        dropped = true
      }
      if (dropped) scheduleFit()
    },
    /** The rows that arrive are a refresh of a settled page (not a first load or another page). */
    setRefresh(refresh: boolean) {
      fittingRefresh = refresh
    },
    /** The boosts now applied, per column (what a row's height depends on from 768px). */
    boosts: () => boostApplied,
    viewWidth: () => viewWidth,
    /** A phone's identity scrolls with the table (not frozen). */
    identityScrolls: () => identityScrolls,
    /**
     * Round 21: rows about to be shown hold a phone identity of more than two lines (the window's measures), so the
     * identity scrolls with the table whatever the layout says (measureIdentity): released in their frame's animation
     * callbacks, before its style and layout, so that frame lays the table out once. Released in the observer after
     * that layout, the write laid it out again in the same frame (5–6 ms of style and layout at 6x in the refresh that
     * brings such a record); written in the task that publishes the rows, a read later in that task laid out the old
     * rows once more. Only ever releases; the observer's check still decides the rest, as before.
     */
    releaseTallIdentity() {
      const tall = () => !identityScrolls && !wideLayout() && options.stickyFirstColumn() && hooks.windowed() && hooks.identityTall()
      if (releaseFrame || !tall() || typeof requestAnimationFrame === 'undefined') return
      releaseFrame = requestAnimationFrame(() => {
        releaseFrame = 0
        if (!tall()) return
        setIdentityScrolls(true)
        // Review RB #4: the frozen insets (the box's scroll padding, the focus reveal) follow the release after this
        // frame's layout, read by the observer's check; nothing else may resize to report it.
        scheduleFit()
      })
    },
    /** Round 20 phase 2: what the columns need now, without the fit's extra (the flip rule's input; columnNeedOf). */
    columnNeed
  }
}

export type ColumnFit = ReturnType<typeof useColumnFit>
