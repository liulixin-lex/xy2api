/**
 * The accounts page on the live table engine (spec 8.1, 8.5).
 *
 * - Page: the account list (lite=1) with the page's filters and server sort.
 * - Rows of the page, every 3 s: the same list with `ids` (whole rows; page 1, page size = the id count). The group
 *   filter goes along, as it decides the group concurrency the rows carry.
 * - Quality summary, every 5 s: the backend's own shape, a value (or null) for every id. qualityLanded() waits for
 *   the next one (a recovery holds its lock until the rows show the summary after it, or that summary fails).
 *   Round 19: an account whose summary did not change keeps the very object it had (the groups cell and its memo see
 *   the same reference), and the page-wide flags are reported only when they change: a beat with the same answer
 *   touches no row and no page state.
 * - Today's stats and upstream balances, every 30 s: batch endpoints with defaults for every id.
 * - Usage windows: after each load only, from a 5-minute cache (a manual refresh skips the cache).
 * - Membership check: every 30 s (the engine's default); rows that no longer match the filters are dimmed in place.
 */
import { nextTick, onScopeDispose, ref, watch, type Ref } from 'vue'
import { adminAPI } from '@/api/admin'
import { backendSummary } from '@/api/admin/schedQuality'
import type { BackendAccountSummary } from '@/api/admin/schedQualityTypes'
import type { UpstreamBalanceItem } from '@/api/admin/accounts'
import { sameValue, useLiveTable, type LiveRowId, type LiveTable, type LiveTask } from '@/composables/useLiveTable'
import type { AccountListItem, AccountUsageInfo, WindowStats } from '@/types'
import type { AccountListFilters } from './accountFilters'

export type LiveAccount = AccountListItem & {
  /** The account's quality summary as the backend sends it; null when it has none. */
  quality?: BackendAccountSummary | null
  today_stats?: WindowStats
  upstream_balance?: UpstreamBalanceItem | null
  usage_info?: AccountUsageInfo | null
  usage_error?: string | null
}

export interface AccountsLiveOptions {
  page: () => { page: number; pageSize: number }
  filters: () => AccountListFilters
  sort: () => { sort_by: string; sort_order: 'asc' | 'desc' }
  /** Whether a column that shows the data is visible (or, for quality, another use needs it). */
  wants: { quality: () => boolean; today: () => boolean; balance: () => boolean; usage: () => boolean }
  matches: (row: LiveAccount) => boolean
  /** The summary's page-wide flags (quality scheduling switched off, a stale view). */
  onQualityMeta?: (meta: { global_enabled: boolean; stale: boolean }) => void
  /**
   * A page answer arrived for these page and size (the pagination bar follows it, not the click), asked with these
   * filters (the rows' group-dependent values are those of its group).
   */
  onPageShown?: (page: { page: number; pageSize: number }, filters: AccountListFilters) => void
  /** The rows were read from the server (a page load or the row beat), at this time: the bar's "updated at". */
  onSynced?: (at: number) => void
  /** The page's own tasks (the quality panel and board, useSchedLayerData). */
  tasks?: LiveTask[]
}

export const ROW_BEAT_MS = 3000
export const QUALITY_BEAT_MS = 5000
export const STATS_BEAT_MS = 30_000
export const USAGE_CACHE_MS = 5 * 60_000
/**
 * Round 20 triage 2: how long the rows of a load wait at most for the sources that complete them before the table
 * pauses the rows out of view anyway (a source that hangs, or fails without an answer).
 */
export const COMPLETE_CAP_MS = 5000
/** The sources that complete a loaded page's rows: each runs after every load. */
const FOLLOW_UPS = ['quality', 'today', 'balance', 'usage']
const QUALITY_MAX_IDS = 1000
const BALANCE_MAX_IDS = 200

export const emptyTodayStats = (): WindowStats => ({ requests: 0, tokens: 0, cost: 0, standard_cost: 0, user_cost: 0 })

