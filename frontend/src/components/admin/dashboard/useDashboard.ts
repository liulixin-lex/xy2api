/**
 * The admin dashboard's data (prototype pages/dashboard.js, wiring table §一). One snapshot-v2 call carries the site
 * stats, the range's trend and the requested-model distribution; the Top 12 comes from users-trend (Token, charged)
 * or user-breakdown sorted by requests; the "全站" denominators and the charged ranking from users-ranking; the
 * upstream and mapping model sources load the first time they are looked at; today's yesterday comparison from the
 * trend endpoint. Every call keeps a sequence number: an answer for a range that has since changed is dropped.
 *
 * Refreshing: entering and the manual refresh load everything; changing the range or granularity reloads the range's
 * data (the site stats stay); the 30 s automatic refresh re-reads the snapshot's stats and trend only, so only the
 * main figures roll.
 *
 * Snapshot calls overlap (a refresh fires while a range change is out), and they carry different parts: each part
 * (stats, trend, requested models) is claimed by the newest call that asked for it, and an answer lands only the
 * parts it still holds. So a refresh that does not ask for models cannot drop the range change's models, and a range
 * change cannot drop the first load's stats. A failed call that still holds the trend or models of a new range
 * clears the old range's figures there instead of leaving them under the new dates.
 */
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { adminAPI } from '@/api/admin'
import { getUserBreakdown, type DashboardSnapshotV2Stats } from '@/api/admin/dashboard'
import type { ModelStat, TrendDataPoint, UserBreakdownItem, UserSpendingRankingResponse, UserUsageTrendPoint } from '@/types'
import { addDays, buildSlots, granFor, localDate, pointTime, spanOf, type DateSpan, type Gran, type RangeId } from '@/components/admin/insight/insightTime'
import { METRICS, sumOf, type InsightMetric } from '@/components/admin/insight/insightFormat'

export type ModelSource = 'requested' | 'upstream' | 'mapping'

export interface TopUser {
  id: number
  name: string
  email: string
  /** Range total of the metric */
  value: number | null
  /** Per slot up to the limit (lines mode) */
  values: Array<number | null> | null
}

export interface DashboardState {
  range: RangeId
  custom: DateSpan | null
  /** Granularity chosen by hand; null follows the range */
  gran: Gran | null
  metric: InsightMetric
  source: ModelSource
  focus: number | null
}

