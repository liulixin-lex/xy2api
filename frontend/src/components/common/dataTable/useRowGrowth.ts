import { computed, nextTick, onMounted, onUnmounted, ref, watch, type ComputedRef, type Ref } from 'vue'
import { defaultRangeExtractor, type Range } from '@tanstack/vue-virtual'
import { catchUpRow, setRowPaused } from '../DataTableRow'
import { onScrollStart, sinceScroll, userScrolling, whenScrollIdle } from './scrollIdle'

/*
 * Round 20 phase 2 (Gd, from 戊1's prototype; the owner's 「电脑端账号页改用 Gd」): a table in a bounded box that windows
 * its rows (the desktop accounts page) goes on to draw the rest of its page after it opens, and pauses the rows nobody
 * is looking at.
 *
 * Growth. Each row a scroll brings into the window costs that frame its budget on a wide table (the row's render, and
 * the table's layout again over every drawn row: at 4x CPU, more than a frame with the 31 columns); a row already drawn
 * costs the scroll nothing. So after the first paint the drawn rows grow, a slice at a time in idle time and never
 * while the reader scrolls, from the window down and then up, until the page (or growRows rows) is drawn; the window
 * then only follows the scroll. The drawn rows are one run of indexes that always holds the window: a jump past them (a
 * scroll bar dragged during the growth) draws the window alone again, and the growth goes on from there. A table that
 * leaves page mode with every row drawn (the box turned out too narrow) keeps them all. A page can hold the growth
 * (`hold`: AccountsView while a switch between page and box is pending), so a switch is not delayed by a slice.
 *
 * Pausing. A change in a fully drawn table costs its frame the table's layout and paint again (about 27 ms at 4x on
 * the 31-column page), far more than the scroll: so a live refresh renders the rows in view only, nothing in the table
 * changes while the page scrolls, and the rows in view take what changed once the page has been still SETTLE_MS. An
 * IntersectionObserver tells which rows are in view (against the table's box while it windows them, else the window),
 * so nothing is measured on the main thread. Before printing every row resumes; the browser's find (Ctrl/Cmd+F) draws
 * the whole page and brings the paused rows up to date once. A press, a key or focus inside a paused row brings that row
 * up to date first, so a control acts on what it shows.
 *
 * Only for a table whose rows can be paused (DataTableRow's rowsPausable: Vue's per-component scope): without it the
 * table windows as before, rows coming and going with the scroll.
 */

/**
 * How long the page stays still before deferred table work runs (a growing table's next rows, the rows in view taking
 * what changed during a scroll): a short pause between turns of the wheel is not the end of the scroll.
 */
export const SETTLE_MS = 250
/** What one growth slice may cost (its render, and its frame's style, layout and paint). */
export const GROW_BUDGET_MS = 30
/** A refresh that brings more new records than this is another page, filter or order: its window is drawn alone first. */
const NEW_RESULT_KEYS = 20

/**
 * The next growth slice's rows, from the last one: `rows` drawn in it at `cost` ms, `drawnRows` drawn now. Most of a
 * slice's cost is the table's own (its layout and paint again over every drawn row), so the next slice is sized in
 * proportion and settles where a slice costs about the budget.
 *
 * Round 20 triage (2026-12-06): a table whose own layout alone is far over the budget (a slice of one or two rows
 * costs 100 ms or more) gains nothing from small slices, and pays that layout again for each: 31 columns at 4x CPU grew
 * one row at a time, 82 slices of 140-690 ms, 35 s to draw a page. Such a table is `layoutBound` until a slice costs
 * less than a long task (50 ms): meanwhile each slice doubles the drawn rows (four slices from a window of 17 to 100).
 */
export function nextGrowSlice(rows: number, cost: number, drawnRows: number, layoutBound: boolean): { rows: number; layoutBound: boolean } {
  const bound = cost >= 50 && (layoutBound || (rows <= 2 && cost >= 100))
  if (bound) return { rows: Math.max(1, drawnRows), layoutBound: true }
  return { rows: Math.max(1, Math.min(16, Math.floor((rows * GROW_BUDGET_MS) / Math.max(1, cost)))), layoutBound: false }
}

