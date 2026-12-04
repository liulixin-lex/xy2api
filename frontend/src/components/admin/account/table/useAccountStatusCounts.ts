/**
 * The status strip's counts (prototype accounts §状态条, wiring doc 三·2): for each of the list's own statuses, the
 * list's total under the same other filters (one lite request with page_size=1 each), and the site-wide overload count
 * from the dashboard stats, which has no list filter of its own and is shown apart, read only.
 *
 * - The status filter is left out of the per-status queries: a segment always counts its own status, so choosing one
 *   does not empty the others.
 * - "disabled" is an account status the backend keeps apart from "inactive"; it gets its own count and shows only when
 *   it has accounts or is the filter.
 * - New filters (another key: the filters a count is asked with) clear the old counts at once and read under the new
 *   ones right away, whether auto refresh is on or not: a paused page never shows another filter's numbers. The read
 *   the live table then asks for after its load is that same read (it waits for it, it does not send another).
 * - Then the counts are a task of the page's live table (`task`): after every load (a sort; a page turn under the same
 *   filters within the beat reads nothing), then on the list total's beat (30 s, the stats' beat: one read is eight
 *   requests) while the page is live and its tab visible. Auto refresh and the tab only hold that beat. A manual
 *   refresh and a successful write read at once (`refresh`). They never follow the rows' 3 s beat.
 * - Only while the strip is on screen (`visible`) and the tab is visible: a read due while either is away is owed, and
 *   made once both are back.
 * - A newer run aborts an older one, and an answer for filters that are no longer current is dropped. A failed status
 *   count keeps its previous value; a failed overload read (no dashboard access) shows "—".
 * - Round 19: counts equal to the ones on screen keep their object (the strip does not re-render); the overload read is
 *   one at a time (a manual refresh and the run after its load share it) and leaving the page aborts it. The strip
 *   still costs eight list counts and the dashboard stats per read: one request per beat needs a counts endpoint.
 * - One more count without any status, `all`: "All" while a status is the filter (the list's own total is then that
 *   status's), so "All" never reads as one of the segments.
 */
import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { adminAPI } from '@/api/admin'
import { sameValue, type LiveTask } from '@/composables/useLiveTable'
import type { AccountListFilters } from './accountFilters'

export const STRIP_STATUSES = ['active', 'error', 'rate_limited', 'temp_unschedulable', 'unschedulable', 'inactive', 'disabled'] as const
export type StripStatus = (typeof STRIP_STATUSES)[number]
export type StatusCounts = Record<StripStatus, number | null>

/** The list total's own beat (the live table's membership check): the strip's counts are totals too. */
export const COUNTS_BEAT_MS = 30_000

const emptyCounts = (): StatusCounts => Object.fromEntries(STRIP_STATUSES.map((status) => [status, null])) as StatusCounts

/** The filters a count is asked with: every list filter but the status. */
export function countFilters(filters: AccountListFilters): AccountListFilters {
  const { status: _status, ...rest } = filters
  return Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined && value !== '')) as AccountListFilters
}

export interface StatusCountsOptions {
  filters: () => AccountListFilters
  /** The overload count needs the dashboard's read permission. */
  canReadOverload: () => boolean
  /** Reactive: the strip is on screen. Reads wait for it. */
  visible: () => boolean
}

