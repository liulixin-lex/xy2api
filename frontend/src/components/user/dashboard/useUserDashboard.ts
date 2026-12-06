/**
 * The user dashboard's data (batch 4, after the admin dashboard 2A). The user's own figures only:
 * - usage/dashboard/stats: today and all-time requests, Token parts and costs, RPM/TPM, average duration, keys, and the
 *   per-platform split;
 * - usage/dashboard/snapshot-v2: the range's trend and requested models in one call;
 * - usage/dashboard/trend: yesterday by hour (the dashed comparison on "today");
 * - usage: the newest records of the range;
 * - user/platform-quotas: the platform limits.
 *
 * Entering and the manual refresh load everything; a range or granularity change reloads the range's data; the 30 s
 * automatic refresh re-reads the stats, the trend and the newest records. Every call keeps a sequence number, so an
 * answer for a range that has since changed is dropped. The trend and the models are numbered apart: a refresh tick
 * (trend only) supersedes an earlier trend but never the models a range change is still loading.
 */
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { usageAPI, type UserDashboardBaseline, type UserDashboardStats, type UserDashboardTodayStats, type PlatformDashboardStats } from '@/api/usage'
import { useEventListener } from '@vueuse/core'
import { useAuthStore } from '@/stores/auth'
import { getStoredUserID } from '@/api/tokenRefresh'
import { getMyPlatformQuotas } from '@/api/user'
import type { ModelStat, PlatformQuotaItem, TrendDataPoint, UsageLog } from '@/types'
import { addDays, buildSlots, granFor, localDate, spanOf, type DateSpan, type Gran, type RangeId } from '@/components/admin/insight/insightTime'
import { METRICS, sumOf, type InsightMetric } from '@/components/admin/insight/insightFormat'

export interface UserDashState {
  range: RangeId
  custom: DateSpan | null
  /** Granularity chosen by hand; null follows the range */
  gran: Gran | null
  metric: InsightMetric
}

/** How many of the range's newest records the dashboard lists */
export const RECENT_ROWS = 8

function totalWithDelta(total = 0, today = 0, todayAtFullRead = 0) {
  return total + (today - todayAtFullRead)
}

function applyToday(base: UserDashboardBaseline, today: UserDashboardTodayStats): UserDashboardStats {
  const original = new Map(base.by_platform?.map(p => [p.platform, p]))
  const current = new Map(today.by_platform?.map(p => [p.platform, p]))
  const platforms: PlatformDashboardStats[] = []
  for (const platform of new Set([...original.keys(), ...current.keys()])) {
    const before = original.get(platform)
    const now = current.get(platform)
    const requests = totalWithDelta(before?.total_requests, now?.today_requests, before?.today_requests)
    if (requests === 0) continue // Its only records belonged to today and have since been removed.
    platforms.push({
      platform,
      today_requests: now?.today_requests ?? 0,
      today_tokens: now?.today_tokens ?? 0,
      today_actual_cost: now?.today_actual_cost ?? 0,
      total_requests: requests,
      total_tokens: totalWithDelta(before?.total_tokens, now?.today_tokens, before?.today_tokens),
      total_actual_cost: totalWithDelta(before?.total_actual_cost, now?.today_actual_cost, before?.today_actual_cost)
    })
  }
  const sum = totalWithDelta(base.total_duration_sum_ms, today.today_duration_sum_ms, base.today_duration_sum_ms)
  const count = totalWithDelta(base.total_duration_count, today.today_duration_count, base.today_duration_count)
  const stats: UserDashboardBaseline = {
    ...base, ...today, by_platform: platforms,
    total_duration_sum_ms: sum, total_duration_count: count, average_duration_ms: count ? sum / count : 0
  }
  for (const field of ['requests', 'input_tokens', 'output_tokens', 'cache_creation_tokens', 'cache_read_tokens', 'tokens', 'cost', 'actual_cost'] as const) {
    stats[`total_${field}`] = totalWithDelta(base[`total_${field}`], today[`today_${field}`], base[`today_${field}`])
  }
  return stats
}