export function useDashboard(initial: Partial<DashboardState> = {}) {
  const S = reactive<DashboardState>({
    range: initial.range ?? 'today',
    custom: initial.custom ?? null,
    gran: initial.gran ?? null,
    metric: initial.metric ?? 'tokens',
    source: initial.source ?? 'requested',
    focus: initial.focus ?? null
  })
  /** The moment the data is read for: updated on every load */
  const now = ref(Date.now())

  const span = computed(() => spanOf(S.range, new Date(now.value), S.custom))
  const gran = computed<Gran>(() => granFor(S.range, span.value, S.gran))

  const stats = shallowRef<DashboardSnapshotV2Stats | null>(null)
  const generatedAt = ref<string | null>(null)
  const trend = shallowRef<TrendDataPoint[]>([])
  const yesterday = shallowRef<TrendDataPoint[] | null>(null)
  const models = reactive<Record<ModelSource, ModelStat[] | null>>({ requested: null, upstream: null, mapping: null })
  const usersTrend = reactive<Record<'tokens' | 'actual_cost', UserUsageTrendPoint[] | null>>({ tokens: null, actual_cost: null })
  const requestsTop = shallowRef<UserBreakdownItem[] | null>(null)
  const focusTrend = shallowRef<TrendDataPoint[] | null>(null)
  const ranking = shallowRef<UserSpendingRankingResponse | null>(null)

  const loading = reactive({ first: true, snapshot: false, models: false, top: false, ranking: false })
  const failed = reactive({ snapshot: false, models: false, top: false, ranking: false })
  const seq = { models: 0, top: 0, rank: 0, yday: 0, focus: 0 }

  const query = () => ({ start_date: span.value.start, end_date: span.value.end })

  type SnapPart = 'stats' | 'trend' | 'models'
  /** The newest snapshot call that asked for each part */
  const claim: Record<SnapPart, number> = { stats: 0, trend: 0, models: 0 }
  /** The query the shown trend and requested models were read for */
  const shownFor: Record<'trend' | 'models', string> = { trend: '', models: '' }
  let snapCalls = 0
  let snapOut = 0
  const queryKey = () => `${span.value.start}|${span.value.end}|${gran.value}`

  async function loadSnapshot(o: { stats: boolean; models: boolean }) {
    const s = ++snapCalls
    const key = queryKey()
    const parts: SnapPart[] = ['trend']
    if (o.stats) parts.push('stats')
    if (o.models) parts.push('models')
    for (const part of parts) claim[part] = s
    const holds = (part: SnapPart) => parts.includes(part) && claim[part] === s
    snapOut++
    loading.snapshot = true
    try {
      const r = await adminAPI.dashboard.getSnapshotV2({
        ...query(),
        granularity: gran.value,
        include_stats: o.stats,
        include_trend: true,
        include_model_stats: o.models,
        include_group_stats: false,
        include_users_trend: false
      })
      if (!parts.some(holds)) return
      if (holds('stats') && r.stats) stats.value = r.stats
      if (holds('trend')) {
        trend.value = r.trend ?? []
        shownFor.trend = key
      }
      if (holds('models')) {
        models.requested = r.models ?? []
        shownFor.models = key
      }
      generatedAt.value = r.generated_at ?? generatedAt.value
      failed.snapshot = false
    } catch (e) {
      if (!parts.some(holds)) return
      failed.snapshot = true
      if (holds('trend') && shownFor.trend !== key) trend.value = []
      if (holds('models') && shownFor.models !== key) models.requested = null
      throw e
    } finally {
      snapOut--
      if (!snapOut) loading.snapshot = false
      if (holds('trend') || !snapOut) loading.first = false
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
      const r = await adminAPI.dashboard.getUsageTrend({ start_date: y, end_date: y, granularity: 'hour' })
      if (s === seq.yday) yesterday.value = r.trend ?? []
    } catch {
      if (s === seq.yday) yesterday.value = null
    }
  }

  async function loadModels(source: ModelSource, force = false) {
    if (source === 'requested') return
    if (!force && models[source]) return
    const s = ++seq.models
    loading.models = true
    try {
      const r = await adminAPI.dashboard.getModelStats({ ...query(), model_source: source })
      if (s !== seq.models) return
      models[source] = r.models ?? []
      failed.models = false
    } catch {
      if (s === seq.models) failed.models = true
    } finally {
      if (s === seq.models) loading.models = false
    }
  }

  /** The Top 12 for the metric: users-trend for Token and charged, user-breakdown by requests for requests. */
  async function loadTop(metric: InsightMetric = S.metric) {
    const s = ++seq.top
    loading.top = true
    try {
      if (metric === 'requests') {
        const r = await getUserBreakdown({ ...query(), sort_by: 'requests', limit: 12 })
        if (s !== seq.top) return
        requestsTop.value = r.users ?? []
      } else {
        const key = metric === 'tokens' ? 'tokens' : 'actual_cost'
        const r = await adminAPI.dashboard.getUserUsageTrend({ ...query(), granularity: gran.value, limit: 12, metric: key })
        if (s !== seq.top) return
        usersTrend[key] = r.trend ?? []
      }
      failed.top = false
    } catch {
      if (s === seq.top) failed.top = true
    } finally {
      if (s === seq.top) loading.top = false
    }
  }

  async function loadRanking() {
    const s = ++seq.rank
    loading.ranking = true
    try {
      const r = await adminAPI.dashboard.getUserSpendingRanking({ ...query(), limit: 12 })
      if (s !== seq.rank) return
      ranking.value = r
      failed.ranking = false
    } catch {
      if (s === seq.rank) {
        failed.ranking = true
        ranking.value = null
      }
    } finally {
      if (s === seq.rank) loading.ranking = false
    }
  }

  /** The requests list mode draws the focused user's line only: their trend from a snapshot with their user_id. */
  async function loadFocusTrend() {
    const s = ++seq.focus
    focusTrend.value = null
    if (S.metric !== 'requests' || S.focus == null) return
    try {
      const r = await adminAPI.dashboard.getSnapshotV2({
        ...query(),
        granularity: gran.value,
        user_id: S.focus,
        include_stats: false,
        include_trend: true,
        include_model_stats: false,
        include_group_stats: false,
        include_users_trend: false
      })
      if (s === seq.focus) focusTrend.value = r.trend ?? []
    } catch {
      if (s === seq.focus) focusTrend.value = []
    }
  }

  function resetRangeData() {
    models.upstream = null
    models.mapping = null
    usersTrend.tokens = null
    usersTrend.actual_cost = null
    requestsTop.value = null
    ranking.value = null
  }

  /** Entering and the manual refresh: everything. */
  async function loadAll() {
    now.value = Date.now()
    resetRangeData()
    await Promise.allSettled([
      loadSnapshot({ stats: true, models: true }),
      loadYesterday(),
      loadTop(),
      loadRanking(),
      S.source !== 'requested' ? loadModels(S.source, true) : Promise.resolve()
    ])
  }

  /** The range or the granularity changed: the range's data; the site stats stay. */
  async function loadRange() {
    now.value = Date.now()
    resetRangeData()
    await Promise.allSettled([
      loadSnapshot({ stats: false, models: true }),
      loadYesterday(),
      loadTop(),
      loadRanking(),
      S.source !== 'requested' ? loadModels(S.source, true) : Promise.resolve()
    ])
  }

  /** The 30 s automatic refresh: stats and trend only. */
  async function loadTick() {
    now.value = Date.now()
    await loadSnapshot({ stats: true, models: false })
  }

  watch(
    () => S.metric,
    (m) => {
      if (m === 'requests' ? !requestsTop.value : !usersTrend[m === 'tokens' ? 'tokens' : 'actual_cost']) void loadTop(m)
    }
  )
  watch(
    () => S.source,
    (src) => void loadModels(src)
  )
  watch(
    () => [S.metric, S.focus, span.value.start, span.value.end, gran.value] as const,
    () => void loadFocusTrend()
  )

  /* ---------------- view model ---------------- */
  const view = computed(() => buildSlots(trend.value, { range: S.range, span: span.value, gran: gran.value, now: now.value }))

  /** Yesterday at the same hour, per slot (today only). */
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

  /** Account cost has no buckets: the range total of the requested models. */
  const accountCost = computed(() => sumOf(models.requested, (m) => m.account_cost))

  const series = (metric: InsightMetric) => {
    const f = METRICS[metric].field
    return view.value.live.map((r) => (r ? (r[f] ?? null) : null))
  }

  const userName = (p: { username?: string; email?: string; user_id: number }) =>
    (p.username && p.username.trim()) || (p.email && p.email.trim()) || `#${p.user_id}`

  /** Top 12: lines (Token, charged) or a list (requests). */
  const top = computed<{ mode: 'lines' | 'list' | 'none'; users: TopUser[] }>(() => {
    const v = view.value
    if (S.metric === 'requests') {
      const list = requestsTop.value
      if (!list) return { mode: 'none', users: [] }
      return {
        mode: 'list',
        users: list.map((u) => ({ id: u.user_id, name: names.value.get(u.user_id) ?? (u.email || `#${u.user_id}`), email: u.email, value: u.requests, values: null }))
      }
    }
    const key = S.metric === 'tokens' ? 'tokens' : 'actual_cost'
    const pts = usersTrend[key]
    if (!pts) return { mode: 'none', users: [] }
    const by = new Map<number, { u: TopUser; at: Map<number, number> }>()
    for (const p of pts) {
      let e = by.get(p.user_id)
      if (!e) by.set(p.user_id, (e = { u: { id: p.user_id, name: userName(p), email: p.email, value: 0, values: null }, at: new Map() }))
      const t = pointTime(p.date)
      const val = key === 'tokens' ? p.tokens : p.actual_cost
      e.at.set(t, val)
      e.u.value = (e.u.value ?? 0) + (val ?? 0)
    }
    const users = Array.from(by.values()).map(({ u, at }) => ({
      ...u,
      values: v.times.slice(0, v.limit + 1).map((t) => at.get(t) ?? null)
    }))
    users.sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.id - b.id)
    return { mode: 'lines', users }
  })

  /** Display names seen anywhere (users-trend and the ranking carry usernames; user-breakdown only emails). */
  const names = computed(() => {
    const m = new Map<number, string>()
    for (const k of ['tokens', 'actual_cost'] as const) for (const p of usersTrend[k] ?? []) if (p.username) m.set(p.user_id, p.username)
    for (const r of ranking.value?.ranking ?? []) if (r.username && !m.has(r.user_id)) m.set(r.user_id, r.username)
    return m
  })

  /** The site total of the metric for the range (users-ranking's totals, the ranking's own denominators). */
  const siteTotal = computed(() => {
    const r = ranking.value
    if (!r) return null
    return S.metric === 'tokens' ? r.total_tokens : S.metric === 'cost' ? r.total_actual_cost : r.total_requests
  })

  return {
    S,
    now,
    span,
    gran,
    stats,
    generatedAt,
    trend,
    yesterday,
    models,
    usersTrend,
    requestsTop,
    focusTrend,
    ranking,
    loading,
    failed,
    view,
    compareRows,
    sums,
    accountCost,
    series,
    top,
    names,
    siteTotal,
    loadAll,
    loadRange,
    loadTick,
    loadModels,
    loadTop,
    loadRanking
  }
}

export type DashboardModel = ReturnType<typeof useDashboard>
