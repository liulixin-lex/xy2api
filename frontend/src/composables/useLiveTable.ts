/**
 * Live table engine: one store per resource for the tables that refresh in place (accounts, groups, users, usage).
 *
 * - Records are kept by id, the current page as an id list (`ids`); `rows` joins the two. Ids compare by their string
 *   form, so `12` and `'12'` are the same row. Usage records must use `source:id` as their id (`usage:12`,
 *   `unbilled:12`): the two id sequences overlap.
 * - A row object stays the same across refreshes and only fields whose value changed are assigned (arrays and objects
 *   compared by value; JSON data only). Whatever reads only unchanged fields is not re-run; a DataTable row re-renders
 *   as a whole when any field its slots read changes. No answer changes a row's id, not even its type.
 * - Rows from reload(), the membership check, sources marked `complete` and mergeRows(…, { complete: true }) are whole
 *   rows: a field the previous whole row of that record carried and this one leaves out is removed (the backend omits
 *   empty fields); a field under edit goes once the edit is over. Fields only other sources write are kept.
 * - A partial source (not `complete`) sets the fields it carries and nothing else, so it must answer every requested
 *   id with every field it is responsible for, empty values given explicitly (0, null, []): a field it leaves out is
 *   never cleared, and a count the backend omits once it drops to 0 would keep showing its last value. Fill the
 *   defaults in its fetch function (as the accounts page does with buildDefaultTodayStats).
 * - reload() is the active load (page, filter, sort, manual refresh): it replaces the id list and never clears the rows
 *   on screen (`transitioning` meanwhile); stale answers are dropped. Round 19: reload({ revalidate: true }) re-reads
 *   the query whose rows are on screen (a manual refresh, stale-while-revalidate): `loading` holds but the rows are
 *   not dimmed, unless a page, filter or sort change has not landed yet; the engine's own retries do the same. A failed load turns `status` to 'stale' and is
 *   retried on the back-off beat; the caller of reload() also gets the error. After every load that succeeds (the
 *   engine's own retries and catch-ups too) the partial sources and the page tasks run at once, so new rows and the
 *   stats cards do not wait a whole beat. Round 19 fix pass (A4): an automatic load (a retry, a catch-up) that lands
 *   while the tab is hidden or offline starts nothing more there; its follow-ups run once the page is back.
 * - Sources refresh the rows of the current page on their own beat without changing membership or order; tasks are
 *   page-level jobs on the same scheduler (they run with no rows too). refresh(name) runs one of them now. The
 *   membership check (default every 30 s) counts the change (`pending`: the rows that appeared, or with none the
 *   rows that went; a new row that pushes one off the page is one change) and dims gone rows in place;
 *   applyPending() takes them in. With `tail` (usage records) the page follows the server's order while
 *   `tail.enabled()` holds; otherwise new rows are only counted (`pendingMore` once a full page is waiting: "N+").
 *   `membershipActive()` turning false holds the membership check alone (the list is out of view, as on the usage
 *   page's other tabs; sources and tasks go on); turning true again runs it at once.
 * - Beats run on the page's refresh scheduler (useRefreshScheduler, round 19: one timer per page): each starts its
 *   pause after its request ends, so a source never overlaps itself. They skip while an active load runs, stop while
 *   the tab is hidden, offline or paused, catch up on visible / online / resume (unless they ran within their own
 *   beat; several due beats a few frames apart), back off 3, 6, 12, 30 s (+ jitter, ≥ Retry-After) after failures,
 *   wait for the next load after a deterministic 4xx, and abort on dispose. A failed active load keeps its back-off
 *   and Retry-After the same way through a hide and show (round 19 fix pass, A2); `checkFailed` says the last
 *   membership check failed (the rows on screen are the last read that worked). `intervalMs: 0` makes a source or task
 *   load-only: it runs after each successful active load and on refresh(name), never on a timer or a catch-up, and
 *   after a failure it is still retried on the back-off beat until it succeeds.
 * - Round 19 (R7): the runs that follow a successful active load (partial sources, page tasks) belong to that load:
 *   they go ahead while paused, so a manual refresh or a new filter with auto refresh off updates every part of the
 *   page, not only the rows. Round 19: an answer from a beat waits while the user scrolls and is written once the
 *   scroll stops (≤ 1 s); active loads and refreshes write at once.
 * - Round 19 (R19): a whole row from a request sent before the last whole row written for that record is dropped (two
 *   whole-row sources, the row beat and the membership check, answering out of order never put older values back).
 * - edit() writes a value at once and locks the field: no background answer writes it, nor any answer to a request
 *   sent before the edit settled. The latest edit's answer is written when it succeeds; an older edit's answer never
 *   is. When the latest edit fails the field returns to the value the server last confirmed (if it still shows the
 *   optimistic value), and the error goes back to the caller.
 * - Order changes only through active loads and sortBy(compare): the comparator stays in force for every later active
 *   load until sortBy(null), and each source that runs right after a load re-sorts the page once when its values land
 *   (the comparator may read them), unless that run starts more than 10 s after the load. Other updates never
 *   re-order. A comparator that throws leaves the server's order (and logs the error in development builds).
 *   remove(id) takes a row off at once; answers to requests sent before it do not bring the row back.
 *
 *   const table = useLiveTable<Account>({
 *     getId: (row) => row.id,
 *     fetchPage: (signal) => listPage(signal),
 *     sources: [{ name: 'rows', intervalMs: 3000, complete: true, fetch: (ids, signal) => rowsById(ids, signal) }]
 *   })
 *   await table.reload()   // first load and every page / filter / sort change
 *   <DataTable :data="table.rows.value" :loading="table.loading.value" />
 */