export function useUserDashboard(initial: Partial<UserDashState> = {}) {
  const S = reactive<UserDashState>({
    range: initial.range ?? 'd7',
    custom: initial.custom ?? null,
    gran: initial.gran ?? null,
    metric: initial.metric ?? 'tokens'
  })
  const now = ref(Date.now())
  const span = computed(() => spanOf(S.range, new Date(now.value), S.custom))
  const gran = computed<Gran>(() => granFor(S.range, span.value, S.gran))

  const stats = shallowRef<UserDashboardStats | null>(null)
  const trend = shallowRef<TrendDataPoint[]>([])
  const models = shallowRef<ModelStat[] | null>(null)
  const yesterday = shallowRef<TrendDataPoint[] | null>(null)
  const recent = shallowRef<UsageLog[] | null>(null)
  const quotas = shallowRef<PlatformQuotaItem[] | null>(null)
  const generatedAt = ref<string | null>(null)

  const loading = reactive({ first: true, stats: false, range: false, recent: false })
  const failed = reactive({ stats: false, range: false, recent: false })
  const seq = { stats: 0, range: 0, models: 0, yday: 0, recent: 0, quotas: 0 }
  /** What the range's snapshot still waits for: its trend, and the models of the last range asked for */
  const pending = { trend: false, models: false }

  const auth = useAuthStore()
  function signedInUser() {
    const id = auth.user?.id
    // The HTTP client uses the shared session even while this tab's /auth/me is in flight.
    return id && id === getStoredUserID() ? id : null
  }
  let userId = signedInUser()
  let baseline: UserDashboardBaseline | null = null

  function syncUser() {
    const next = signedInUser()
    if (userId === next) return false
    userId = next
    for (const key of Object.keys(seq) as Array<keyof typeof seq>) seq[key]++
    baseline = null
    stats.value = null
    models.value = null
    yesterday.value = null
    recent.value = null
    quotas.value = null
    trend.value = []
    generatedAt.value = null
    pending.trend = pending.models = false
    loading.first = true
    loading.stats = loading.range = loading.recent = false
    failed.stats = failed.range = failed.recent = false
    return true
  }

  function refreshUserDashboard() {
    if (syncUser() && userId) void loadAll()
  }
  watch(() => auth.user?.id, refreshUserDashboard)
  useEventListener('storage', (event) => {
    if (event.key === 'auth_user' || event.key === null) refreshUserDashboard()
  })

  function isCurrent(key: keyof typeof seq, request: number) {
    refreshUserDashboard()
    return userId !== null && seq[key] === request
  }

  async function loadStats(tick = false) {
    if (syncUser()) tick = false
    // A timer must never supersede a slow full read (entry, manual refresh or rollover).
    if (!userId || (tick && loading.stats)) return
    const s = ++seq.stats
    loading.stats = true
    try {
      if (tick && baseline) {
        const today = await usageAPI.getDashboardStats('today')
        if (!isCurrent('stats', s)) return
        if ('total_requests' in today && !('today_start' in today)) {
          // A legacy server ignored the scope and already returned all lifetime figures.
          baseline = null
          stats.value = today
          failed.stats = false
          return
        }
        if (!('total_requests' in today) && today.user_id === baseline.user_id && today.today_start === baseline.today_start) {
          stats.value = applyToday(baseline, today)
          failed.stats = false
          return
        }
        if ('user_id' in today && today.user_id !== userId) stats.value = null
      }
      // Keep the displayed figures on a failed full read, but retry full next time.
      baseline = null
      const full = await usageAPI.getDashboardStats('full')
      if (!isCurrent('stats', s)) return
      if ('user_id' in full && full.user_id !== userId) {
        stats.value = null
        return
      }
      baseline = 'today_start' in full && full.today_start && full.user_id === userId ? full : null
      stats.value = full
      failed.stats = false
    } catch {
      if (isCurrent('stats', s)) failed.stats = true
    } finally {
      if (s === seq.stats) loading.stats = false
    }
  }

  /** The range's trend and models; `withModels` false on the automatic refresh (the list would only flicker). */
  async function loadSnapshot(withModels = true) {
    const s = ++seq.range
    const ms = withModels ? ++seq.models : seq.models
    const ownsModels = () => withModels && isCurrent('models', ms)
    pending.trend = true
    if (withModels) pending.models = true
    loading.range = true
    try {
      const r = await usageAPI.getDashboardSnapshotV2({
        start_date: span.value.start,
        end_date: span.value.end,
        granularity: gran.value,
        include_trend: true,
        include_model_stats: withModels,
        include_group_stats: false
      })
      if (isCurrent('range', s)) {
        trend.value = r.trend ?? []
        generatedAt.value = r.generated_at ?? generatedAt.value
        failed.range = false
      }
      if (ownsModels()) models.value = r.models ?? []
    } catch {
      if (isCurrent('range', s)) {
        failed.range = true
        if (withModels) trend.value = []
      }
      if (ownsModels()) {
        failed.range = true
        models.value = null
      }
    } finally {
      if (s === seq.range) pending.trend = false
      if (ownsModels()) pending.models = false
      loading.range = pending.trend || pending.models
      if (!loading.range) loading.first = false
    }
  }

  async function loadYesterday() {
    const s = ++seq.yday
    if (S.range !== 'today') {
      yesterday.value = null
      return
    }
    const y = addDays(localDate(new Date(now.value)), -1)
    try {
      const r = await usageAPI.getDashboardTrend({ start_date: y, end_date: y, granularity: 'hour' })
      if (isCurrent('yday', s)) yesterday.value = r.trend ?? []
    } catch {
      if (isCurrent('yday', s)) yesterday.value = null
    }
  }

  async function loadRecent() {
    const s = ++seq.recent
    loading.recent = true
    try {
      const r = await usageAPI.query({
        page: 1,
        page_size: RECENT_ROWS,
        exact_total: false,
        start_date: span.value.start,
        end_date: span.value.end,
        sort_by: 'created_at',
        sort_order: 'desc'
      })
      if (!isCurrent('recent', s)) return
      recent.value = r.items ?? []
      failed.recent = false
    } catch {
      if (!isCurrent('recent', s)) return
      failed.recent = true
      recent.value = recent.value ?? []
    } finally {
      if (s === seq.recent) loading.recent = false
    }
  }

  async function loadQuotas() {
    const s = ++seq.quotas
    try {
      const r = await getMyPlatformQuotas()
      if (isCurrent('quotas', s)) quotas.value = r.platform_quotas ?? []
    } catch {
      if (isCurrent('quotas', s)) quotas.value = []
    }
  }

  async function loadRange() {
    if (syncUser()) return loadAll()
    if (!userId) return
    now.value = Date.now()
    await Promise.allSettled([loadSnapshot(true), loadYesterday(), loadRecent()])
  }

  async function loadAll() {
    syncUser()
    if (!userId) return
    now.value = Date.now()
    await Promise.allSettled([loadStats(), loadSnapshot(true), loadYesterday(), loadRecent(), loadQuotas()])
  }

  async function loadTick() {
    if (syncUser()) return loadAll()
    if (!userId) return
    now.value = Date.now()
    await Promise.allSettled([loadStats(true), loadSnapshot(false), loadRecent()])
  }

  /* ---------------- view model ---------------- */
  const view = computed(() => buildSlots(trend.value, { range: S.range, span: span.value, gran: gran.value, now: now.value }))

  const compareRows = computed<Array<TrendDataPoint | null> | null>(() => {
    if (S.range !== 'today' || !yesterday.value || gran.value !== 'hour') return null
    const byHour = new Map<number, TrendDataPoint>()
    for (const p of yesterday.value) {
      const h = Number(p.date.slice(11, 13))
      if (Number.isFinite(h)) byHour.set(h, p)
    }
    return view.value.times.map((t) => byHour.get(new Date(t).getHours()) ?? null)
  })

  const sums = computed(() => {
    const live = view.value.live
    return {
      requests: sumOf(live, (r) => r.requests),
      total_tokens: sumOf(live, (r) => r.total_tokens),
      actual_cost: sumOf(live, (r) => r.actual_cost),
      cost: sumOf(live, (r) => r.cost),
      input_tokens: sumOf(live, (r) => r.input_tokens),
      output_tokens: sumOf(live, (r) => r.output_tokens),
      cache_read_tokens: sumOf(live, (r) => r.cache_read_tokens),
      cache_creation_tokens: sumOf(live, (r) => r.cache_creation_tokens)
    }
  })

  const series = (metric: InsightMetric) => {
    const f = METRICS[metric].field
    return view.value.live.map((r) => (r ? (r[f] ?? null) : null))
  }

  return {
    S,
    now,
    span,
    gran,
    stats,
    trend,
    models,
    yesterday,
    recent,
    quotas,
    generatedAt,
    loading,
    failed,
    view,
    compareRows,
    sums,
    series,
    loadAll,
    loadRange,
    loadTick,
    loadStats
  }
}

export type UserDashboardModel = ReturnType<typeof useUserDashboard>
