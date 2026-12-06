import { nextTick, onMounted, onUnmounted, ref, shallowRef, toRaw, triggerRef, watch, type ComputedRef, type Ref } from 'vue'
import type { Virtualizer } from '@tanstack/vue-virtual'
import type { Column } from '../types'
import { isNewResult } from '@/utils/resultSwap'
import { measureLog, stageNote, switchNote, switchWatch, trace } from './probes'
import { createRecordSig, medianHeight, pickSizer, sameSizer, type RecordMeasure } from './recordMeasure'
import { captureRowFocus, focusWasDropped, moveFocusToLast } from './rowFocus'
import { scrollIdle, scrollPageBy, scrollPageTo, userScrolling } from './scrollIdle'
import { wideLayout, type ColumnFit } from './useColumnFit'
import { listEnd, offsetOfKey, shrinkStep } from './windowRows'

/* ==========================================================================================================
 * Round 20: a page table windowed against the document (DataTable's windowScroll: the two usage tables).
 *
 * The window mounts the rows near the viewport; three things keep it the fully rendered page:
 * - widths: every record is drawn once off screen (the sandbox, or copies of its rendered row) and each cell's min- and
 *   max-content width read; per column the widest record's cell, by each, is drawn in the two collapsed sizing rows
 *   (DataTableSizerRow), so the browser's auto layout sizes the columns from the whole page. The fit's one-line room
 *   reads the records' one-line widths.
 * - heights: each record's row height at the live column widths; the window's size for a record not mounted, kept by
 *   record through a refresh.
 * - the reading place: a refresh's records are shown once measured, and the row the reader is looking at keeps its
 *   pixel (its new offset worked out from the sizes before the patch, the page scrolled by it after, and any residual
 *   corrected after layout, before paint).
 *
 * A new result set (the first rows, another page, filter or order) is shown at once, rendered in full as the full table
 * renders it, and switched to the window once every record is measured (runFull): the first rows paint when the full
 * table's would.
 * ========================================================================================================== */

/** Records drawn per sandbox batch at most (nothing on screen yet). */
const SANDBOX_SLICE = 25
/**
 * With rows on screen a batch holds as many records as one pass measures in this long (each pass a task of its own: see
 * runMeasure); the first batch, before any pass has been timed, SANDBOX_FIRST.
 */
const SANDBOX_BUDGET_MS = 20
const SANDBOX_FIRST = 4
/**
 * A full-render measuring task's budget, and the first batch's size (no cost timed yet). One record: a first batch of
 * four took 26–43 ms, and 54–59 ms at 6x with 500 rows rendered (each batch pays a style pass over the document).
 */
const FULL_BUDGET_MS = 20
const FULL_FIRST = 1
/** A switch chunk's budget, and the first chunk's size (hidden rows: no layout or paint, the unmount's script only). */
const SWITCH_BUDGET_MS = 20
const SWITCH_FIRST = 16
/**
 * Work the page queued since the last frame (a late font, a poll's patch) is paid by the first forced read after it. A
 * switch task reads layout first and, when that paid more than PENDING_MS, ends there: its own step waits for the next
 * frame, so it never adds to the page's work in one task.
 */
const PENDING_MS = 8

/** A task of its own, right after the next frame's rendering (the frame is never kept waiting by a pass). */
export const afterFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))

export function createWindowState(data: readonly any[], threshold: number) {
  return {
    /** The rows the table shows (a refresh's records join once measured). */
    published: shallowRef<any[]>([...data]),
    /** The rows may be windowed (false while a new result set is rendered in full and measured). */
    windowReady: ref(!(data.length > threshold)),
    measures: new Map<string, RecordMeasure>(),
    /** The rows the switch still keeps mounted outside the window (indexes, both ends included), or null. */
    keepRange: shallowRef<{ lo: number; hi: number } | null>(null),
    /** A measured height changed (the window's estimateSize reads the measures). */
    heightsVersion: ref(0),
    /** The body's top in document coordinates: the window virtualizer's scrollMargin. */
    bodyOrigin: ref(0),
    /** The record whose row has keyboard focus: kept mounted wherever the window is (rangeExtractor). */
    pinnedKey: ref<string | null>(null),
    /** The two sizing rows: per column the record widest by min-content, then by max-content (null: none measured). */
    sizerRows: shallowRef<any[][]>([]),
    /** The records the sandbox draws in this batch. */
    sandboxBatch: shallowRef<Array<{ key: string; row: any }>>([]),
    /** The sandbox's column widths (the live table's, as last read): a new batch's columns start from them. */
    sandboxWidths: [] as number[],
    /** A print is being laid out: every row is drawn, in order, once. */
    printing: ref(false),
    /** The median measured height (a never-measured record's estimate). */
    typicalHeight: 0,
    /** What a row loses with no row below it (its part of the collapsed row line), measured. */
    rowTrim: 0,
    /** The window's own range (first and last index, overscan included) as last extracted. */
    windowSpan: null as [number, number] | null,
    /**
     * The rows last published are a new result set (another query, or no query and little in common), not a refresh of
     * the rows before them: DataTable starts them from the top and holds no reading place through them.
     */
    shownFresh: false
  }
}
export type WindowState = ReturnType<typeof createWindowState>

export type DocumentWindowOptions = {
  state: WindowState
  data: () => any[] | undefined
  columns: () => Column[]
  stickyFirstColumn: () => boolean
  threshold: () => number
  estimateRowHeight: () => number
  measureSig: () => ((row: any) => string) | undefined
  /** The page's query (filters, page, order): a refresh keeps it, a new result set changes it (undefined: unknown). */
  resultKey: () => unknown
  /**
   * The page hides the table (another tab, v-show): nothing of it is laid out, so nothing is measured or switched until it
   * shows again (review 3, #2).
   */
  inactive: () => boolean
  wrapper: Ref<HTMLElement | null>
  body: Ref<HTMLElement | null>
  sandbox: Ref<HTMLElement | null>
  cloneBox: Ref<HTMLElement | null>
  sortedData: ComputedRef<any[]>
  shouldVirtualize: ComputedRef<boolean>
  hasRows: ComputedRef<boolean>
  virtualizer: Ref<Virtualizer<Window, Element>>
  keyText: (row: any, index: number) => string
  resolveRowKey: (row: any, index: number) => string | number
  keysOf: (rows: readonly any[] | null | undefined) => string[]
  fillerAt: ComputedRef<number>
  tableColumnCount: ComputedRef<number>
  /** The first visible line of the list (under the page's sticky header). */
  viewTop: (wrapper: HTMLElement) => number
  fit: ColumnFit
}

type SandboxRead = { keys: string[]; rows: any[]; sigs: string[]; gen: number; hsig: string; heights: number[]; tall: boolean[]; mins: number[][]; maxs: number[][]; wraps: Array<Map<string, number>> }
type MeasureRequest = { keys: Set<string>; asked: Set<string>; after: number; changed: string[]; resolve: (changed: string[] | null) => void }
/**
 * The reader's place (round 19's rule by record, decision 2): the rows in view, the round-19 row first (the first whose
 * top is in view, or the one across that line) and the rest by their distance from it; and the body's bottom edge, for
 * when every one of those rows has left the page (see listEnd).
 */
type Hold = { rows: Array<{ key: string; top: number; before: number }>; bottom: number; height: number; y: number }
type Held = { key: string | null; top: number }
/** The page's scroll and the body's not yet shown move when a refresh's rows arrived (see unseenMove). */
type ArrivalView = { y: number; move: number }