/** Runs `run` once nothing has scrolled for `ms` (and no scroll is under way); returns its cancel. */
export function whenSettled(run: () => void, ms = SETTLE_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let cancelIdle: (() => void) | null = null
  const check = () => {
    timer = null
    cancelIdle = null
    if (userScrolling()) {
      cancelIdle = whenScrollIdle(check)
      return
    }
    const wait = ms - sinceScroll()
    if (wait > 0) timer = setTimeout(check, wait)
    else run()
  }
  check()
  return () => {
    if (timer) clearTimeout(timer)
    cancelIdle?.()
  }
}

/**
 * The drawn run of rows, from the window's own range: the window plus the rows grown around it (`drawn`), up to `cap`
 * rows, those farthest from the window dropped first. Returns the same array while the run is unchanged, so the
 * virtualizer's memo keeps its items and a scroll inside the drawn rows creates nothing.
 */
export function growRange(
  inWindow: number[],
  count: number,
  drawn: { lo: number; hi: number } | null,
  cap: number,
  previous: number[]
): { drawn: { lo: number; hi: number } | null; indexes: number[] } {
  if (!inWindow.length) return { drawn: null, indexes: inWindow }
  const first = inWindow[0]
  const last = inWindow[inWindow.length - 1]
  let lo = first
  let hi = last
  if (drawn && drawn.lo <= last + 1 && Math.min(drawn.hi, count - 1) >= first - 1) {
    lo = Math.min(first, drawn.lo)
    hi = Math.max(last, Math.min(drawn.hi, count - 1))
    for (let over = hi - lo + 1 - Math.max(cap, inWindow.length); over > 0; over--) {
      if (first - lo > hi - last) lo++
      else hi--
    }
  }
  if (previous.length === hi - lo + 1 && previous[0] === lo) return { drawn: { lo, hi }, indexes: previous }
  const indexes = new Array<number>(hi - lo + 1)
  for (let i = 0; i < indexes.length; i++) indexes[i] = lo + i
  return { drawn: { lo, hi }, indexes }
}

export type RowGrowthOptions = {
  /** The page's growRows prop (0 or less: off): the cap, a page longer than it does not grow. */
  growRows: () => number | undefined
  /** The page holds the growth for now (a page/box switch pending). */
  hold: () => boolean
  /** The rows past which the table windows them (the cap is at least one more). */
  threshold: () => number
  /** This Vue lets a row be paused (DataTableRow's rowsPausable); read once. */
  pausable: boolean
  /** A document-windowed table: never (its window has its own rules). */
  docWindow: boolean
  shouldVirtualize: ComputedRef<boolean>
  sortedData: ComputedRef<any[] | undefined>
  body: Ref<HTMLElement | null>
  wrapper: Ref<HTMLElement | null>
  /**
   * Round 20 triage 2: the page is still completing the rows it just loaded (the values other requests bring after a
   * load of another result set: the accounts' recent status, groups, today's figures). Meanwhile no row is paused for
   * being out of view, so every drawn row takes those values as the full page does; once released, the rows out of view
   * pause. Without it the rows below the fold were paused before the values came, showed none of them until scrolled
   * to, and the columns moved when they caught up (spacing probe: 87 of 100 rows, the today column 4.85 px narrower).
   */
  pauseHold?: () => boolean
}