export function useAccountStatusCounts(options: StatusCountsOptions) {
  const counts = ref<StatusCounts>(emptyCounts())
  const all = ref<number | null>(null)
  const overload = ref<number | null>(null)
  const loading = ref(false)
  /** The filters the counts on screen belong to (JSON), so a stale answer is never shown under new filters. */
  const shownFor = shallowRef('')
  let controller: AbortController | null = null
  /** The read under way, and the filters it was asked with */
  let inflight: { key: string; done: Promise<void> } | null = null
  let readAt = 0
  /** A read came due while the strip was off screen */
  let owed = false
  let disposed = false

  const keyOf = () => JSON.stringify(countFilters(options.filters()))

  function readCounts(signal?: AbortSignal): Promise<void> {
    controller?.abort()
    const own = new AbortController()
    controller = own
    signal?.addEventListener('abort', () => own.abort(), { once: true })
    const filters = countFilters(options.filters())
    const key = JSON.stringify(filters)
    const done = askCounts(own, filters, key)
    inflight = { key, done }
    return done
  }

  async function askCounts(own: AbortController, filters: AccountListFilters, key: string) {
    loading.value = true
    try {
      const queries: AccountListFilters[] = [...STRIP_STATUSES.map((status) => ({ ...filters, status })), { ...filters }]
      const results = await Promise.allSettled(queries.map(async (query) => adminAPI.accounts.countAccounts(query, { signal: own.signal })))
      if (own.signal.aborted || disposed) return
      const same = key === shownFor.value
      const next = { ...(same ? counts.value : emptyCounts()) }
      results.slice(0, STRIP_STATUSES.length).forEach((result, index) => {
        if (result.status === 'fulfilled' && typeof result.value === 'number') next[STRIP_STATUSES[index]] = result.value
      })
      const whole = results[STRIP_STATUSES.length]
      all.value = whole.status === 'fulfilled' && typeof whole.value === 'number' ? whole.value : same ? all.value : null
      if (!sameValue(counts.value, next)) counts.value = next
      shownFor.value = key
      readAt = Date.now()
    } finally {
      if (controller === own) {
        controller = null
        inflight = null
        loading.value = false
      }
    }
  }

  let overloadRead: { controller: AbortController; done: Promise<void> } | null = null
  const overloadController = () => overloadRead?.controller ?? null
  function readOverload(): Promise<void> {
    if (!options.canReadOverload()) {
      overload.value = null
      return Promise.resolve()
    }
    if (overloadRead) return overloadRead.done
    const controller = new AbortController()
    const done = (async () => {
      try {
        const stats = await adminAPI.dashboard?.getStats({ signal: controller.signal })
        if (!controller.signal.aborted && !disposed) overload.value = typeof stats?.overload_accounts === 'number' ? stats.overload_accounts : null
      } catch {
        if (!controller.signal.aborted && !disposed) overload.value = null
      } finally {
        if (overloadController() === controller) overloadRead = null
      }
    })()
    overloadRead = { controller, done }
    return done
  }

  const onScreen = () => options.visible() && !(typeof document !== 'undefined' && document.hidden)

  async function readAll(signal?: AbortSignal) {
    if (!onScreen()) {
      owed = true
      return
    }
    owed = false
    await Promise.all([readCounts(signal), readOverload()])
  }

  /** Reads everything now (manual refresh, after a write), or once the strip is back on screen. */
  function refresh() {
    void readAll()
  }

  /** The live table's task: after each load, then on the beat (the engine pauses it with auto refresh and the tab). */
  const task: LiveTask = {
    name: 'status-counts',
    intervalMs: COUNTS_BEAT_MS,
    run: async (signal) => {
      const key = keyOf()
      // The read the new filters started is still out: this is that read.
      if (inflight && inflight.key === key) return inflight.done
      // A page turn under the same filters, read within the beat: the counts on screen are still current.
      const fresh = key === shownFor.value && Date.now() - readAt < COUNTS_BEAT_MS - 1000
      if (fresh) return
      await readAll(signal)
    }
  }

  // New filters: the old counts go at once, and the new ones are read now (paused or not).
  watch(keyOf, (key) => {
    counts.value = emptyCounts()
    all.value = null
    shownFor.value = ''
    readAt = 0
    // (the live table may have asked under the new filters already: that read is the one)
    if (inflight?.key === key) return
    controller?.abort()
    refresh()
  })

  // Back on screen (the strip, or the tab) with a read owed: make it now.
  const comeBack = () => {
    if (owed && onScreen()) refresh()
  }
  watch(options.visible, comeBack)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', comeBack)

  onScopeDispose(() => {
    disposed = true
    controller?.abort()
    overloadRead?.controller.abort()
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', comeBack)
  })

  return { counts, all, overload, loading, refresh, task }
}