import { computed, onScopeDispose, reactive, ref, shallowReactive, shallowRef, toRaw, watch, type ComputedRef, type Ref } from 'vue'
import {
  IDLE, backoffMs, beatMs, clock, isAbortError, isDeterministicFailure, isNetworkFailure, isScrolling, useRefreshScheduler,
  type RefreshJob, type RunContext, type WakeReason
} from './useRefreshScheduler'

export type LiveRowId = string | number
export type LiveStatus = 'live' | 'paused' | 'stale'
/** Field values by row id: a Map, an array of [id, values] pairs, or an object keyed by id. */
export type LivePatches<T> = Iterable<readonly [LiveRowId, Partial<T>]> | Record<string, Partial<T>>

export interface LivePage<T> {
  items: T[]
  total: number
}

/**
 * Values for the rows of the current page from another endpoint. A partial source (not `complete`) must answer every
 * requested id with every field it is responsible for, empty values given explicitly (0, null, []): leaving a field
 * out never clears it. Fill the defaults in `fetch`.
 */
export interface LiveSource<T> {
  /** For refresh(name). */
  name?: string
  /**
   * Pause between the end of one request and the next one, in ms. 0 makes the source load-only: it runs after each
   * successful active load and on refresh(name), with no beat of its own (failures are still retried). A value that
   * is not a positive finite number counts as 0; values above setTimeout's limit (about 24.8 days) are capped.
   */
  intervalMs: number
  /** Every answer is a whole row: fields it leaves out are removed from the record. */
  complete?: boolean
  /** Fresh values for rows of the current page. Entries for rows not on the page are ignored. */
  fetch: (ids: LiveRowId[], signal: AbortSignal) => Promise<LivePatches<T>>
  /** Called once this run's answer is written (not for an aborted run): what the page keeps beside the rows. */
  applied?: () => void
}

/**
 * A page-level job on the same beat machinery (for example the stats cards); it writes its own state. Once `signal`
 * aborts (an active load started: the filter may have changed) the job must drop its answer instead of writing it,
 * or the cards show the old filter's numbers until the next run.
 */
export interface LiveTask {
  name?: string
  /** As for sources: 0 runs the task only after each successful active load and on refresh(name). */
  intervalMs: number
  /**
   * `ctx.settled()` resolves once the answer may be written (an automatic run waits for a scroll to stop, ≤ 1 s). IDLE:
   * the run asked nothing (held back); it neither clears a failure nor counts as a success.
   */
  run: (signal: AbortSignal, ctx: RunContext) => Promise<void | typeof IDLE>
}

export interface LiveTableOptions<T extends object> {
  getId: (row: T) => LiveRowId
  /** The current page for the current filter and sort; used by reload() and the membership check. */
  fetchPage: (signal: AbortSignal) => Promise<LivePage<T>>
  sources?: LiveSource<T>[]
  tasks?: LiveTask[]
  /** Membership check beat in ms; 0 (or anything that is not a positive finite number) turns it off. Default 30 s. */
  membershipIntervalMs?: number
  /** Reactive: the membership check sends nothing while this is false and runs at once when it turns true again. */
  membershipActive?: () => boolean
  /** A row on the page that no longer matches the filter is dimmed in place. */
  matches?: (row: T) => boolean
  /** Log mode: follow the server's page while `enabled()` holds (page 1, newest first, scrolled to top). */
  tail?: { enabled: () => boolean; pageSize: () => number }
  /**
   * Each record reactive by its top-level fields only (shallowReactive), for read-only rows whose nested values (a
   * row's user, group, account) are only ever replaced whole, as every update here does: a page of rows then renders
   * without a proxy for every nested object it reads (round 11, G4: the usage records). Off: deeply reactive records.
   */
  shallowRows?: boolean
}