export function useDocumentWindow(o: DocumentWindowOptions) {
  const { state, wrapper: wrapperRef, body: bodyRef, sandbox: sandboxRef, cloneBox: cloneBoxRef, sortedData, shouldVirtualize, hasRows, keyText, fit } = o
  const { measures } = state
  const windowed = () => shouldVirtualize.value
  const threshold = () => o.threshold()
  let widthGen = 0
  let idTallAny = false
  /** What a row's height depends on besides its record, as last seen after a fit (afterCheck). */
  let liveHeightSig = ''
  /** The height signature the last row trim was measured at (it is measured again only when that changes). */
  let trimSig = ''

  const recordSig = createRecordSig(o.measureSig)
  const isCurrent = (row: any, m: RecordMeasure | undefined) => !!m && m.gen === widthGen && m.sig === recordSig(row)

  /*
   * Round 20 (review 3, #2): the usage pages hide the table with v-show on their other tabs. Its nodes stay in the
   * document with no layout: a cell reads 0 wide and a row 0 tall. So while it is hidden nothing is measured, switched or
   * read for the reader's place; the work goes on from the next frame once it shows (whenActive), and a sandbox batch
   * the table was hidden under between two passes is measured again (layoutEpoch).
   */
  let layoutEpoch = 0
  let activeWaiters: Array<() => void> = []
  const whenActive = () =>
    new Promise<void>((resolve) => {
      if (!o.inactive()) resolve()
      else activeWaiters.push(resolve)
    })
  const wakeActive = () => {
    const run = activeWaiters
    activeWaiters = []
    run.forEach((fn) => fn())
  }
  watch(o.inactive, (hidden) => {
    if (hidden) layoutEpoch++
    else wakeActive()
  })

  /** Each column's cell of a row, by column index (the check box cell and the blank skipped). */
  const columnCells = (tr: Element): Array<HTMLElement | null> => {
    const cells = tr.children
    let at = tr.firstElementChild?.classList.contains('dt-select') ? 1 : 0
    return o.columns().map((_, col) => {
      if (col === o.fillerAt.value) at++
      return (cells[at++] as HTMLElement | undefined) ?? null
    })
  }
  const cellWidths = (rows: HTMLElement[]) => rows.map((tr) => columnCells(tr).map((td) => (td ? td.getBoundingClientRect().width : 0)))
  const wrapWidths = (tr: HTMLElement) => {
    const found = new Map<string, number>()
    const columns = o.columns()
    tr.querySelectorAll<HTMLElement>(':scope > td > .dt-wrap[data-wcol]').forEach((wrap) => {
      const key = columns[Number(wrap.dataset.wcol)]?.key
      if (key !== undefined) found.set(key, wrap.getBoundingClientRect().width)
    })
    return found
  }

  /** A phone's frozen identity in this row takes more than two lines (the fit's own reading). */
  const identityTall = (tr: Element) => {
    const box = tr.querySelector<HTMLElement>(':scope > :is(td.sticky-col-left, td.sticky-col-left-second) > .dt-wrap')
    if (!box) return false
    const texts = box.querySelectorAll<HTMLElement>('.bt')
    let line = 0
    for (const el of texts.length ? Array.from(texts) : [box]) {
      if (!line) {
        const style = getComputedStyle(el)
        line = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 14) * 1.4
      }
      if (el.getBoundingClientRect().height > 2 * line + 2) return true
    }
    return false
  }

  /** The live columns' widths, in cell order: a mounted record's cells, else the header's first row. */
  const liveColumnWidths = (): number[] => {
    const wrapper = wrapperRef.value
    if (!wrapper) return []
    const row = wrapper.querySelector(':scope > table > tbody.table-body > tr[data-row-id]')
    const cells = row ? Array.from(row.children) : Array.from(wrapper.querySelectorAll(':scope > table > thead > tr:first-child > th'))
    return cells.map((cell) => cell.getBoundingClientRect().width)
  }
  /**
   * What a row's height depends on besides its record. From 768px every capped block sizes itself (its cap and boost, the
   * frozen identity's share of the visible width), so the boosts and the view width; on a phone the frozen identity wraps
   * in its column, so the column widths.
   */
  const heightSignature = (widths?: number[]) =>
    wideLayout() ? `b:${fit.boosts().join(',')}|v:${fit.viewWidth()}` : `w:${(widths ?? liveColumnWidths()).map((w) => w.toFixed(2)).join(',')}`

  /* ---- The sandbox: a refresh's records measured off screen ---- */

  /*
   * Its three passes each run in a task of their own, right after a frame (afterFrame):
   * - heightPass: the batch drawn, and each record's height read at the live column widths;
   * - minPass: every cell at min-content;
   * - maxPass: every cell at max-content, and each wrap box's one-line width.
   * Each pass restyles and lays out the whole batch (a cell's display changes), so no two passes, and no pass and the
   * answer that brought the records, share a task. With rows on screen a batch holds what one pass measures in
   * SANDBOX_BUDGET_MS (the last batch's slowest pass, per record), so every task stays short on a slow device too.
   */
  const sandboxRows = (keys?: string[]): HTMLTableRowElement[] | null => {
    const table = sandboxRef.value?.querySelector<HTMLTableElement>(':scope > table')
    if (!table) return null
    const rows = Array.from(table.tBodies[0].rows).filter((tr) => tr.dataset.sbKey !== undefined)
    if (keys && (rows.length !== keys.length || rows.some((tr, i) => tr.dataset.sbKey !== keys[i]))) return null
    return rows.length ? rows : null
  }
  function heightPass(batch: Array<[string, any]>): SandboxRead | null {
    const box = sandboxRef.value
    const rows = sandboxRows(batch.map(([key]) => key))
    if (!box || !rows) return null
    trace('sandboxReads')
    const widths = liveColumnWidths()
    // Round 20 (Dec 5): written on the sandbox's own columns. As custom properties on the box (--sbw-<i>, which each
    // <col> read), every element of the batch inherited them and each write restyled the whole batch (541 elements,
    // 19 ms at 6x CPU in the 412 px refresh that widens a column).
    state.sandboxWidths = widths
    box.querySelectorAll<HTMLElement>(':scope > table > colgroup > col').forEach((col, i) => {
      col.style.width = widths[i] === undefined ? '' : `${widths[i]}px`
    })
    const phoneIdentity = !wideLayout() && o.stickyFirstColumn()
    const heights = rows.map((tr) => tr.getBoundingClientRect().height)
    const hsig = heightSignature(widths)
    // What a row loses with no row below it, measured (the last record without the trailing pad), not taken as the pad's
    // height: Blink and Gecko split the 1px line in halves; WebKit gives the lower row all of it at 1x. It depends on
    // the layout only, so it is read again only when that changes (a forced layout of the batch less per batch).
    const pad = rows[0].parentElement?.lastElementChild as HTMLElement | null
    const lastRow = rows[rows.length - 1]
    if (hsig !== trimSig && pad && lastRow && pad !== lastRow) {
      pad.style.display = 'none'
      state.rowTrim = Math.max(0, heights[heights.length - 1] - lastRow.getBoundingClientRect().height)
      pad.style.display = ''
      trimSig = hsig
    }
    return {
      keys: batch.map(([key]) => key),
      rows: batch.map(([, row]) => row),
      sigs: batch.map(([, row]) => recordSig(row)),
      gen: widthGen,
      hsig,
      heights,
      tall: rows.map((tr) => phoneIdentity && identityTall(tr)),
      mins: [],
      maxs: [],
      wraps: []
    }
  }
  function minPass(read: SandboxRead): boolean {
    const box = sandboxRef.value
    const rows = sandboxRows(read.keys)
    if (!box || !rows) return false
    box.classList.add('is-min')
    read.mins = cellWidths(rows)
    return true
  }
  function maxPass(read: SandboxRead): boolean {
    const box = sandboxRef.value
    const rows = sandboxRows(read.keys)
    if (!box || !rows) return false
    box.classList.replace('is-min', 'is-max')
    read.maxs = cellWidths(rows)
    read.wraps = rows.map(wrapWidths)
    return true
  }
  /**
   * Round 21 (review RB #2): the records a refresh waiting to be shown brings (by key), measured ahead of it: until it is
   * shown, these, not the page's, are what a measure under their keys must describe.
   */
  let staged: Map<string, any> | null = null
  /** Each key's place on the page shown, by the page's array (checked on use: an array changed in place is indexed again). */
  const pagePlaces = new WeakMap<readonly any[], Map<string, number>>()
  /**
   * Keeps a batch's reads; returns the keys whose height changed, and the keys whose read was not kept, each with the
   * record a measure under it must describe (that record is not measured yet: its key is still to be answered).
   */
  function storeRead(read: SandboxRead): { changed: string[]; unanswered: Map<string, any> } {
    const changed: string[] = []
    const unanswered = new Map<string, any>()
    const data = sortedData.value ?? []
    let places = pagePlaces.get(data)
    let indexed = false
    const index = () => {
      places = new Map(data.map((row, i) => [keyText(row, i), i]))
      pagePlaces.set(data, places)
      indexed = true
    }
    const pageRow = (key: string) => {
      for (;;) {
        const at = places?.get(key)
        const row = at === undefined ? undefined : data[at]
        if (row !== undefined && keyText(row, at!) === key) return row
        if (indexed) return undefined
        index()
      }
    }
    read.keys.forEach((key, i) => {
      // Round 21 (review RB #2): a read of a record the page no longer shows, nor a waiting refresh will (the old record
      // under a key a refresh brings anew, queued by a check of the old page), is not kept: it overwrote the refresh's
      // own measure after it was shown, and nothing measured that record again.
      const owner = staged?.get(key) ?? pageRow(key)
      if (owner !== undefined && toRaw(owner) !== toRaw(read.rows[i]) && recordSig(owner) !== read.sigs[i]) {
        // Review RF #2: nor does it answer that key; its record is measured (unless it already is).
        if (!isCurrent(owner, measures.get(key))) unanswered.set(key, owner)
        return
      }
      const before = measures.get(key)
      if (before && Math.abs(before.h - read.heights[i]) > 0.01) changed.push(key)
      measures.set(key, { sig: read.sigs[i], gen: read.gen, hsig: read.hsig, h: read.heights[i], min: read.mins[i], max: read.maxs[i], wraps: read.wraps[i], idTall: read.tall[i] })
      fit.setRecordWraps(key, read.wraps[i])
    })
    return { changed, unanswered }
  }

  const measureQueue = new Map<string, any>()
  const measureRequests = new Set<MeasureRequest>()
  let measuring = false
  /**
   * Round 20 (review 3, #1): the sandbox worker's lifetime. A table that goes, or a result set that another replaces,
   * retires it (retireMeasure): a run still on its way stops at its next step, stores nothing and queues nothing again,
   * and whoever waits for its measures is told they will not come (null).
   */
  let measureLife = 0
  /** Batches started so far: a request is answered by the batches that start after it. */
  let batchSeq = 0
  /** The last batch's slowest pass, per record (ms). */
  let passCost = 0
  /**
   * Draws the records in the sandbox and measures them, a batch at a time, each pass in a task of its own. `first`:
   * records waiting to be shown go ahead of a background re-measure. Resolves with the keys whose height changed.
   */
  function requestMeasure(items: Array<{ key: string; row: any }>, first: boolean): Promise<string[] | null> {
    // Round 21 (review RF #2): a key a waiting refresh brings is measured for the refresh's record. A check of the
    // page's own record under that key (an edit of the row still shown) took its place in the queue; that read was not
    // kept, and the refresh was shown as measured, with the sizing rows of the previous widest record.
    const queue = (key: string, row: any) => measureQueue.set(key, staged?.has(key) ? staged.get(key) : row)
    if (first && measureQueue.size) {
      const rest = [...measureQueue]
      measureQueue.clear()
      for (const { key, row } of items) queue(key, row)
      for (const [key, row] of rest) if (!measureQueue.has(key)) measureQueue.set(key, row)
    } else for (const { key, row } of items) queue(key, row)
    return new Promise((resolve) => {
      const keys = new Set(items.map((item) => item.key))
      measureRequests.add({ keys, asked: new Set(keys), after: batchSeq, changed: [], resolve })
      if (!measuring) void runMeasure()
    })
  }
  async function measureBatch(batch: Array<[string, any]>, life: number): Promise<SandboxRead | null> {
    // The batch is read in three tasks: it is measured again when the table was hidden at, or in between, any of them.
    const epoch = layoutEpoch
    const lost = () => life !== measureLife || o.inactive() || epoch !== layoutEpoch
    let start = performance.now()
    state.sandboxBatch.value = batch.map(([key, row]) => ({ key, row }))
    await nextTick()
    if (lost()) return null
    const read = heightPass(batch)
    let slowest = performance.now() - start
    if (!read) return null
    await afterFrame()
    if (lost()) return null
    start = performance.now()
    if (!minPass(read)) return null
    slowest = Math.max(slowest, performance.now() - start)
    await afterFrame()
    if (lost()) return null
    start = performance.now()
    if (!maxPass(read)) return null
    slowest = Math.max(slowest, performance.now() - start)
    passCost = slowest / batch.length
    measureLog({ n: batch.length, slowest: Math.round(slowest * 10) / 10, shown: hasRows.value })
    return read
  }
  async function runMeasure() {
    const life = measureLife
    const current = () => life === measureLife
    measuring = true
    // A run's first batch with rows on screen takes at most SANDBOX_FIRST: the cost known may be another moment's.
    let timed = false
    /** Batches in a row that came back unread with the table shown (a sandbox that never draws them): dropped after 3. */
    let misses = 0
    try {
      while (measureQueue.size) {
        await afterFrame()
        if (!current()) return
        if (o.inactive()) {
          await whenActive()
          continue
        }
        if (!measureQueue.size) break
        const budgeted = hasRows.value
        const fits = passCost > 0 ? Math.max(1, Math.min(SANDBOX_SLICE, Math.floor(SANDBOX_BUDGET_MS / passCost))) : SANDBOX_FIRST
        const size = !budgeted ? SANDBOX_SLICE : timed ? fits : Math.min(SANDBOX_FIRST, fits)
        if (budgeted) timed = true
        const batch = [...measureQueue].slice(0, size)
        for (const [key] of batch) measureQueue.delete(key)
        const seq = ++batchSeq
        const read = await measureBatch(batch, life)
        // Retired meanwhile (the table went, or another result set came): nothing is stored or queued again.
        if (!current()) return
        // The batch's rows go at once (no restyle of them in the next frame); the next batch draws its own.
        sandboxRef.value?.classList.remove('is-min', 'is-max')
        state.sandboxBatch.value = []
        if (!read) {
          // The table was hidden between two passes, or the batch's rows were not drawn: it goes again (each record's
          // newest row), unless already queued again; a batch that keeps failing with the table shown is dropped.
          const shown = !o.inactive()
          misses = shown ? misses + 1 : 0
          if (!shown || misses <= 3) for (const [key, row] of batch) if (!measureQueue.has(key)) measureQueue.set(key, row)
          continue
        }
        misses = 0
        const { changed, unanswered } = storeRead(read)
        // Review RF #2: a key is answered by a read that was kept; one that was not is measured again, for its record.
        for (const [key, owner] of unanswered) measureQueue.set(key, owner)
        state.typicalHeight = medianHeight([...measures.values()].map((m) => m.h))
        for (const request of measureRequests) {
          if (seq <= request.after) continue
          for (const [key] of batch) if (!unanswered.has(key)) request.keys.delete(key)
          for (const key of changed) if (request.asked.has(key)) request.changed.push(key)
          if (!request.keys.size) {
            measureRequests.delete(request)
            request.resolve(request.changed)
          }
        }
      }
    } finally {
      // A retired run leaves the worker to the next one (retireMeasure has settled its requests).
      if (current()) {
        state.sandboxBatch.value = []
        measuring = false
        // Nothing left to measure: whatever is still asked was measured by a batch that started before it was asked.
        for (const request of [...measureRequests]) {
          measureRequests.delete(request)
          request.resolve(request.changed)
        }
      }
    }
  }
  /** Retires the sandbox worker (the table goes, or another result set replaces the rows it measures). */
  function retireMeasure() {
    measureLife++
    staged = null
    measuring = false
    measureQueue.clear()
    if (state.sandboxBatch.value.length) state.sandboxBatch.value = []
    sandboxRef.value?.classList.remove('is-min', 'is-max')
    for (const request of [...measureRequests]) {
      measureRequests.delete(request)
      request.resolve(null)
    }
  }

  /* ---- The sizing rows ---- */

  /** The page rendered in full is measured and its sizing rows are drawn (a task before the switch). */
  let fullSized = false
  /** Per column the widest record by min-content and by max-content on the page: the sizing rows' cells. */
  function updateSizer() {
    // Also once a page rendered in full is measured (fullSized): its rows hold the widest cells already, so the sizing
    // rows change no width there. Round 21: nor are they displayed there (DataTable: their row group shows with the
    // window), so they ask for no fit until the rows are windowed. The switch asks for none either: its sizing rows
    // hold cells the rendered rows have (a width they changed after all would reach the fit through the header cells'
    // observer). The fit the sizing step asked for read every row's frozen identity in its frame at 412 px (500 rows).
    const data = windowed() || fullSized ? sortedData.value ?? [] : []
    const tallBefore = idTallAny
    if (!data.length) {
      idTallAny = false
      if (state.sizerRows.value.length) state.sizerRows.value = []
      return
    }
    const { minRow, maxRow, idTall } = pickSizer(data, (row, index) => measures.get(keyText(row, index)), o.columns().length)
    idTallAny = idTall
    // Round 21 (review RB #4): the fit's identity check reads this for the records not mounted; when it changes (the
    // last tall record left, or one came by a live edit), the check runs again after the next layout, so the identity
    // freezes again, and the frozen insets (scroll padding, focus) follow either way.
    if (idTall !== tallBefore && windowed()) fit.scheduleFit()
    if (sameSizer(state.sizerRows.value, minRow, maxRow)) return
    trace('sizerWrites')
    state.sizerRows.value = [minRow, maxRow]
    if (windowed()) fit.scheduleFit()
  }

  /* ---- The reader's place ---- */

  /** A record's offset in the window's layout: the sizes before it (the virtualizer's cache, else measured, else typical). */
  const windowOffset = (data: readonly any[], key: string) => {
    const cache = o.virtualizer.value.itemSizeCache
    return offsetOfKey(data, key, o.resolveRowKey, (raw) => cache.get(raw) ?? (measures.get(String(raw))?.h || state.typicalHeight || o.estimateRowHeight()))
  }

  /**
   * How far the body has moved since the page was last laid out and shown (bodyOrigin, kept by the origin observer while
   * windowed), with the page's scroll. The page above the table can react to an answer before the table hears of it:
   * the admin page hides its row count when the new total is not exact, and at 412px its filter line then fits one row,
   * so the table moved up 40px under the top bar in the task that brought the rows, before any frame showed it.
   */
  const unseenMove = (): ArrivalView => ({ y: window.scrollY, move: bodyRef.value ? bodyRef.value.getBoundingClientRect().top + window.scrollY - state.bodyOrigin.value : 0 })

  /** `arrival`: the page as the rows' arrival found it (unseenMove), for a decision taken later (a refresh measured first). */
  function readHold(arrival?: ArrivalView): Hold | null {
    const body = bodyRef.value
    const wrapper = wrapperRef.value
    const data = sortedData.value ?? []
    if (!body || !wrapper || !data.length || window.scrollY < 1) return null
    const clipTop = Math.max(0, o.viewTop(wrapper))
    // Decision 3 is the reader's: the top of the list as they last saw it, so a move of the body no frame has shown
    // (unseenMove) is taken back out, unless the page has scrolled since.
    const unseen = arrival && Math.abs(window.scrollY - arrival.y) < 1 ? arrival.move : 0
    const firstKey = keyText(data[0], 0)
    const bodyRect = body.getBoundingClientRect()
    const seen: Array<{ key: string; top: number; before: number }> = []
    let held = -1
    for (const tr of Array.from(body.children) as HTMLElement[]) {
      const key = tr.dataset.rowId
      if (key === undefined || tr.hasAttribute('data-dt-hidden')) continue
      const rect = tr.getBoundingClientRect()
      // The top of the list in view (decision 3, round 19's rule): new records show there.
      if (key === firstKey && rect.bottom - unseen > clipTop) return null
      if (rect.top >= window.innerHeight) break
      if (rect.bottom <= clipTop) continue
      if (held < 0 && rect.top >= clipTop) held = seen.length
      seen.push({ key, top: rect.top, before: rect.top - bodyRect.top })
    }
    if (!seen.length) return null
    // The round-19 row first: the first whose top is in view, else the one across the line.
    const first = held < 0 ? 0 : held
    const rows = seen.map((row, i) => ({ row, d: Math.abs(i - first) + (i < first ? 0.5 : 0) })).sort((a, b) => a.d - b.d).map(({ row }) => row)
    return { rows, bottom: bodyRect.bottom, height: bodyRect.height, y: window.scrollY }
  }

  let residualObserver: ResizeObserver | null = null
  let windowHeld: Held | null = null
  /**
   * Keeps the reader's row at its pixel through a change of the rows or their sizes: the window's own offset moves by
   * the record's new offset first (so this render mounts the range the reader will see), the page after the patch, and
   * the residual (a size the estimate missed) after layout, before paint. When every row in view has left the page, the
   * reader stays at the list's end (decision 2, listEnd).
   */
  function applyHold(hold: Hold | null) {
    if (!hold || !windowed()) return
    const data = sortedData.value ?? []
    let held: Held | null = null
    let delta = 0
    for (const row of hold.rows) {
      const after = windowOffset(data, row.key)
      if (after === null) continue
      held = { key: row.key, top: row.top }
      delta = after - row.before
      break
    }
    if (!held) {
      trace('holdsAtBottom')
      const edge = listEnd(hold.bottom, window.innerHeight)
      held = { key: null, top: edge }
      // The body's top moves by the scroll; its bottom is that top plus the new total, wanted at `edge`.
      delta = o.virtualizer.value.getTotalSize() - hold.height + (hold.bottom - edge)
    }
    const target = Math.max(0, hold.y + delta)
    const virtualizer = o.virtualizer.value
    if (delta !== 0) {
      trace('windowHolds')
      virtualizer.scrollOffset = target
      triggerRef(o.virtualizer)
    }
    windowHeld = held
    void nextTick(() => {
      scrollPageTo(target)
      residualObserver ??= new ResizeObserver(holdResidual)
      residualObserver.disconnect()
      if (bodyRef.value) residualObserver.observe(bodyRef.value)
    })
  }
  function holdResidual() {
    const held = windowHeld
    windowHeld = null
    residualObserver?.disconnect()
    const body = bodyRef.value
    if (!held || !body) return
    const el = held.key === null ? null : body.querySelector<HTMLElement>(`:scope > tr[data-row-id="${CSS.escape(held.key)}"]`)
    if (held.key !== null && !el) return
    const now = el ? el.getBoundingClientRect().top : body.getBoundingClientRect().bottom
    const shift = now - held.top
    if (Math.abs(shift) < 0.5) return
    trace('windowResiduals')
    scrollPageBy(shift)
    const virtualizer = o.virtualizer.value
    if (virtualizer.scrollOffset !== null) virtualizer.scrollOffset += shift
  }
  onUnmounted(() => {
    residualObserver?.disconnect()
    residualObserver = null
  })

  /** The row holding focus left with this refresh: the same control on the last row, else the table (decision 2). */
  async function keepFocus(focus: ReturnType<typeof captureRowFocus>) {
    if (!focus) return
    const data = sortedData.value ?? []
    if (data.some((row, index) => keyText(row, index) === focus.key)) return
    if (!focusWasDropped() && document.activeElement !== null && bodyRef.value?.contains(document.activeElement)) return
    const last = data.length ? keyText(data[data.length - 1], data.length - 1) : null
    if (last !== null && windowed()) {
      state.pinnedKey.value = last
      await nextTick()
    }
    if (!focusWasDropped()) return
    const row = last === null ? null : bodyRef.value?.querySelector<HTMLElement>(`:scope > tr[data-row-id="${CSS.escape(last)}"]`) ?? null
    const table = wrapperRef.value?.querySelector<HTMLElement>(':scope > table') ?? null
    if (moveFocusToLast(row, table, focus) !== 'row' && state.pinnedKey.value === last) state.pinnedKey.value = null
  }

  /** Shows the records (all measured) and keeps the reader's row where it is; `fresh`: they are a new result set. */
  function publish(next: any[], arrival?: ArrivalView, fresh = false) {
    // Held whenever the new rows are windowed, also when the rows on screen are not yet (38 -> 44 records).
    const hold = next.length > threshold() && hasRows.value && !fresh ? readHold(arrival) : null
    const focus = captureRowFocus(bodyRef.value)
    staged = null
    state.shownFresh = fresh
    state.published.value = next
    updateSizer()
    fit.releaseTallIdentity()
    applyHold(hold)
    void nextTick(() => {
      stageNote('shown', { rows: next.length })
      void keepFocus(focus)
    })
  }

  /** Measured heights changed (a boost, a phone's column, a live edit): unmounted rows take them, the reader stays. */
  function applyHeights(changed: string[]) {
    if (!changed.length || !windowed()) return
    const hold = readHold()
    const cache = o.virtualizer.value.itemSizeCache
    const mounted = new Set(Array.from(bodyRef.value?.children ?? []).map((tr) => (tr as HTMLElement).dataset.rowId))
    const data = sortedData.value ?? []
    const wanted = new Set(changed)
    data.forEach((row, index) => {
      const key = keyText(row, index)
      if (wanted.has(key) && !mounted.has(key)) cache.delete(o.resolveRowKey(row, index))
    })
    state.heightsVersion.value++
    applyHold(hold)
  }

  /** Measures what the page shows but has not measured for its current layout, then applies it once no scroll is on. */
  function remeasure(all: boolean) {
    if (!windowed()) return
    trace('remeasures')
    const data = sortedData.value ?? []
    const items = data.flatMap((row, index) => {
      const key = keyText(row, index)
      const m = measures.get(key)
      return all || !isCurrent(row, m) || m?.hsig !== liveHeightSig ? [{ key, row }] : []
    })
    if (!items.length) return
    const life = measureLife
    const needs = fit.wrapNeedsKey()
    void requestMeasure(items, false).then(async (changed) => {
      if (changed === null) return
      // A hold writes the page's scroll: never while the reader scrolls (on iOS it would stop the momentum).
      if (userScrolling()) await scrollIdle()
      if (life !== measureLife) return
      updateSizer()
      applyHeights(changed)
      // The one-line widths may have changed with the same widest records (fonts, zoom): fit again, but only then.
      // Round 20 (parity, user 1920 S2): records measured again for their heights alone (the boosts changed) asked for a
      // fit the full render never runs; it found the fit's own half-pixel rounding and moved every gap by half a pixel,
      // where the full render (and round 19's) keeps the gap of the refresh's one fit. The sizing rows refit by
      // themselves when their records change (updateSizer), and a width the rows change in layout reaches the fit's
      // observer.
      if (fit.wrapNeedsKey() !== needs) fit.scheduleFit()
    })
  }

  /* ---- New rows ---- */

  let stageToken = 0
  /**
   * The rows last given are a new result set. Round 20 (review 3, #3): a page that says which query its rows answer
   * (resultKey) decides it: another query is a new result set (a page size of 500 after 100 keeps the first 100 records
   * and is still one), the same query a refresh. Without a key, rows with little in common are one (isNewResult).
   */
  let lastResultKey = o.resultKey()
  const newResult = (next: any[]) => {
    const key = o.resultKey()
    const before = lastResultKey
    lastResultKey = key
    if (key !== undefined) return key !== before
    return isNewResult(o.keysOf(state.published.value), o.keysOf(next))
  }
  /*
   * The key goes with the answer that brings it. An answer for another query with the very same records leaves the rows
   * as they are (no data change reaches stageData): its key is taken once the task that brought it is over, so the next
   * answer for that query is its refresh. The rows of an answer arrive in the same task as its key.
   */
  let keyTimer: ReturnType<typeof setTimeout> | undefined
  watch(o.resultKey, () => {
    if (keyTimer !== undefined) clearTimeout(keyTimer)
    keyTimer = setTimeout(() => {
      keyTimer = undefined
      lastResultKey = o.resultKey()
    }, 0)
  })

  /**
   * New rows: shown at once, as the full table shows them, when they are a small page, a new result set (rendered in
   * full, then windowed: runFull), or a refresh that arrives before that page is windowed (the full render takes it in).
   * A refresh's records joining a windowed list are measured first, then shown: in budgeted batches, after the switch,
   * and once a scroll under way has ended (decision 6).
   */
  function stageData(next: any[]) {
    const token = ++stageToken
    staged = null
    if (keyTimer !== undefined) clearTimeout(keyTimer)
    keyTimer = undefined
    stageNote('data', { rows: next.length })
    takeData(next, newResult(next), token)
  }
  function takeData(next: any[], fresh: boolean, token: number) {
    // Round 20 (review 3, #8, decision 6): records for the query on screen that every row shows at once (a short page,
    // a page still rendered in full) wait for a scroll under way, momentum included, to end; only the latest answer
    // goes. A new query is shown at once. (Windowed, they are measured now and shown when the scroll ends, below.)
    const refresh = !fresh && hasRows.value
    if (refresh && userScrolling() && (next.length <= threshold() || !state.windowReady.value)) {
      stageNote('held')
      void scrollIdle().then(() => {
        if (token === stageToken) takeData(next, false, token)
      })
      return
    }
    if (next.length <= threshold()) {
      stopFull()
      if (fresh) retireMeasure()
      state.windowReady.value = true
      publish(next, undefined, fresh)
      return
    }
    if (!hasRows.value || fresh) {
      showFull(next)
      return
    }
    if (!state.windowReady.value) {
      state.shownFresh = false
      state.published.value = next
      fullSized = false
      updateSizer()
      stageNote('shown', { rows: next.length, full: true })
      return
    }
    const missing = next.flatMap((row, index) => {
      const key = keyText(row, index)
      return isCurrent(row, measures.get(key)) ? [] : [{ key, row }]
    })
    const arrival = unseenMove()
    if (!missing.length && !switchDone && !userScrolling()) {
      publish(next, arrival)
      return
    }
    staged = new Map(missing.map(({ key, row }) => [key, row]))
    void requestMeasure(missing, true).then(async (changed) => {
      if (changed === null || token !== stageToken) return
      stageNote('measured', { rows: missing.length })
      // The answer's last pass and the patch never share a task.
      if (missing.length) await afterFrame()
      if (token !== stageToken) return
      // The switch to the window ends first (its kept rows are counted by index).
      while (switchDone) {
        await switchDone
        if (token !== stageToken) return
        await afterFrame()
        if (token !== stageToken) return
      }
      // Decision 6: a refresh's records wait for a scroll under way (momentum included) to end. Shown mid-scroll, the
      // frame after them laid the whole table out inside the scroll's frame (40 ms at 6x), against 4 ms once it has
      // ended. They are shown right where the scroll ends (scrollend's own task), measured already.
      if (userScrolling()) {
        stageNote('held')
        await scrollIdle()
        if (token !== stageToken) return
      }
      publish(next, arrival)
      applyHeights(changed)
    })
  }

  /* ==========================================================================================================
   * Full render first, then the window (W7).
   *
   * A new result set is published at once and rendered in full (showFull): the browser lays it out as the full table
   * does, so its first rows paint when the full table's would. Then, a budgeted task per frame (runFull):
   * 1. each record's cells at min- and max-content, from copies of its rendered row (measureClones; the heights need no
   *    measuring: the rendered rows are laid out at the final widths, and are read at the switch);
   * 2. the sizing rows (a task of their own: they hold cells the page already has, so no width changes; round 21: drawn
   *    in a row group not displayed until the window is on, so the switch's frame lays them out with the window's rows,
   *    not a frame of their own with every row);
   * 3. the switch (enterWindow): every rendered row's height is read, the window turned on, and every rendered row kept
   *    mounted; then the kept rows outside the window are unmounted a budgeted chunk per task (shrinkKeep). Their
   *    spacers have their exact heights, so nothing on screen moves.
   * Nothing of it runs while the reader scrolls. A new result set starts over; a refresh before the switch is taken in
   * by the full render (its records are measured in turn); one during the switch is shown once it ends.
   * ========================================================================================================== */
  let fullToken = 0
  /**
   * Round 21: the last pass of runFull that found every record measured for the data, width generation and width
   * signature it names. The switch, one frame later, takes it for these instead of checking every record again: each
   * check reads the record's signature (a computed over every field it renders), 12 ms at 6x with 500 rows, inside the
   * switch's own task. A record changed in place in between is measured again once the switch ends (the signatures'
   * watch, below).
   */
  let verified: { data: readonly any[]; gen: number; wsig: string } | null = null
  /** Round 21 (review RB #1): the page's signatures are watched from that pass on (the watch below). */
  const signing = ref(false)
  /** Pending while the switch to the window unmounts the kept rows. */
  let switchDone: Promise<void> | null = null
  let endSwitch: (() => void) | null = null

  function paidPending(): boolean {
    const started = performance.now()
    void bodyRef.value?.offsetHeight
    const spent = performance.now() - started
    if (spent <= PENDING_MS) return false
    switchNote('pending', 0, { ms: Math.round(spent * 10) / 10 })
    return true
  }

  /*
   * What a record's widths depend on besides its content and the width generation: from 768px the visible width (a
   * frozen identity's cap); on a phone the column widths. Not the fit's gap: the copies are read without it (the
   * sandbox's min and max passes too), so a record measured before a refresh and one after compare as equals.
   */
  const fullWidthSig = () => (wideLayout() ? `v:${fit.viewWidth()}` : heightSignature())
  const fullCurrent = (row: any, m: RecordMeasure | undefined, wsig: string) => !!m && m.gen === widthGen && m.wsig === wsig && m.sig === recordSig(row)

  function stopFull() {
    fullToken++
    fullSized = false
    verified = null
    signing.value = false
    cloneBoxRef.value?.replaceChildren()
    if (state.keepRange.value) state.keepRange.value = null
    endSwitch?.()
  }

  /** Shows a new result set at once, rendered in full, and windows it once measured. */
  function showFull(next: any[]) {
    stopFull()
    // What the sandbox still measures is the replaced rows' (review 3, #1).
    retireMeasure()
    state.windowReady.value = false
    state.shownFresh = true
    state.published.value = next
    updateSizer()
    void nextTick(() => stageNote('shown', { rows: next.length, full: true }))
    void runFull(fullToken)
  }

  /** The rendered rows by record key. */
  const renderedRows = () => {
    const rows = new Map<string, HTMLElement>()
    for (const tr of Array.from(bodyRef.value?.children ?? []) as HTMLElement[]) if (tr.dataset.rowId !== undefined) rows.set(tr.dataset.rowId, tr)
    return rows
  }

  /**
   * Each row's cells at max-content with each wrap box's one-line width, then at min-content (the sandbox's maxPass and
   * minPass), read from one copy of each rendered row: the class switch restyles only what the two modes set, where a
   * second copy would style every element of the row again. The copies stay until the next batch replaces them (or the
   * sizing task empties the box): each insertion or removal costs a style pass over the whole document of its own (the
   * app's :root:has() rules; 12 ms at 6x with 500 rows rendered), so a batch pays for one, not two.
   */
  function measureClones(trs: HTMLElement[]) {
    const box = cloneBoxRef.value
    if (!box) return null
    box.replaceChildren()
    const host = document.createElement('div')
    host.className = 'dt-sandbox is-max'
    const table = document.createElement('table')
    table.className = 'dt-sb-table'
    const body = table.createTBody()
    const rows = trs.map((tr) => body.appendChild(tr.cloneNode(true) as HTMLTableRowElement))
    host.appendChild(table)
    box.appendChild(host)
    const maxs = cellWidths(rows)
    const wraps = rows.map(wrapWidths)
    host.classList.replace('is-max', 'is-min')
    const mins = cellWidths(rows)
    return { mins, maxs, wraps }
  }

  /**
   * What a row loses with no row below it (rowTrim), measured: a copy of a rendered row between two pad rows, then
   * without the trailing one. Blink splits the collapsed 1px line between the two rows (0.5px); WebKit at 1x gives it to
   * the lower.
   */
  function readRowTrim(tr: HTMLElement) {
    const box = cloneBoxRef.value
    if (!box) return
    const host = document.createElement('div')
    host.className = 'dt-sandbox'
    const table = document.createElement('table')
    table.className = 'dt-sb-table'
    const body = table.createTBody()
    const pad = () => {
      const row = body.insertRow()
      row.className = 'dt-sb-pad table-row-border'
      row.insertCell().colSpan = o.tableColumnCount.value
      return row
    }
    pad()
    const copy = body.appendChild(tr.cloneNode(true) as HTMLTableRowElement)
    const trail = pad()
    host.appendChild(table)
    box.appendChild(host)
    const middle = copy.getBoundingClientRect().height
    trail.remove()
    const last = copy.getBoundingClientRect().height
    box.replaceChildren()
    state.rowTrim = Math.max(0, middle - last)
  }

  /** Measures the page rendered in full, a budgeted batch per frame, then switches it to the window. */
  async function runFull(token: number) {
    switchNote('full', 0, { rows: state.published.value.length })
    let source: any[] | null = null
    let cursor = 0
    let measuredSinceStart = false
    let perRecord = 0
    let rows: Map<string, HTMLElement> | null = null
    let trimRead = false
    for (;;) {
      // After the frame: the first one is the full render's first paint.
      await afterFrame()
      if (token !== fullToken) return
      if (o.inactive()) {
        await whenActive()
        continue
      }
      const data = sortedData.value ?? []
      if (data.length <= threshold()) return
      const fonts = typeof document === 'undefined' ? undefined : document.fonts
      if (fonts && fonts.status === 'loading') {
        await fonts.ready
        continue
      }
      if (userScrolling()) {
        await scrollIdle()
        continue
      }
      if (paidPending()) continue
      if (data !== source) {
        const refreshed = source !== null
        source = data
        cursor = 0
        rows = null
        // A refresh taken in by the full render: its patch's style and layout land in the next frame, not in a measuring
        // task's forced layout (a 1-record batch took 70–78 ms at 6x with 500 rows).
        if (refreshed) continue
      }
      const started = performance.now()
      const wsig = fullWidthSig()
      const size = perRecord > 0 ? Math.max(1, Math.min(50, Math.floor(FULL_BUDGET_MS / perRecord))) : FULL_FIRST
      const batch: Array<[string, any]> = []
      const fromStart = cursor === 0
      while (cursor < data.length && batch.length < size) {
        const row = data[cursor]
        const key = keyText(row, cursor)
        cursor++
        const m = measures.get(key)
        if (!m || !fullCurrent(row, m, wsig)) batch.push([key, row])
      }
      if (!batch.length && fromStart) {
        verified = { data, gen: widthGen, wsig }
        signing.value = true
      }
      if (batch.length) {
        verified = null
        rows ??= renderedRows()
        const trs = batch.map(([key]) => rows!.get(key))
        if (trs.some((tr) => !tr || !tr.isConnected)) {
          // The body is not this data's yet (a patch on its way): look again.
          rows = null
          cursor = 0
          continue
        }
        const live = trs as HTMLElement[]
        const phoneIdentity = !wideLayout() && o.stickyFirstColumn()
        const tall = live.map((tr) => phoneIdentity && identityTall(tr))
        if (!trimRead) {
          // A task of its own (logged as a measure of no record): two forced layouts of a copy between pad rows.
          readRowTrim(live[0])
          trimRead = true
          cursor = 0
          switchNote('measure', 0, { ms: Math.round((performance.now() - started) * 10) / 10, trim: true })
          continue
        }
        const read = measureClones(live)
        if (!read) return
        // Measured again after the sizing rows were drawn (a width change between them and the switch): drawn again.
        fullSized = false
        batch.forEach(([key, row], i) => {
          const before = measures.get(key)
          measures.set(key, { sig: recordSig(row), gen: widthGen, hsig: before?.hsig ?? '', h: before?.h ?? 0, min: read.mins[i], max: read.maxs[i], wraps: read.wraps[i], idTall: tall[i], wsig })
        })
        perRecord = (performance.now() - started) / batch.length
        measuredSinceStart = true
        switchNote('measure', batch.length, { ms: Math.round((performance.now() - started) * 10) / 10 })
        continue
      }
      // Every record looked at: once more from the start when this pass measured any (the layout may have changed).
      if (measuredSinceStart) {
        measuredSinceStart = false
        cursor = 0
        continue
      }
      if (!fullSized) {
        if (switchWatch()?.hold) switchNote('held')
        while (switchWatch()?.hold) {
          await afterFrame()
          if (token !== fullToken) return
        }
        if (userScrolling()) continue
        const sizing = performance.now()
        cloneBoxRef.value?.replaceChildren()
        fullSized = true
        updateSizer()
        switchNote('sized', 0, { ms: Math.round((performance.now() - sizing) * 10) / 10 })
        continue
      }
      if (!enterWindow()) {
        cursor = 0
        continue
      }
      switchNote('enter', data.length, { ms: Math.round((performance.now() - started) * 10) / 10 })
      break
    }
    await shrinkKeep(token)
  }

  /**
   * The switch: every rendered row's height (as a middle row) becomes its record's, the window turns on with every
   * rendered row kept mounted. False when a record is not measured for the current layout, or the body is not the data's.
   */
  function enterWindow(): boolean {
    const body = bodyRef.value
    const data = sortedData.value ?? []
    if (!body || !data.length) return false
    const wsig = fullWidthSig()
    const keys = data.map((row, index) => keyText(row, index))
    const known = verified !== null && verified.data === data && verified.gen === widthGen && verified.wsig === wsig
    // Round 21 (review RB #3): an array changed in place after that pass (a record spliced in under a new key) is the
    // same array of the same length: a key without a measure sends the pass back to measure it (it threw below).
    if (known) for (const key of keys) if (!measures.has(key)) return false
    if (!known) for (let i = 0; i < data.length; i++) if (!fullCurrent(data[i], measures.get(keys[i]), wsig)) return false
    const heights: number[] = []
    for (const tr of Array.from(body.children) as HTMLElement[]) {
      const key = tr.dataset.rowId
      if (key === undefined) continue
      const index = heights.length
      if (index >= data.length || key !== keys[index]) return false
      const next = tr.nextElementSibling as HTMLElement | null
      const height = tr.getBoundingClientRect().height
      heights.push(next && next.dataset.rowId !== undefined ? height : height + state.rowTrim)
    }
    if (heights.length !== data.length) return false
    updateBodyOrigin()
    const hsig = heightSignature()
    keys.forEach((key, index) => {
      const m = measures.get(key) as RecordMeasure
      m.h = heights[index]
      m.hsig = hsig
    })
    liveHeightSig = hsig
    trimSig = hsig
    state.typicalHeight = medianHeight(heights)
    // Sizes cached by an earlier window of these records are another layout's.
    o.virtualizer.value.itemSizeCache.clear()
    state.heightsVersion.value++
    state.keepRange.value = { lo: 0, hi: data.length - 1 }
    // Round 21 (review RB #7): the pass's trust is spent: it held the whole first page alive while a live page turned over.
    verified = null
    switchDone = new Promise<void>((resolve) => {
      endSwitch = () => {
        endSwitch = null
        switchDone = null
        resolve()
      }
    })
    state.windowReady.value = true
    return true
  }

  /** Unmounts the kept rows outside the window, farthest side first, a budgeted chunk per task. */
  async function shrinkKeep(token: number) {
    let size = SWITCH_FIRST
    while (state.keepRange.value) {
      await afterFrame()
      if (token !== fullToken) return
      if (o.inactive()) {
        await whenActive()
        continue
      }
      if (userScrolling()) {
        await scrollIdle()
        continue
      }
      if (paidPending()) continue
      const keep = state.keepRange.value
      if (!keep) break
      const step = shrinkStep(keep, state.windowSpan, size)
      if (step.done) {
        state.keepRange.value = null
        break
      }
      const started = performance.now()
      state.keepRange.value = step.keep
      await nextTick()
      // The patch's layout in this task: its cost sizes the next chunk.
      void bodyRef.value?.offsetHeight
      const spent = performance.now() - started
      switchNote('chunk', step.taken, { ms: Math.round(spent * 10) / 10 })
      size = Math.max(4, Math.min(size * 4, Math.round((size * SWITCH_BUDGET_MS) / Math.max(spent, 1))))
    }
    if (token !== fullToken) return
    endSwitch?.()
    switchNote('window', 0)
    if (switchWatch()?.check) void checkSwitch()
  }

  /**
   * A probe's check (window.__dtSwitch.check): the sandbox measures every record again, as a refresh's records are, and
   * the heights read at the switch and the widths read from the copies are compared with its.
   */
  async function checkSwitch() {
    const data = sortedData.value ?? []
    const before = new Map(
      data.map((row, index) => {
        const m = measures.get(keyText(row, index)) as RecordMeasure
        return [keyText(row, index), { h: m.h, min: [...m.min], max: [...m.max] }]
      })
    )
    const trimLive = state.rowTrim
    const changed = await requestMeasure(data.map((row, index) => ({ key: keyText(row, index), row })), false)
    if (changed === null) return
    let heightDiff = 0
    let minDiff = 0
    let maxDiff = 0
    for (const [key, was] of before) {
      const m = measures.get(key)
      if (!m) continue
      heightDiff = Math.max(heightDiff, Math.abs(m.h - was.h))
      m.min.forEach((w, i) => (minDiff = Math.max(minDiff, Math.abs(w - (was.min[i] ?? 0)))))
      m.max.forEach((w, i) => (maxDiff = Math.max(maxDiff, Math.abs(w - (was.max[i] ?? 0)))))
    }
    switchNote('checked', data.length, { heightsChanged: changed.length, heightDiff, minDiff, maxDiff, trimLive, trimSandbox: state.rowTrim })
  }

  watch(() => o.data(), (next) => stageData(next ?? []), { flush: 'pre' })
  // Rows still measured or waiting for a scroll to end are never shown by a table that is gone.
  onUnmounted(() => {
    stageToken++
    stopFull()
    retireMeasure()
    if (keyTimer !== undefined) clearTimeout(keyTimer)
    // Whatever waits for the table to show again ends (each checks its own token).
    wakeActive()
  })
  onMounted(() => {
    // Rows given at mount are rendered in full, then windowed.
    if (!state.windowReady.value) void runFull(fullToken)
  })
  /*
   * A record changed in place (a live update of its fields, or of what it renders besides them: measureSig): measured
   * again, its column and height follow. Round 21 (review RB #1): watched from the pass that finds a page rendered in
   * full all measured (signing), not from the window coming on: that pass has just signed every record (taking every
   * signature in the switch's own task cost 8–10 ms of it at 6x with 500 rows), and its check is what the switch trusts
   * (verified). A change after it drops that trust, so the switch checks every record again and measures the changed
   * one before it enters (it entered with the old sizing rows). A change during the switch is measured at once, as on
   * a windowed page (it waited for the switch's end, which a scroll postpones).
   */
  watch(
    () => (signing.value || windowed() ? (sortedData.value ?? []).map(recordSig).join('\u0003') : ''),
    (now, before) => {
      if (!now) return
      if (before) verified = null
      remeasure(false)
    },
    { flush: 'post' }
  )
  watch(shouldVirtualize, (on) => {
    if (!on) {
      fit.markAllRowsDirty()
      if (state.sizerRows.value.length) state.sizerRows.value = []
    } else updateSizer()
    if (fit.tracking()) fit.watchBody(fit.hasWrapColumns())
  })

  /* ---- The body's place in the document (the window virtualizer's scrollMargin) ---- */
  const updateBodyOrigin = () => {
    const body = bodyRef.value
    // Hidden, the body has no place (its top reads 0): the last one stands until it shows again.
    if (!body || o.inactive()) return
    const top = body.getBoundingClientRect().top + window.scrollY
    if (Math.abs(top - state.bodyOrigin.value) > 0.25) state.bodyOrigin.value = top
  }
  /*
   * The document's size changes with anything above the table (filters, insights, a tab), and so may the body's place:
   * <html> is observed, but only while the rows are windowed. <html> is the shallowest node, so while it is observed,
   * any other observer's callback that changes the page's height in the same delivery leaves <html>'s report for the next
   * frame, and Chromium logs "ResizeObserver loop completed with undelivered notifications". A table rendering every
   * row has such a callback: the fit narrowing a short table (its rows wrap, the page grows) logged one notice per
   * width step (5 records, 1440-1560px, 15px scrollbars; none with <html> unobserved). While windowed, the box's height
   * is held through the fit's writes (holdExtentForFit), so the page keeps its height inside the delivery. Before
   * that, the origin is read at the switch (enterWindow) and after each fit check (afterCheck); a fresh observation
   * reports at once when the window takes over.
   */
  let originObserver: ResizeObserver | null = null
  const observeOrigin = (on: boolean) => {
    if (!originObserver) return
    originObserver.disconnect()
    if (!on) return
    originObserver.observe(document.documentElement)
    if (wrapperRef.value) originObserver.observe(wrapperRef.value)
  }
  onMounted(() => {
    if (typeof ResizeObserver === 'undefined') return
    originObserver = new ResizeObserver(updateBodyOrigin)
    observeOrigin(windowed())
  })
  watch(shouldVirtualize, observeOrigin, { flush: 'post' })
  onUnmounted(() => {
    originObserver?.disconnect()
    originObserver = null
  })

  /*
   * Round 20 (x2, cross-engine): while windowed, the scroll box keeps the table's laid-out height as its min-height.
   * WebKit (27.2) clamped the page's scroll against a layout of a half-patched window: a jump to near the page's end
   * replaces every mounted row, Vue removes the old rows before it inserts the new ones, and the page, briefly shorter
   * than the scroll position needs, was clamped there (admin 1920: 3000 -> end landed at 1669). The height has to be in
   * place before the patch starts, so the box holds the table's laid-out height all the time while windowed:
   * - a ResizeObserver on the table raises it to each new height (the box is already that tall: nothing resizes);
   * - a shorter table lowers it in the next animation frame, before that frame's layout. Never at once: a shrink seen
   *   in a report, or in a flush that runs inside one, would resize the box and <html> while the page's observers of
   *   them are being delivered ("ResizeObserver loop completed with undelivered notifications" in WebKit). For that one
   *   frame the box is taller than the table by the shrink: blank below its last row, seen only at the page's end.
   */
  let extentObserver: ResizeObserver | null = null
  let pinnedExtent = 0
  let extentFrame = 0
  const tableOf = () => wrapperRef.value?.querySelector<HTMLElement>(':scope > table') ?? null
  /**
   * The box's own height around the table: the table, the box's borders and padding, and its horizontal scrollbar (the
   * min-height is the border box's). With the table's height alone the hold fell short by WebKit's classic scrollbar.
   */
  const naturalExtent = (wrapper: HTMLElement, table: HTMLElement) => {
    const cs = getComputedStyle(wrapper)
    const px = (v: string) => parseFloat(v) || 0
    const borders = px(cs.borderTopWidth) + px(cs.borderBottomWidth)
    const scrollbar = Math.max(0, wrapper.offsetHeight - wrapper.clientHeight - borders)
    const chrome = cs.boxSizing === 'border-box' ? borders + px(cs.paddingTop) + px(cs.paddingBottom) + scrollbar : 0
    return table.getBoundingClientRect().height + chrome
  }
  const pinExtent = (height: number) => {
    const wrapper = wrapperRef.value
    pinnedExtent = height
    if (!wrapper) return
    const next = height > 0 ? `${height}px` : ''
    if (wrapper.style.minHeight !== next) wrapper.style.minHeight = next
  }
  const lowerExtentSoon = () => {
    if (extentFrame) return
    trace('extentLate')
    extentFrame = requestAnimationFrame(() => {
      extentFrame = 0
      const wrapper = wrapperRef.value
      const table = tableOf()
      pinExtent(windowed() && wrapper && table ? naturalExtent(wrapper, table) : 0)
    })
  }
  /*
   * Round 20 (x2, fix 11, WebKit): the hold through the fit's writes. A table wider than its box for one layout has
   * WebKit's classic horizontal scrollbar in that layout; the fit then narrows the table to the box, the scrollbar goes,
   * and the box and <html> were 12px shorter inside the delivery, after the page's observers of <html> had their old
   * size ("ResizeObserver loop completed with undelivered notifications"). So before it writes, the hold takes the box's
   * present height, scrollbar included; the table's report that follows lowers it in the next frame.
   */
  function holdExtentForFit(wrapper: HTMLElement) {
    if (!windowed() || !extentObserver) return
    const height = wrapper.getBoundingClientRect().height
    if (height > pinnedExtent + 0.01) pinExtent(height)
  }
  /** A report (after layout: the reads force nothing): raise the hold to the box's height, or lower it in the next frame. */
  const onExtentReport = () => {
    const wrapper = wrapperRef.value
    const table = tableOf()
    if (!wrapper || !table) return
    const height = windowed() ? naturalExtent(wrapper, table) : 0
    if (height > 0 && height >= pinnedExtent - 0.01) pinExtent(height)
    else if (pinnedExtent) lowerExtentSoon()
  }
  const observeExtent = () => {
    const wrapper = wrapperRef.value
    const table = tableOf()
    if (!extentObserver || !wrapper || !table) return
    // A fresh observation reports at once. The box's content box too: a horizontal scrollbar coming or going changes it.
    extentObserver.disconnect()
    extentObserver.observe(table)
    extentObserver.observe(wrapper, { box: 'content-box' })
  }
  onMounted(() => {
    if (typeof ResizeObserver === 'undefined') return
    extentObserver = new ResizeObserver(onExtentReport)
    observeExtent()
  })
  watch(
    shouldVirtualize,
    (on) => {
      if (!on) return lowerExtentSoon()
      observeExtent()
    },
    { flush: 'post' }
  )
  onUnmounted(() => {
    extentObserver?.disconnect()
    extentObserver = null
    if (extentFrame) cancelAnimationFrame(extentFrame)
  })

  /*
   * Print (p1 §5): every row of the page is drawn, in order, once, for the print's layout, and the window comes back
   * after it. Only then: no row is drawn for it otherwise. A print the browser starts (its menu, Ctrl+P) lays the page out
   * after `beforeprint`'s microtasks, so the rows are there. The table's hold on its height follows the rows.
   */
  const startPrint = () => {
    if (state.printing.value) return
    state.printing.value = true
  }
  const endPrint = () => {
    if (!state.printing.value) return
    state.printing.value = false
  }
  const printQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('print') : null
  const onPrintQuery = (event: MediaQueryListEvent) => (event.matches ? startPrint() : endPrint())
  onMounted(() => {
    window.addEventListener('beforeprint', startPrint)
    window.addEventListener('afterprint', endPrint)
    printQuery?.addEventListener?.('change', onPrintQuery)
  })
  onUnmounted(() => {
    window.removeEventListener('beforeprint', startPrint)
    window.removeEventListener('afterprint', endPrint)
    printQuery?.removeEventListener?.('change', onPrintQuery)
  })

  /** Hooks for the fit (set up before the window). */
  const fitHooks = {
    windowed,
    layoutChanged() {
      widthGen++
      remeasure(true)
    },
    afterCheck() {
      // Hidden: nothing the fit read is this table's layout (the rows' heights would be measured against 0 widths).
      if (o.inactive()) return
      updateBodyOrigin()
      // What the rows' heights depend on changed (a boost, a phone's column): measured again, in the background.
      const sig = heightSignature()
      if (sig !== liveHeightSig) {
        liveHeightSig = sig
        remeasure(false)
      }
    },
    beforeWrite: holdExtentForFit,
    identityTall: () => idTallAny
  }

  return {
    fitHooks,
    stageData,
    updateSizer,
    remeasure,
    /** Another set of columns: every record is measured again. */
    columnsChanged() {
      widthGen++
      remeasure(true)
    },
    /** A row at its window place (measureRowFromObserver): the trim of the collapsed row line. */
    rowTrim: () => state.rowTrim
  }
}

export type DocumentWindow = ReturnType<typeof useDocumentWindow>