export function useRowGrowth(options: RowGrowthOptions) {
  const { shouldVirtualize, sortedData } = options
  /**
   * The most rows the table draws (0: Gd off, the window alone). Review 4 (#2): a page longer than the cap does not grow
   * at all; it windows as before round 20, nothing paused (drawn in part, the rest of it was out of reach of the find
   * all the same).
   */
  const growCap = computed(() => {
    const rows = options.growRows() ?? 0
    if (options.docWindow || !options.pausable || !(rows > 0)) return 0
    const cap = Math.max(rows, options.threshold() + 1)
    return (sortedData.value?.length ?? 0) > cap ? 0 : cap
  })
  /** Rows out of view are paused, windowed or not (a page that grows its rows). */
  const pauseRows = computed(() => growCap.value > 0)

  /* ---- Growth ---- */
  let alive = true
  let drawn: { lo: number; hi: number } | null = null
  let drawnIndexes: number[] = []
  const growTick = ref(0)
  /** The virtualizer's range extractor while growing is on (undefined: TanStack's own). */
  const extractor = computed(() => {
    // A new extractor when the drawn rows grow: the virtualizer works its rows out again (its memo keys on it).
    void growTick.value
    const cap = growCap.value
    if (!cap) return undefined
    return (range: Range) => {
      const next = growRange(defaultRangeExtractor(range), range.count, drawn, cap, drawnIndexes)
      drawn = next.drawn
      return (drawnIndexes = next.indexes)
    }
  })

  let growPerSlice = 2
  /** The table's own layout is far over the budget (nextGrowSlice): slices double the drawn rows. */
  let layoutBound = false
  /**
   * What is pending of the growth, as its own cancel: the idle request for the next slice, or the drawn slice's animation
   * frame or timer (review 4: #3, each handle cancelled by its own API only; #11, a slice's timing is cancelled too).
   */
  let cancelGrow: (() => void) | null = null
  /** A slice is drawn and not yet timed: no other starts before its sample is in (review 4, #11). */
  let sliceOut = false
  /** Bumped by every stop (a hold, another result, the window off, unmount): a drawn slice's continuation ends then. */
  let growRun = 0
  let growWaitScroll: (() => void) | null = null
  const onIdle = (run: () => void): (() => void) => {
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(run, { timeout: 400 })
      return () => cancelIdleCallback(id)
    }
    const id = setTimeout(run, 60)
    return () => clearTimeout(id)
  }
  const stopGrow = () => {
    growRun++
    cancelGrow?.()
    cancelGrow = null
    sliceOut = false
    growWaitScroll?.()
    growWaitScroll = null
  }
  const growing = () => {
    if (!shouldVirtualize.value || !growCap.value || !drawn) return false
    const count = sortedData.value?.length ?? 0
    return drawn.hi - drawn.lo + 1 < Math.min(growCap.value, count)
  }
  const scheduleGrow = () => {
    if (!alive || cancelGrow || sliceOut || growWaitScroll || options.hold() || !growing()) return
    cancelGrow = onIdle(growSlice)
  }
  const growSlice = async () => {
    cancelGrow = null
    if (options.hold() || !growing() || !drawn) return
    if (userScrolling() || sinceScroll() < SETTLE_MS) {
      growWaitScroll = whenSettled(() => {
        growWaitScroll = null
        scheduleGrow()
      })
      return
    }
    const count = sortedData.value?.length ?? 0
    const room = Math.min(growCap.value, count) - (drawn.hi - drawn.lo + 1)
    const take = Math.min(room, growPerSlice)
    const down = Math.min(take, count - 1 - drawn.hi)
    const up = Math.min(take - down, drawn.lo)
    if (down + up <= 0) return
    drawn = { lo: drawn.lo - up, hi: drawn.hi + down }
    const run = growRun
    sliceOut = true
    const start = performance.now()
    growTick.value++
    await nextTick()
    if (run !== growRun) return
    const rendered = performance.now() - start
    // The frame's style, layout and paint: from its animation frame to the first task after it.
    const frame = requestAnimationFrame(() => {
      const painted = performance.now()
      const timer = setTimeout(() => {
        cancelGrow = null
        sliceOut = false
        const cost = rendered + performance.now() - painted
        const next = nextGrowSlice(down + up, cost, drawn ? drawn.hi - drawn.lo + 1 : 1, layoutBound)
        growPerSlice = next.rows
        layoutBound = next.layoutBound
        scheduleGrow()
      })
      cancelGrow = () => clearTimeout(timer)
    })
    cancelGrow = () => cancelAnimationFrame(frame)
  }

  /* ---- Pausing ---- */
  let pauseObserver: IntersectionObserver | null = null
  /** Each drawn row's element and its component (the rows' ref). */
  const rowOfEl = new Map<Element, any>()
  /** The drawn rows in view. */
  const inZone = new Set<Element>()
  const pausedRows = new Set<Element>()
  /** Triage 2: the drawn rows the observer last reported out of view (not paused while the page holds them). */
  const outOfView = new Set<Element>()
  const held = () => options.pauseHold?.() === true
  /** A scroll is under way: no row resumes until the page is still again. */
  let frozen = false
  let cancelThaw: (() => void) | null = null
  let stopScrollStart: (() => void) | null = null
  const pauseRow = (el: Element) => {
    if (pausedRows.has(el) || !el.isConnected) return
    // Review 4 (#12): a row that cannot be paused whole stays live (not counted as paused).
    if (setRowPaused(rowOfEl.get(el), true)) pausedRows.add(el)
  }
  const resumeRow = (el: Element) => {
    if (pausedRows.delete(el)) setRowPaused(rowOfEl.get(el), false)
  }
  const onRowsSeen = (entries: IntersectionObserverEntry[], observer: IntersectionObserver) => {
    // Review 4 (#9): a report an observer let go of had queued is not this table's any more.
    if (observer !== pauseObserver) return
    for (const entry of entries) {
      if (!rowOfEl.has(entry.target)) continue
      if (entry.isIntersecting) {
        inZone.add(entry.target)
        outOfView.delete(entry.target)
        // Review 4 (#7): a row that comes into view during a scroll (mounted by it) is paused until the page is still.
        if (!frozen) resumeRow(entry.target)
        else pauseRow(entry.target)
      } else {
        inZone.delete(entry.target)
        outOfView.add(entry.target)
        // Triage 2: not while the page completes its rows (pauseHold); they pause when it lets go.
        if (!held()) pauseRow(entry.target)
      }
    }
  }
  const onScrollEnd = () => {
    cancelThaw = null
    frozen = false
    inZone.forEach(resumeRow)
  }
  const onScrollBegin = () => {
    if (!pauseObserver) return
    frozen = true
    inZone.forEach(pauseRow)
    cancelThaw?.()
    cancelThaw = whenSettled(onScrollEnd)
  }
  const resumeAll = () => {
    for (const el of pausedRows) setRowPaused(rowOfEl.get(el), false)
    pausedRows.clear()
  }
  /**
   * Review 4 (#1): a press, a key or focus inside a paused row (in the capture phase, before any control in it acts):
   * the row is brought up to date in this task, so its switch or check box acts on the record and selection as they
   * are, not as the row last showed them. It stays live until the next scroll, or until it leaves the view.
   */
  const onRowIntent = (event: Event) => {
    const row = (event.target as Element | null)?.closest?.('tr[data-row-id]')
    if (row && pausedRows.delete(row)) catchUpRow(rowOfEl.get(row))
  }
  const INTENT_EVENTS = ['pointerdown', 'keydown', 'focusin'] as const
  let intentTarget: HTMLElement | null = null
  /** Every paused row brought up to date at once and paused again (the browser's find reads the rows out of view too). */
  const catchUpPaused = () => {
    const rows = [...pausedRows].filter((el) => el.isConnected)
    rows.forEach((el) => setRowPaused(rowOfEl.get(el), false))
    void nextTick(() =>
      rows.forEach((el) => {
        if (pausedRows.has(el) && el.isConnected) setRowPaused(rowOfEl.get(el), true)
      })
    )
  }
  /**
   * The browser's find. Review 4 (#4): it finds only what is mounted, so a page still growing (its first window, a
   * result just replaced) draws all its rows now, in the flush that brings the paused rows up to date; the rows out of
   * view then pause as any drawn row does.
   */
  const onFindKey = (event: KeyboardEvent) => {
    if (!((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'f')) return
    const count = sortedData.value?.length ?? 0
    if (shouldVirtualize.value && growCap.value && count > 0 && (!drawn || drawn.lo > 0 || drawn.hi < count - 1)) {
      stopGrow()
      drawn = { lo: 0, hi: count - 1 }
      growTick.value++
    }
    catchUpPaused()
  }
  const onBeforePrint = () => resumeAll()
  const onAfterPrint = () => {
    // Observed again: the observer reports every row once more, and the rows out of view pause again.
    for (const el of rowOfEl.keys()) {
      pauseObserver?.unobserve(el)
      pauseObserver?.observe(el)
    }
  }
  /** Rows that left the body: no longer observed or counted (their components went with their pause). */
  const forgetGoneRows = () => {
    for (const el of rowOfEl.keys()) {
      if (el.isConnected) continue
      rowOfEl.delete(el)
      inZone.delete(el)
      outOfView.delete(el)
      pausedRows.delete(el)
      pauseObserver?.unobserve(el)
    }
  }
  /**
   * resume: the rows take what changed while paused (pausing turned off). A switch between the box and the window keeps
   * them paused: the new observer resumes the rows in view (resuming all at once rendered every deferred change of the
   * first load in one task: 260-720 ms at 4x when the page left page mode).
   */
  const stopPausing = (resume: boolean) => {
    if (resume) resumeAll()
    pauseObserver?.disconnect()
    pauseObserver = null
    inZone.clear()
    outOfView.clear()
    frozen = false
    cancelThaw?.()
    cancelThaw = null
    stopScrollStart?.()
    stopScrollStart = null
    for (const type of INTENT_EVENTS) intentTarget?.removeEventListener(type, onRowIntent, true)
    intentTarget = null
    window.removeEventListener('beforeprint', onBeforePrint)
    window.removeEventListener('afterprint', onAfterPrint)
    window.removeEventListener('keydown', onFindKey, { capture: true })
  }
  /** Rows in view are those in the table's box while it windows them, else in the window (the page scrolls). */
  const startPausing = (inBox: boolean) => {
    const root = inBox ? options.wrapper.value : null
    if (pauseObserver || (inBox && !root) || typeof IntersectionObserver === 'undefined') return
    pauseObserver = new IntersectionObserver(onRowsSeen, { root })
    stopScrollStart = onScrollStart(onScrollBegin)
    // Review 4 (#7): made during a scroll (a switch between the box and the page while the reader scrolls), it is frozen
    // from the start, as if it had seen the scroll begin.
    if (userScrolling() || sinceScroll() < SETTLE_MS) {
      frozen = true
      cancelThaw = whenSettled(onScrollEnd)
    }
    intentTarget = options.wrapper.value
    for (const type of INTENT_EVENTS) intentTarget?.addEventListener(type, onRowIntent, true)
    window.addEventListener('beforeprint', onBeforePrint)
    window.addEventListener('afterprint', onAfterPrint)
    window.addEventListener('keydown', onFindKey, { capture: true, passive: true })
    forgetGoneRows()
    for (const el of rowOfEl.keys()) pauseObserver.observe(el)
  }

  /**
   * A drawn row's element and component (the rows' ref, set on every row while pausing is on). The observer, made after
   * the first rows (it needs the box, whose ref is set after theirs), observes those it finds here then.
   */
  const seeRow = (el: Element | null | undefined, instance: unknown) => {
    if (!el || !pauseRows.value || rowOfEl.has(el)) return
    rowOfEl.set(el, instance)
    pauseObserver?.observe(el)
    // Review 4 (#7): a row mounted during a scroll takes no change until the page is still again.
    if (pauseObserver && frozen) pauseRow(el)
  }

  // Growing follows the window: on while rows are windowed, off otherwise.
  watch(
    () => shouldVirtualize.value && growCap.value > 0,
    (on, was) => {
      if (!on) {
        drawn = null
        stopGrow()
        return
      }
      // From page mode (or a short list) with every row drawn already: kept, up to the cap. Rows arriving into an empty
      // table (the first load) start from the window.
      if (was === false) {
        const count = sortedData.value?.length ?? 0
        const shown = options.body.value?.querySelectorAll(':scope > tr[data-row-id]').length ?? 0
        if (count <= growCap.value && shown >= count) {
          drawn = { lo: 0, hi: count - 1 }
          growTick.value++
        }
      }
    },
    { flush: 'pre' }
  )
  // A held growth goes on once the page lets it.
  watch(options.hold, (held) => {
    if (held) stopGrow()
    else scheduleGrow()
  })
  onMounted(() => {
    watch(
      () => shouldVirtualize.value && growCap.value > 0,
      (on) => {
        if (on) scheduleGrow()
      },
      { flush: 'post', immediate: true }
    )
    // Pausing watches the rows against the box while it windows them, else against the window: again on a switch.
    watch(
      () => (pauseRows.value ? (shouldVirtualize.value ? 'box' : 'page') : 'off'),
      (where) => {
        stopPausing(where === 'off')
        if (where !== 'off') return startPausing(where === 'box')
        // Review 4 (#9): pausing off (the phone layout, a page past the cap): the rows were resumed; none is kept.
        rowOfEl.clear()
        pausedRows.clear()
      },
      { flush: 'post', immediate: true }
    )
  })
  // Triage 2: the page has completed its rows: those reported out of view pause now (a row not reported yet pauses or
  // stays live with its first report).
  watch(held, (on) => {
    if (on || !pauseObserver) return
    outOfView.forEach(pauseRow)
  }, { flush: 'post' })
  onUnmounted(() => {
    alive = false
    stopGrow()
    stopPausing(false)
  })

  /**
   * Whether the table draws every row of its page now: it windows none, or it has grown to them all (no spacer left).
   * Round 20 phase 2 (the flip fix's review, finding 1): a page that left its page mode for a bounded region goes back
   * once the region draws every row and they fit (AccountsView's measureFit). A grown table can end the growth at the
   * height and width it had (rows of the estimated height in place of the spacer), so no ResizeObserver tells the page:
   * this does, after the render that drew the last rows.
   */
  const allDrawn = ref(true)
  const syncAllDrawn = () => {
    const count = sortedData.value?.length ?? 0
    const next = !shouldVirtualize.value || (growCap.value > 0 && !!drawn && drawn.lo <= 0 && drawn.hi >= count - 1)
    if (allDrawn.value !== next) allDrawn.value = next
  }
  onMounted(syncAllDrawn)

  return {
    growCap,
    pauseRows,
    extractor,
    seeRow,
    /**
     * The table's records changed (its row keys, before the render): a new page, filter or order draws its window alone
     * again (drawing a whole new page at once would be the long task the window exists to avoid), then grows; a refresh
     * that keeps most rows keeps what is drawn.
     */
    keysChanged(current: readonly unknown[], previous: readonly unknown[]) {
      if (!growCap.value || !shouldVirtualize.value) return
      const before = new Set(previous)
      let added = 0
      for (const key of current) if (!before.has(key)) added++
      if (added > NEW_RESULT_KEYS) {
        // Review 4 (#11): a slice of the result before is cancelled, its timing with it.
        stopGrow()
        drawn = null
        growTick.value++
      }
    },
    allDrawn,
    /** The rows were rendered (after the patch): rows that left are forgotten, and the growth goes on. */
    rowsRendered() {
      syncAllDrawn()
      if (!growCap.value) return
      forgetGoneRows()
      if (shouldVirtualize.value) scheduleGrow()
    },
    /** For tests and probes: how many rows are drawn, and whether any row is paused. */
    state: () => ({ drawn: drawn ? drawn.hi - drawn.lo + 1 : 0, paused: pausedRows.size, observed: rowOfEl.size, frozen })
  }
}

export type RowGrowth = ReturnType<typeof useRowGrowth>