export interface ReloadOptions {
  /**
   * Round 19: the same query as the rows on screen (a manual refresh): they stay undimmed while it loads (stale while
   * revalidate). Ignored while an earlier page, filter or sort change has not landed: those rows are still dimmed.
   */
  revalidate?: boolean
}

export interface LiveTable<T extends object> {
  rows: ComputedRef<T[]>
  ids: Readonly<Ref<readonly LiveRowId[]>>
  total: Readonly<Ref<number>>
  /** An active load is in flight. */
  loading: Readonly<Ref<boolean>>
  /** An active load for another page, filter or sort is in flight while rows are shown: dim them, keep them. */
  transitioning: ComputedRef<boolean>
  status: ComputedRef<LiveStatus>
  /**
   * Round 19: the last active load failed and is owed (retried on its back-off). The page's tasks still run on their
   * beat meanwhile; one that only makes sense for the loaded query (the usage stats) can wait for it.
   */
  loadFailed: Readonly<Ref<boolean>>
  /**
   * Round 19 fix pass (A7): the last membership check failed (until a check or a load succeeds): the rows on screen are
   * the last read that worked. With `loadFailed`, what a list's own "refresh failed" line reads.
   */
  checkFailed: Readonly<Ref<boolean>>
  /** Rows that appeared or went since the last active load (in log mode: new rows not shown). */
  pending: Readonly<Ref<number>>
  /** A full page of new rows is waiting in log mode; show `pending` as "N+". */
  pendingMore: Readonly<Ref<boolean>>
  record: (id: LiveRowId) => T | undefined
  isDimmed: (id: LiveRowId) => boolean
  reload: (options?: ReloadOptions) => Promise<void>
  applyPending: () => Promise<void>
  pause: () => void
  resume: () => void
  /**
   * Runs the named sources and tasks now, paused or not, and resolves when their answer is in. Before the first load
   * or during an active load it is remembered and runs as soon as that load ends; the promise then resolves at once.
   * reload() needs no refresh() after it: partial sources, load-only sources and page tasks run once on their own
   * after every successful load.
   */
  refresh: (name: string) => Promise<void>
  /**
   * Re-orders the current page now (a local sort the user asked for) and every later active load the same way, until
   * sortBy(null) restores the server's order. Each source that runs right after a load re-sorts the page once when its
   * values land, unless that run starts more than 10 s after the load (it was held back); updates never re-order. The
   * comparator must tolerate rows whose partial fields have not arrived yet (right after a page change they are
   * missing); if it throws, the page keeps the server's order and development builds log the error.
   */
  sortBy: (compare: ((a: T, b: T) => number) | null) => void
  /** Takes a row off the page at once (after a delete). */
  remove: (id: LiveRowId) => void
  /** Merges values from an action's answer; `complete` treats each value as a whole row. Locked fields are kept. */
  mergeRows: (patches: LivePatches<T>, options?: { complete?: boolean }) => void
  edit: <K extends keyof T & string>(id: LiveRowId, field: K, value: T[K], commit: () => Promise<Partial<T> | void>) => Promise<Partial<T> | void>
}

const DEFAULT_MEMBERSHIP_MS = 30_000
/** A source run that starts this long after its load no longer re-sorts the page (it was held back: paused, hidden, retrying). */
const RESORT_WINDOW_MS = 10_000

const keyOf = (id: LiveRowId) => String(id)
const hasOwn = (target: object, key: string) => Object.prototype.hasOwnProperty.call(target, key)