/** The platforms whose usage windows the batch endpoint answers. */
export function supportsBatchUsage(account: Pick<AccountListItem, 'platform' | 'type'>): boolean {
  if (account.platform === 'anthropic') return account.type === 'oauth' || account.type === 'setup-token'
  if (account.platform === 'gemini') return true
  if (['antigravity', 'openai', 'grok'].includes(account.platform)) return account.type === 'oauth'
  return false
}

const chunk = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))
const numericIds = (ids: LiveRowId[]) => ids.map((id) => Number(id))

export function useAccountsLiveTable(options: AccountsLiveOptions) {
  /** The server's page count for the last page answer (the page clamp reads it). */
  let pages = 0
  let balanceForbidden = false
  let forceUsage = false
  /** Quality runs started so far, and the callers waiting for one started after a given run to be written. */
  let qualityRuns = 0
  const qualityWaiters: Array<{ after: number; resolve: () => void }> = []
  /** Lets go of the callers waiting for a run started up to `run`. */
  const releaseQuality = (run: number) => {
    for (const waiter of [...qualityWaiters]) {
      if (waiter.after < run) {
        qualityWaiters.splice(qualityWaiters.indexOf(waiter), 1)
        waiter.resolve()
      }
    }
  }
  // Leaving the page: nobody is left to wait for (7g-2).
  onScopeDispose(() => releaseQuality(Number.POSITIVE_INFINITY))
  /**
   * Round 19: the last summary of each account. An answer equal to it hands the engine the same object, so the row's
   * `quality` keeps its reference beat after beat (and after a load, which brings rows without it).
   */
  const qualityById = new Map<number, BackendAccountSummary>()
  /** The flags last reported, and what the run being written brings (reported once its rows are written). */
  let qualityMeta: { global_enabled: boolean; stale: boolean } | null = null
  let landing: { run: number; meta: { global_enabled: boolean; stale: boolean } | null } | null = null
  const stableQuality = (account: BackendAccountSummary) => {
    const previous = qualityById.get(account.account_id)
    if (previous && sameValue(previous, account)) return previous
    qualityById.set(account.account_id, account)
    return account
  }
  const usageCache = new Map<number, { usage: AccountUsageInfo | null; error: string | null; at: number }>()

  /*
   * Round 20 triage 2: the rows of a load that shows another result set (the first, another page, filter or order; not
   * the same rows read again) are complete once each follow-up source has landed after it, written or failed, or after
   * COMPLETE_CAP_MS. Until then `completing` holds the table's pausing (DataTable's pauseHold, Gd), so the rows below
   * the fold show the recent status, groups and today's figures as the full page does, not the values of before they
   * came (paused at once, they showed none until scrolled to, and the columns moved when they caught up).
   */
  const completing = ref(false)
  let loadGen = 0
  const owed = new Set<string>()
  /**
   * Round 21 (G1, review RF #1): the same follow-ups, until each has actually landed (written or failed). The deadline
   * that lets `completing` go does not clear these: the accounts page's remembered region holds until they are in.
   */
  const outstanding = new Set<string>()
  const valuesPending = ref(false)
  const syncPending = () => {
    if (valuesPending.value !== outstanding.size > 0) valuesPending.value = outstanding.size > 0
  }
  /** The load each follow-up's current run started after. */
  const startedIn = new Map<string, number>()
  let capTimer: ReturnType<typeof setTimeout> | null = null
  const clearCap = () => {
    if (capTimer !== null) clearTimeout(capTimer)
    capTimer = null
  }
  const release = () => {
    clearCap()
    owed.clear()
    if (!completing.value) return
    // After the flush that renders what the last source wrote: the rows take it before any is paused.
    const gen = loadGen
    void nextTick(() => {
      if (gen === loadGen && !owed.size) completing.value = false
    })
  }
  /** A follow-up's run ended, written or failed: it is no longer owed when that run came after the last load. */
  const landed = (name: string) => {
    if (startedIn.get(name) !== loadGen) return
    if (outstanding.delete(name)) syncPending()
    if (!owed.delete(name)) return
    if (!owed.size) release()
  }
  const follow = <F extends (ids: LiveRowId[], signal: AbortSignal) => Promise<unknown>>(name: string, fetch: F): F =>
    (async (ids: LiveRowId[], signal: AbortSignal) => {
      startedIn.set(name, loadGen)
      try {
        return await fetch(ids, signal)
      } catch (error) {
        if (!signal.aborted) landed(name)
        throw error
      }
    }) as F

  const table: LiveTable<LiveAccount> = useLiveTable<LiveAccount>({
    getId: (row) => row.id,
    fetchPage: async (signal) => {
      const { page, pageSize } = options.page()
      const filters = options.filters()
      const result = await adminAPI.accounts.list(page, pageSize, { ...filters, ...options.sort(), lite: '1' }, { signal })
      pages = result.pages ?? 0
      // A newer load aborts this one; only the answer that is shown moves the pagination bar.
      if (!signal.aborted) {
        options.onPageShown?.({ page, pageSize }, filters)
        options.onSynced?.(Date.now())
      }
      return { items: result.items as LiveAccount[], total: result.total }
    },
    matches: options.matches,
    tasks: options.tasks,
    sources: [
      {
        name: 'rows',
        intervalMs: ROW_BEAT_MS,
        complete: true,
        fetch: async (ids, signal) => {
          const group = options.filters().group
          const result = await adminAPI.accounts.list(1, ids.length, { ids: ids.join(','), lite: '1', ...(group ? { group } : {}) }, { signal })
          if (!signal.aborted) options.onSynced?.(Date.now())
          return result.items.map((row) => [row.id, row as LiveAccount] as const)
        }
      },
      {
        name: 'quality',
        intervalMs: QUALITY_BEAT_MS,
        fetch: follow('quality', async (ids: LiveRowId[], signal: AbortSignal) => {
          const run = ++qualityRuns
          if (!options.wants.quality()) {
            landing = { run, meta: null }
            return []
          }
          const byId = new Map<number, BackendAccountSummary>()
          let meta: { global_enabled: boolean; stale: boolean } | null = null
          try {
            for (const part of chunk(numericIds(ids), QUALITY_MAX_IDS)) {
              const summary = await backendSummary(part, { signal })
              meta = { global_enabled: summary.global_enabled, stale: summary.stale }
              for (const account of summary.accounts) byId.set(account.account_id, stableQuality(account))
            }
          } catch (error) {
            // A failed summary (not an aborted one: its run is owed again) ends the wait: the lock holds no longer (7g-2).
            if (!signal.aborted) releaseQuality(run)
            throw error
          }
          landing = { run, meta }
          return ids.map((id) => [id, { quality: byId.get(Number(id)) ?? null }] as const)
        }),
        // Round 19: the answer may wait for a scroll to stop; the flags and the waiters follow the rows, not the
        // response (an aborted run never gets here: the engine runs it again).
        applied: () => {
          landed('quality')
          const done = landing
          landing = null
          if (!done) return
          if (done.meta && !(qualityMeta && sameValue(qualityMeta, done.meta))) {
            qualityMeta = done.meta
            options.onQualityMeta?.({ ...done.meta })
          }
          releaseQuality(done.run)
        }
      },
      {
        name: 'today',
        intervalMs: STATS_BEAT_MS,
        fetch: follow('today', async (ids: LiveRowId[], signal: AbortSignal) => {
          if (!options.wants.today()) return []
          const result = await adminAPI.accounts.getBatchTodayStats(numericIds(ids), { signal })
          const stats = result.stats ?? {}
          return ids.map((id) => [id, { today_stats: stats[String(id)] ?? emptyTodayStats() }] as const)
        }),
        applied: () => landed('today')
      },
      {
        name: 'balance',
        intervalMs: STATS_BEAT_MS,
        fetch: follow('balance', async (ids: LiveRowId[], signal: AbortSignal) => {
          if (balanceForbidden || !options.wants.balance()) return []
          const parts = chunk(numericIds(ids), BALANCE_MAX_IDS)
          const results = await Promise.allSettled(parts.map((part) => adminAPI.accounts.getUpstreamBalances(part, { signal })))
          const patches: Array<readonly [number, Partial<LiveAccount>]> = []
          results.forEach((result, index) => {
            if (result.status === 'rejected') {
              // 403: no more balance requests on this page. A failed chunk keeps its previous values.
              if ((result.reason as { status?: number } | null)?.status === 403) balanceForbidden = true
              return
            }
            const byId = new Map((result.value?.items ?? []).map((item) => [item.account_id, item]))
            for (const id of parts[index]) patches.push([id, { upstream_balance: byId.get(id) ?? null }])
          })
          if (results.every((result) => result.status === 'rejected') && !balanceForbidden) throw (results[0] as PromiseRejectedResult).reason
          return patches
        }),
        applied: () => landed('balance')
      },
      {
        name: 'usage',
        intervalMs: 0,
        fetch: follow('usage', async (ids: LiveRowId[], signal: AbortSignal) => {
          if (!options.wants.usage()) return []
          const force = forceUsage
          forceUsage = false
          const now = Date.now()
          const supported = numericIds(ids).filter((id) => {
            const row = table.record(id)
            return !!row && supportsBatchUsage(row)
          })
          const due = supported.filter((id) => force || !(now - (usageCache.get(id)?.at ?? 0) < USAGE_CACHE_MS))
          if (due.length) {
            const result = await adminAPI.accounts.getBatchUsage(due, force, { signal }).catch((error: unknown) => {
              // Round 19: an aborted run is run again; it still owes the manual refresh its cache skip.
              if (signal.aborted && force) forceUsage = true
              throw error
            })
            for (const id of due) {
              const key = String(id)
              usageCache.set(id, { usage: result.usage?.[key] ?? null, error: result.errors?.[key] ?? null, at: now })
            }
          }
          return supported.map((id) => {
            const cached = usageCache.get(id)
            return [id, { usage_info: cached?.usage ?? null, usage_error: cached?.error ?? null }] as const
          })
        }),
        applied: () => landed('usage')
      }
    ]
  })

  // Triage 2: a load starts (another result set: its rows are completing until its follow-ups land) or ends (what it
  // owes is counted from here: the engine starts the follow-ups right after). Synchronous, so the count is in place
  // before the first follow-up starts; a load left behind by a newer one never ends.
  watch(
    table.loading,
    (on) => {
      if (on) {
        loadGen++
        clearCap()
        owed.clear()
        outstanding.clear()
        syncPending()
        if (table.transitioning.value || !table.rows.value.length) completing.value = true
        return
      }
      if (!completing.value) return
      if (!table.rows.value.length || table.loadFailed.value) return release()
      for (const name of FOLLOW_UPS) {
        owed.add(name)
        outstanding.add(name)
      }
      syncPending()
      capTimer = setTimeout(release, COMPLETE_CAP_MS)
    },
    { flush: 'sync' }
  )
  onScopeDispose(clearCap)

  return {
    table,
    /** Round 20 triage 2: the rows of the last load are still completing (DataTable's pauseHold). */
    completing: completing as Readonly<Ref<boolean>>,
    /**
     * Round 21 (G1): a follow-up of that load has not landed yet (written or failed), past COMPLETE_CAP_MS too. An aborted
     * run stays owed (the engine runs it again; a new load starts another count).
     */
    valuesPending: valuesPending as Readonly<Ref<boolean>>,
    /** The server's page count from the last page answer. */
    pages: () => pages,
    /** The next usage run skips the cache (manual refresh). */
    forceUsageRefresh: () => {
      forceUsage = true
    },
    /** A cell's own usage query landed: keep it as the cached value. */
    noteUsage: (id: number, usage: AccountUsageInfo) => {
      usageCache.set(id, { usage, error: null, at: Date.now() })
      table.mergeRows([[id, { usage_info: usage, usage_error: null }]])
    },
    /** A changed account's usage is asked again on the next run. */
    forgetUsage: (ids: number[]) => ids.forEach((id) => usageCache.delete(id)),
    /**
     * Resolves once a quality summary asked for after this call is on the rows (a run already on its way does not
     * count: it may predate the change), or once such a summary fails; an aborted run does not count, the engine runs
     * it again. Leaving the page resolves it too.
     */
    qualityLanded: () =>
      new Promise<void>((resolve) => {
        qualityWaiters.push({ after: qualityRuns, resolve })
      })
  }
}