/** Value equality for JSON data (primitives, arrays, plain objects); Dates compare by time, other objects by identity. */
export function sameValue(a: unknown, b: unknown): boolean {
  // Round 19: most fields on a revalidated usage page are equal scalars.
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const x = toRaw(a)
  const y = toRaw(b)
  if (x === y) return true
  if (x instanceof Date || y instanceof Date) return x instanceof Date && y instanceof Date && x.getTime() === y.getTime()
  if (Array.isArray(x) || Array.isArray(y)) {
    return Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((item, i) => sameValue(item, y[i]))
  }
  const plain = (v: object) => [Object.prototype, null].includes(Object.getPrototypeOf(v))
  if (!plain(x) || !plain(y)) return false
  const left = x as Record<string, unknown>
  const right = y as Record<string, unknown>
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => hasOwn(right, key) && sameValue(left[key], right[key]))
}

function entriesOf<T>(patches: LivePatches<T>): Iterable<readonly [LiveRowId, Partial<T>]> {
  return Symbol.iterator in patches ? (patches as Iterable<readonly [LiveRowId, Partial<T>]>) : Object.entries(patches)
}

/** A source, task or the membership check: its job on the page's scheduler and what the engine keeps about it. */
interface Beat {
  name?: string
  job: RefreshJob
  /** Runs right after every successful active load: partial and load-only sources, page tasks. */
  followsLoad: boolean
  /** The next run is the one right after an active load: a source re-sorts the page once its values land. */
  afterLoad: boolean
}

/** Edits of one field. A session lasts while edits are in flight; the latest one decides the outcome. */
interface FieldGuard {
  session: number
  /** Stamp of the latest edit; null when no edit is in flight. */
  lock: number | null
  /** Answers to requests stamped up to this may not write the field. */
  writableAfter: number
  /** The value the server last confirmed: the rollback target. */
  base: unknown
  /** The value the latest edit wrote. */
  value: unknown
  inflight: number
  failed: boolean
}

export function useLiveTable<T extends object>(options: LiveTableOptions<T>): LiveTable<T> {
  const { getId } = options
  const records = shallowReactive(new Map<string, T>())
  const ids = shallowRef<readonly LiveRowId[]>([])
  const total = ref(0)
  const loading = ref(false)
  const pending = ref(0)
  const pendingMore = ref(false)
  /** New rows the last membership check found (not in log mode). */
  let addedCount = 0
  /** The change to announce: the new rows, or with none the rows that went. */
  const countPending = () => { pending.value = addedCount > 0 ? addedCount : gone.size }
  const gone = shallowReactive(new Set<string>())
  const loadFailed = ref(false)
  const checkFailed = ref(false)

  // ---- The page's scheduler: beats wait for the first load and for every active load (which drives them after) ----
  let started = false
  let disposed = false
  const scheduler = useRefreshScheduler({ holds: () => !started || loading.value, onWake: (reason) => catchUp(reason) })
  const { paused, hidden, offline, failing } = scheduler
  const running = () => started && scheduler.running()

  const rows = computed(() => ids.value.flatMap((id) => records.get(keyOf(id)) ?? []))
  // Round 19: a revalidating load (the query on screen read again) leaves the rows undimmed. `showsCurrentQuery`: no
  // page, filter or sort change since the last load that landed, so the rows on screen answer what fetchPage asks now.
  let showsCurrentQuery = false
  const revalidating = ref(false)
  const transitioning = computed(() => loading.value && !revalidating.value && ids.value.length > 0)
  const status = computed<LiveStatus>(() =>
    paused.value || hidden.value ? 'paused' : failing.value || loadFailed.value ? 'stale' : 'live')

  // ---- Records and edit guards ----
  // Every request and every edit takes a stamp; a field ignores answers to requests stamped up to its writableAfter.
  let stamp = 0
  const guards = new Map<string, Map<string, FieldGuard>>()
  /** The fields the last whole row of each record carried: only these can go missing from the next one. */
  const wholeFields = new Map<string, Set<string>>()
  /** The stamp of the request whose whole row each record took last: an older whole row is never written over it (R19). */
  const wholeAt = new Map<string, number>()
  /** Rows taken off by remove(), with the stamp of that moment: answers to requests sent before it may still carry them. */
  const removed = new Map<string, number>()
  /** The order of the page as the server sent it, for sortBy(null). */
  let served: LiveRowId[] = []
  let order: ((a: T, b: T) => number) | null = null

  function guardOf(key: string, field: string) {
    let byField = guards.get(key)
    if (!byField) guards.set(key, (byField = new Map()))
    let guard = byField.get(field)
    if (!guard) byField.set(field, (guard = { session: 0, lock: null, writableAfter: 0, base: undefined, value: undefined, inflight: 0, failed: false }))
    return guard
  }
  function writable(key: string, field: string, requestedAt: number) {
    const guard = guards.get(key)?.get(field)
    return !guard || (guard.lock === null && requestedAt > guard.writableAfter)
  }
  function assign(row: T, field: string, value: unknown) {
    const target = row as Record<string, unknown>
    if (!sameValue(target[field], value)) target[field] = value
  }
  function applyRow(key: string, values: Partial<T>, requestedAt: number, complete: boolean) {
    const row = records.get(key) as Record<string, unknown> | undefined
    if (!row) return
    if (complete) {
      // Round 19 (R19): two whole-row sources may answer out of order; the newer request's row stays.
      if (requestedAt < (wholeAt.get(key) ?? 0)) return
      wholeAt.set(key, requestedAt)
    }
    const raw = toRaw(row)
    // Shallow records expose these same field values. Comparing the raw fields avoids a proxy read per key.
    const current = options.shallowRows ? raw : row
    const id = getId(raw as T)
    // A write that would change the row's id (even only its type: 12 → '12') is skipped, so its key never changes.
    const keepsId = (field: string, value: unknown) => Object.is(getId({ ...raw, [field]: value } as T), id)
    const incoming = values as Record<string, unknown>
    const fields = Object.keys(incoming)
    for (const field of fields) {
      const value = incoming[field]
      if (writable(key, field, requestedAt) && !sameValue(current[field], value) && keepsId(field, value)) {
        row[field] = value
      }
    }
    if (!complete) return
    // The same columns usually return on every beat. Keep the previous field set until a key comes or goes.
    const previous = wholeFields.get(key)
    if (previous?.size === fields.length && fields.every(field => previous.has(field))) return
    const carried = new Set(fields)
    for (const field of previous ?? []) {
      if (carried.has(field)) continue
      // A field under edit stays; it goes with the first whole row after the edit that still leaves it out.
      if (!writable(key, field, requestedAt)) carried.add(field)
      else if (keepsId(field, undefined)) delete row[field]
    }
    wholeFields.set(key, carried)
  }
  function applyPatches(patches: LivePatches<T>, requestedAt: number, complete: boolean) {
    for (const [id, values] of entriesOf(patches)) applyRow(keyOf(id), values, requestedAt, complete)
  }
  function upsert(row: T, requestedAt: number) {
    const key = keyOf(getId(row))
    if (records.has(key)) applyRow(key, row, requestedAt, true)
    else {
      records.set(key, (options.shallowRows ? shallowReactive({ ...row }) : reactive({ ...row })) as T)
      wholeFields.set(key, new Set(Object.keys(row)))
      wholeAt.set(key, requestedAt)
    }
  }
  /** Drops the rows remove() took off after this request was sent; forgets removals no later answer can carry. */
  function withoutRemoved(items: T[], requestedAt: number) {
    const kept = items.filter((row) => !((removed.get(keyOf(getId(row))) ?? 0) > requestedAt))
    for (const [key, at] of removed) if (at < requestedAt) removed.delete(key)
    return kept
  }
  /** The list sorted by the comparator; the list as it is when there is none or it throws. */
  const ordered = (list: LiveRowId[]) => {
    const compare = order
    if (!compare) return list
    try {
      return [...list].sort((a, b) => compare(records.get(keyOf(a))!, records.get(keyOf(b))!))
    } catch (error) {
      if (import.meta.env.DEV) console.error('[useLiveTable] the comparator threw; the page keeps the server order', error)
      return list
    }
  }
  /** The rows on the page in the server's order. */
  const servedOnPage = () => {
    const shown = new Set(ids.value.map(keyOf))
    return served.filter((id) => shown.has(keyOf(id)))
  }
  /** Shows these ids in this order; records, guards and dim marks of ids off the page go. */
  function show(next: LiveRowId[]) {
    const keep = new Set(next.map(keyOf))
    for (const key of [...records.keys()]) if (!keep.has(key)) records.delete(key)
    for (const key of [...guards.keys()]) if (!keep.has(key)) guards.delete(key)
    for (const key of [...wholeFields.keys()]) if (!keep.has(key)) wholeFields.delete(key)
    for (const key of [...wholeAt.keys()]) if (!keep.has(key)) wholeAt.delete(key)
    for (const key of [...gone]) if (!keep.has(key)) gone.delete(key)
    const current = ids.value
    if (current.length !== next.length || current.some((id, i) => keyOf(id) !== keyOf(next[i]))) ids.value = next
  }
  /** An automatic answer waits while the user scrolls (≤ 1 s); false when its run was aborted meanwhile. */
  async function settled(signal: AbortSignal, ctx: RunContext) {
    if (ctx.auto && isScrolling()) await ctx.settled()
    return !signal.aborted
  }

  // ---- Beats ----
  const beats: Beat[] = []

  /**
   * The follow-ups of an automatic load that landed while the tab was hidden or offline: they wait for the page to be
   * back (round 19 fix pass, A4), then run once.
   */
  let followUpsHeld = false
  /** After an active load: run what asked to run (after a success: partial sources and tasks), schedule the rest. */
  function resumeBeats(succeeded: boolean, automatic: boolean) {
    // A load the user asked for completes in full wherever it lands; the engine's own (a retry, a catch-up) asks
    // nothing more while the page is away.
    const hold = succeeded && automatic && (hidden.value || offline.value)
    if (hold) followUpsHeld = true
    for (const beat of beats) {
      const job = beat.job
      if (succeeded) {
        // A deterministic failure waited for this load; the query may have changed.
        job.parked = false
        // Round 19: the load read what the membership check and the whole-row sources read; it counts as their run, so
        // a resume or a catch-up within their beat asks nothing again.
        if (!beat.followsLoad) job.endedAt = clock()
        // The runs after a load belong to it (R7): they go ahead while paused, and write at once.
        if (beat.followsLoad) {
          job.again = true
          if (!hold) job.forced = true
          beat.afterLoad = true
        }
      }
      if (job.again) scheduler.drive(job)
      else if (running()) scheduler.schedule(job, scheduler.delayOf(job))
    }
  }
  /**
   * Visible, online or resumed. A failed load is retried if its retry came due while the page was away (its timer then
   * asked nothing), or at once when the network is back after a load that failed for want of it; one whose back-off or
   * Retry-After is still running waits for it, a deterministic 4xx for the next load (round 19 fix pass, A2). Beats that
   * ran within their beat just wait.
   */
  function catchUp(reason?: WakeReason) {
    if (!started || disposed || hidden.value || offline.value) return
    if (followUpsHeld && !loading.value) {
      followUpsHeld = false
      // Paused, they still belong to their load (R7); live, the scheduler's catch-up below runs them a few frames apart.
      if (paused.value) {
        for (const beat of beats) {
          if (!beat.followsLoad || !beat.job.again) continue
          beat.job.forced = true
          scheduler.drive(beat.job)
        }
      }
    }
    if (!running()) return
    if (owed) {
      const due = !loadParked && (retryTimer === null || (reason === 'online' && loadNetError))
      if (due) {
        if (!loading.value) void load(false, true)
        return
      }
    }
    if (loading.value) return // its end reschedules every beat
    scheduler.catchUp()
  }
  const addBeat = (name: string | undefined, intervalMs: number, followsLoad: boolean, run: (signal: AbortSignal, afterLoad: boolean, ctx: RunContext) => Promise<void | typeof IDLE>) => {
    const beat: Beat = { name, followsLoad: followsLoad || beatMs(intervalMs) === 0, afterLoad: false, job: null as unknown as RefreshJob }
    beat.job = scheduler.add({
      name,
      intervalMs,
      run: async (signal, ctx) => {
        // The re-sort belongs to its load: a run held back for long does not re-order the page out of the blue.
        if (beat.afterLoad && clock() - loadedAt > RESORT_WINDOW_MS) beat.afterLoad = false
        const afterLoad = beat.afterLoad
        const outcome = await run(signal, afterLoad, ctx)
        // Aborted or failed, the run that brings the values after a load is still owed (refresh, retry).
        if (!signal.aborted && afterLoad) beat.afterLoad = false
        return outcome
      }
    })
    beats.push(beat)
  }

  let generation = 0
  /** When the last active load succeeded (the scheduler's clock). */
  let loadedAt = 0
  let active: AbortController | null = null
  /** The last active load failed; it is retried on the back-off beat. */
  let owed = false
  /** That failure was a deterministic 4xx (no timer or catch-up retries it), or had no answer at all. */
  let loadParked = false
  let loadNetError = false
  let loadFailures = 0
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  const clearRetry = () => {
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
  }

  for (const source of options.sources ?? []) {
    const complete = source.complete === true
    addBeat(source.name, source.intervalMs, !complete, async (signal, afterLoad, ctx) => {
      if (!ids.value.length) return
      const requestedAt = ++stamp
      const patches = await source.fetch([...ids.value], signal)
      // An active load or refresh(name) aborts the run; an answer that ignores the signal is still dropped.
      if (signal.aborted || !(await settled(signal, ctx))) return
      applyPatches(patches, requestedAt, complete)
      // The load sorted the page before these values were in; it is still that one sort the user asked for.
      if (afterLoad && order) show(ordered(servedOnPage()))
      source.applied?.()
    })
  }
  for (const task of options.tasks ?? []) addBeat(task.name, task.intervalMs, true, (signal, _afterLoad, ctx) => task.run(signal, ctx))

  const membershipMs = beatMs(options.membershipIntervalMs ?? DEFAULT_MEMBERSHIP_MS)
  if (membershipMs > 0) {
    addBeat(undefined, membershipMs, false, async (signal, _afterLoad, ctx) => {
      // The page on screen is not the current query while a failed load is owed; its retry settles membership.
      if (owed) return
      if (options.membershipActive?.() === false) return IDLE
      const requestedAt = ++stamp
      let page: LivePage<T>
      try {
        page = await options.fetchPage(signal)
      } catch (error) {
        if (!signal.aborted && !isAbortError(error)) checkFailed.value = true
        throw error
      }
      if (signal.aborted || !(await settled(signal, ctx))) return
      checkFailed.value = false
      const items = withoutRemoved(page.items, requestedAt)
      total.value = page.total - (page.items.length - items.length)
      const shown = new Set(ids.value.map(keyOf))
      const newRows: T[] = []
      for (const row of items) {
        const key = keyOf(getId(row))
        if (shown.has(key)) applyRow(key, row, requestedAt, true)
        else newRows.push(row)
      }
      if (options.tail) {
        const size = options.tail.pageSize()
        if (options.tail.enabled()) {
          for (const row of newRows) upsert(row, requestedAt)
          served = items.map(getId).slice(0, size)
          show(served)
          pending.value = 0
          pendingMore.value = false
        } else {
          pending.value = newRows.length
          pendingMore.value = newRows.length >= size
        }
        return
      }
      const fresh = new Set(items.map((row) => keyOf(getId(row))))
      gone.clear()
      for (const id of ids.value) if (!fresh.has(keyOf(id))) gone.add(keyOf(id))
      addedCount = newRows.length
      countPending()
    })
    const membership = beats[beats.length - 1].job
    if (options.membershipActive) {
      watch(options.membershipActive, (active) => {
        if (active) scheduler.want(membership)
      })
    }
  }

  // ---- Active load ----
  async function load(fromCaller: boolean, revalidate = false) {
    // Leaving the page ends its work (R21): a load asked for afterwards (a deferred click) sends nothing.
    if (disposed) return
    const at = ++generation
    active?.abort()
    clearRetry()
    const controller = new AbortController()
    active = controller
    const requestedAt = ++stamp
    // Answers still on their way were asked for the previous page.
    for (const beat of beats) scheduler.abort(beat.job)
    // This load's end runs (or holds) the follow-ups again.
    followUpsHeld = false
    started = true
    if (!revalidate) showsCurrentQuery = false
    revalidating.value = revalidate && showsCurrentQuery
    loading.value = true
    let succeeded = false
    let failure: unknown = null
    try {
      const page = await options.fetchPage(controller.signal)
      if (at !== generation) return
      const items = withoutRemoved(page.items, requestedAt)
      for (const row of items) upsert(row, requestedAt)
      served = items.map(getId)
      show(ordered(served))
      total.value = page.total - (page.items.length - items.length)
      pending.value = 0
      pendingMore.value = false
      addedCount = 0
      gone.clear()
      owed = false
      loadParked = loadNetError = false
      loadFailures = 0
      loadFailed.value = false
      checkFailed.value = false
      loadedAt = clock()
      showsCurrentQuery = true
      succeeded = true
    } catch (error) {
      if (at !== generation || controller.signal.aborted || isAbortError(error)) return
      owed = true
      loadParked = isDeterministicFailure(error)
      loadNetError = isNetworkFailure(error)
      loadFailures++
      loadFailed.value = true
      failure = error
    } finally {
      if (at === generation && !disposed) {
        loading.value = false
        revalidating.value = false
        active = null
        // A deterministic 4xx is not retried on a timer or a catch-up: the next load retries it.
        if (owed && !loadParked) {
          retryTimer = setTimeout(() => {
            retryTimer = null
            if (running() && !loading.value) void load(false, true)
          }, backoffMs(loadFailures, (failure as { retryAfterMs?: number } | null)?.retryAfterMs ?? 0))
        }
        resumeBeats(succeeded, !fromCaller)
      }
    }
    if (failure && fromCaller) throw failure
  }

  // ---- Edits ----
  async function edit<K extends keyof T & string>(id: LiveRowId, field: K, value: T[K], commit: () => Promise<Partial<T> | void>) {
    const key = keyOf(id)
    const guard = guardOf(key, field)
    const mine = ++stamp
    const row = records.get(key)
    if (guard.lock === null) Object.assign(guard, { session: mine, base: row?.[field], inflight: 0, failed: false })
    const session = guard.session
    Object.assign(guard, { lock: mine, writableAfter: mine, value, failed: false })
    guard.inflight++
    if (row) assign(row, field, value)
    // The session is over when it settled or the row left the page (its guards went with it).
    const live = () => guard.session === session && guard.lock !== null && guards.get(key)?.get(field) === guard
    try {
      const result = await commit()
      if (live()) {
        guard.inflight--
        if (guard.lock === mine) settle(key, field, guard, result)
        else {
          // An older edit landed while a newer one is on its way: the server holds this value until then.
          guard.base = result && hasOwn(result, field) ? result[field] : value
          if (guard.failed && guard.inflight === 0) settle(key, field, guard)
        }
      }
      return result
    } catch (error) {
      if (live()) {
        guard.inflight--
        if (guard.lock === mine) guard.failed = true
        if (guard.failed && guard.inflight === 0) settle(key, field, guard)
      }
      throw error
    }
  }
  /** Ends an edit session: unlocks, then writes the latest edit's answer or rolls back to the confirmed value. */
  function settle(key: string, field: string, guard: FieldGuard, result?: Partial<T> | void) {
    guard.lock = null
    guard.writableAfter = ++stamp
    const row = records.get(key) as Record<string, unknown> | undefined
    if (!row) return
    if (guard.failed) {
      if (sameValue(row[field], guard.value)) row[field] = guard.base
    } else if (result) applyRow(key, result, ++stamp, false)
  }

  // ---- Page actions ----
  function remove(id: LiveRowId) {
    const key = keyOf(id)
    removed.set(key, ++stamp)
    const next = ids.value.filter((x) => keyOf(x) !== key)
    // A row the membership check found gone is already out of the server's total.
    const wasGone = gone.delete(key)
    if (wasGone) countPending()
    if (next.length !== ids.value.length) {
      ids.value = next
      if (!wasGone) total.value = Math.max(0, total.value - 1)
    }
    records.delete(key)
    guards.delete(key)
    wholeFields.delete(key)
    wholeAt.delete(key)
  }
  function sortBy(compare: ((a: T, b: T) => number) | null) {
    order = compare
    show(ordered(servedOnPage()))
  }
  async function refresh(name: string) {
    await Promise.all(beats.filter((beat) => beat.name === name).map(async ({ job }) => {
      // An answer already on its way predates the change that asked for this refresh; its end starts the new run.
      job.controller?.abort()
      const out = job.inflight
      scheduler.want(job, true)
      if (!started || loading.value) return // remembered: runs when the load ends
      if (out) await out
      if (job.inflight) await job.inflight
    }))
  }
  function mergeRows(patches: LivePatches<T>, mergeOptions: { complete?: boolean } = {}) {
    applyPatches(patches, ++stamp, mergeOptions.complete === true)
  }

  onScopeDispose(() => {
    disposed = true
    generation++
    active?.abort()
    clearRetry()
    // The scheduler stops with the scope too (its timer, its runs in flight).
  })

  const record = (id: LiveRowId) => records.get(keyOf(id))
  const isDimmed = (id: LiveRowId) => {
    const key = keyOf(id)
    if (gone.has(key)) return true
    const row = records.get(key)
    return !!row && !!options.matches && !options.matches(row)
  }

  return {
    rows,
    ids,
    total,
    loading,
    transitioning,
    status,
    loadFailed,
    checkFailed,
    pending,
    pendingMore,
    record,
    isDimmed,
    reload: (options?: ReloadOptions) => load(true, options?.revalidate === true),
    applyPending: () => load(true),
    pause: scheduler.pause,
    resume: scheduler.resume,
    refresh,
    sortBy,
    remove,
    mergeRows,
    edit
  }
}
