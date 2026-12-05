import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'

import type { DashboardStats } from '@/types'
import DashboardView from '../DashboardView.vue'
import { AreaChart } from '@/components/viz'
import { createShellBar, SHELL_BAR_KEY } from '@/components/layout/shellBar'
import { applyAppStyles, contrast, MEASURED_PAPER, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

const api = vi.hoisted(() => ({
  getSnapshotV2: vi.fn(),
  getUserUsageTrend: vi.fn(),
  getUserSpendingRanking: vi.fn(),
  getUsageTrend: vi.fn(),
  getModelStats: vi.fn(),
  getUserBreakdown: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  canUseBatchImage: { value: false }
}))

vi.mock('@/api/admin', () => ({
  adminAPI: {
    dashboard: {
      getSnapshotV2: api.getSnapshotV2,
      getUserUsageTrend: api.getUserUsageTrend,
      getUserSpendingRanking: api.getUserSpendingRanking,
      getUsageTrend: api.getUsageTrend,
      getModelStats: api.getModelStats
    }
  }
}))
vi.mock('@/api/admin/dashboard', () => ({ getUserBreakdown: api.getUserBreakdown }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
// The route is reactive, as vue-router's is: a reused page sees its query change in place.
const nav = vi.hoisted(() => ({ route: null as unknown as { path: string; query: Record<string, string> } }))
vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  nav.route = reactive({ path: '/admin/dashboard', query: {} })
  return { useRoute: () => nav.route, useRouter: () => ({ push: api.push, replace: api.replace }) }
})
vi.mock('@/composables/useBatchImageAccess', () => ({
  useBatchImageAccess: () => ({ canUseBatchImage: ref(api.canUseBatchImage.value), batchImageEntryShown: ref(api.canUseBatchImage.value), refreshBatchImageAccess: vi.fn() })
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, locale: ref('zh') }) }
})

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const stats = (): DashboardStats => ({
  total_users: 41, today_new_users: 0, active_users: 33, hourly_active_users: 2, stats_updated_at: '2026-11-28T22:02:58Z', stats_stale: false,
  total_api_keys: 43, active_api_keys: 43, total_accounts: 38, normal_accounts: 34, error_accounts: 2, ratelimit_accounts: 2, overload_accounts: 0,
  total_requests: 17093, total_input_tokens: 0, total_output_tokens: 0, total_cache_creation_tokens: 0, total_cache_read_tokens: 0,
  total_tokens: 220_660_936, total_cost: 195.6, total_actual_cost: 195.6, total_account_cost: 123.2,
  today_requests: 1081, today_input_tokens: 0, today_output_tokens: 0, today_cache_creation_tokens: 0, today_cache_read_tokens: 0,
  today_tokens: 13_898_523, today_cost: 12.05, today_actual_cost: 12.05, today_account_cost: 7.59,
  average_duration_ms: 11168, uptime: 1, rpm: 2, tpm: 4152
})
const point = (date: string, requests: number) => ({
  date, requests, input_tokens: requests * 10, output_tokens: requests * 2, cache_creation_tokens: 0, cache_read_tokens: requests * 5,
  total_tokens: requests * 17, cost: requests / 100, actual_cost: requests / 100
})

const stubs = { AppLayout: { template: '<div><slot /></div>' } }
// Every page is unmounted after its test: the route is shared, and a page left mounted would follow it too.
enableAutoUnmount(afterEach)

/** The floating bar's slots, as AppHeader would offer them: PageBar teleports the page's controls into these. */
function bar() {
  document.body.innerHTML = ''
  const ctx = createShellBar()
  for (const k of ['scope', 'filters', 'actions', 'bulk'] as const) {
    const el = document.createElement('div')
    el.dataset.slot = k
    document.body.appendChild(el)
    ctx.targets[k].value = el
  }
  return { global: { stubs, provide: { [SHELL_BAR_KEY as symbol]: ctx } }, attachTo: document.body.appendChild(document.createElement('div')) }
}
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)

/** A viewport `width` px wide for matchMedia's min-/max-width queries (the setup's mock says yes to every query). */
function viewport(width: number) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query)
    const max = /max-width:\s*(\d+)px/.exec(query)
    const matches = (!min || width >= +min[1]) && (!max || width <= +max[1])
    return { matches, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() } as unknown as MediaQueryList
  })
}

describe('admin DashboardView', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    viewport(1440)
    nav.route.path = '/admin/dashboard'
    nav.route.query = {}
    setActivePinia(createPinia())
    Object.values(api).forEach((f) => typeof f === 'function' && (f as ReturnType<typeof vi.fn>).mockReset())
    api.canUseBatchImage.value = false
    const today = ymd(new Date())
    api.getSnapshotV2.mockResolvedValue({
      generated_at: new Date().toISOString(),
      stats: stats(),
      trend: [point(`${today} 00:00`, 100), point(`${today} 01:00`, 50)],
      models: [
        { model: 'claude-sonnet', requests: 120, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: 2000, cost: 1, actual_cost: 1, account_cost: 0.4 },
        { model: 'gpt-astra', requests: 30, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: 500, cost: 0.5, actual_cost: 0.5, account_cost: 0.1 }
      ]
    })
    api.getUserUsageTrend.mockResolvedValue({ trend: [{ date: `${today} 00:00`, user_id: 7, username: 'north', email: 'n@example.com', requests: 3, tokens: 900, cost: 1, actual_cost: 1 }] })
    api.getUserSpendingRanking.mockResolvedValue({ ranking: [{ user_id: 7, username: 'north', email: 'n@example.com', actual_cost: 1, requests: 3, tokens: 900 }], total_actual_cost: 2, total_requests: 150, total_tokens: 2550, start_date: today, end_date: today })
    api.getUsageTrend.mockResolvedValue({ trend: [] })
    api.getModelStats.mockResolvedValue({ models: [] })
    api.getUserBreakdown.mockResolvedValue({ users: [{ user_id: 9, email: 'r@example.com', requests: 80, input_tokens: 0, output_tokens: 0, cache_tokens: 0, total_tokens: 1, cost: 0, actual_cost: 0, account_cost: 0 }] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads today on entry: one snapshot with stats, trend and models, the Top 12, the ranking and yesterday', async () => {
    // Noon today: the 01:00 bucket below has arrived (before 01:00 the page rightly leaves a future bucket out).
    const noon = new Date()
    noon.setHours(12, 0, 0, 0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(noon)
    const w = mount(DashboardView, bar())
    await flushPromises()
    const today = ymd(new Date())
    expect(api.getSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ start_date: today, end_date: today, granularity: 'hour', include_stats: true, include_trend: true, include_model_stats: true }))
    expect(api.getUserUsageTrend).toHaveBeenCalledWith(expect.objectContaining({ metric: 'tokens', limit: 12 }))
    expect(api.getUserSpendingRanking).toHaveBeenCalledWith(expect.objectContaining({ start_date: today, limit: 12 }))
    expect(api.getUsageTrend).toHaveBeenCalledWith(expect.objectContaining({ granularity: 'hour' }))
    // The Token cell is the range's trend total (100×17 + 50×17), written in full.
    expect(w.find('[data-kpi="tokens"] .kpi__val').text()).toContain('2,550')
    // The accounts cell counts side by side.
    expect(w.find('[data-kpi="acct"]').text()).toContain('34')
    expect(w.findAll('.xy-segcount__item')).toHaveLength(3)
    // The model list is the legend: one row per model, sorted by the metric.
    expect(w.findAll('.mrow .mrow__name').map((n) => n.text())).toEqual(['claude-sonnet', 'gpt-astra'])
    // The Top 12 list and the context row.
    expect(w.find('.urow .urow__nm').text()).toBe('north')
    expect(w.find('[data-testid="dash-ctx"]').text()).toContain('17,093')
  })

  it('switches to requests: the Top 12 becomes the user-breakdown list sorted by requests', async () => {
    const w = mount(DashboardView, bar())
    await flushPromises()
    await w.find('[data-kpi="requests"]').trigger('click')
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenCalledWith(expect.objectContaining({ sort_by: 'requests', limit: 12 }))
    expect(w.find('.dash-ulist__rows').classes()).toContain('is-list')
    expect(api.replace).toHaveBeenLastCalledWith({ query: { metric: 'requests' } })
  })

  it('changing the range reloads the range by day and keeps the site stats', async () => {
    mount(DashboardView, bar())
    await flushPromises()
    api.getSnapshotV2.mockClear()
    $('.seg__opt[data-value="d7"]')!.click()
    await flushPromises()
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)
    expect(api.getSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ start_date: ymd(start), end_date: ymd(now), granularity: 'day', include_stats: false }))
  })

  it('drops an answer for a range that has since changed', async () => {
    let resolveOld!: (v: unknown) => void
    const w = mount(DashboardView, bar())
    await flushPromises()
    api.getSnapshotV2.mockImplementationOnce(() => new Promise((r) => (resolveOld = r)))
    $('.seg__opt[data-value="d7"]')!.click()
    api.getSnapshotV2.mockResolvedValueOnce({ generated_at: '', trend: [point(ymd(new Date()), 7)], models: [] })
    $('.seg__opt[data-value="d30"]')!.click()
    await flushPromises()
    resolveOld({ generated_at: '', trend: [point(ymd(new Date()), 999)], models: [] })
    await flushPromises()
    expect(w.find('[data-kpi="requests"] .kpi__val').text()).toContain('7')
    expect(w.find('[data-kpi="requests"] .kpi__val').text()).not.toContain('999')
  })

  // Round 18 (owner decision 5 「乙」, G7): the trend's cursor leaves the KPI band exactly as it is — the range's figures,
  // no read time in the cells' heads, no "range total" qualifier; the read bucket is the chart's reading row's alone.
  // Only the sparks' dot follows (drawn inside their svg, which is left out of the comparison).
  it('keeps the KPI band identical while the trend is read, for every metric', async () => {
    const noon = new Date()
    noon.setHours(12, 0, 0, 0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(noon)
    const w = mount(DashboardView, bar())
    await flushPromises()
    const band = () => w.get('.dash-kpis').html().replace(/<svg[\s\S]*?<\/svg>/g, '')
    const wait = () => new Promise((r) => setTimeout(r, 90))
    for (const metric of ['tokens', 'cost', 'requests'] as const) {
      if (metric !== 'tokens') {
        await w.get(`[data-kpi="${metric}"]`).trigger('click')
        await flushPromises()
      }
      const rest = band()
      const chart = w.findAllComponents(AreaChart)[0]
      for (const i of [0, 1, 5]) {
        chart.vm.$emit('cursor', i)
        await wait()
        expect(band()).toBe(rest)
      }
      expect(w.get('[data-kpi="tokens"] .kpi__val').text()).toContain('2,550')
      for (const id of ['requests', 'tokens', 'cost']) expect(w.get(`[data-kpi="${id}"] .kpi__at`).text()).toBe('')
      expect(w.get('.dash-kpis').text()).not.toContain('admin.insight.kpi.rangeOnly')
      chart.vm.$emit('cursor', null)
      await wait()
      expect(band()).toBe(rest)
    }
    // the reading row is the shared fixed-slot row
    expect(w.find('[data-testid="dash-read"]').classes()).toContain('rd')
  })

  it('keeps group pricing as a bar action and batch images behind its permission', async () => {
    const w = mount(DashboardView, bar())
    await flushPromises()
    $('[data-testid="dash-pricing"]')!.click()
    expect(api.push).toHaveBeenCalledWith('/admin/groups')
    expect($('[data-testid="dash-more"]')).toBeNull()
    w.unmount()

    api.canUseBatchImage.value = true
    const w2 = mount(DashboardView, bar())
    await flushPromises()
    expect($('[data-testid="dash-more"]')).not.toBeNull()
    w2.unmount()
  })

  it('on a phone still hands the range and the actions to the bar (the phone shell folds and opens it)', async () => {
    viewport(390)
    const w = mount(DashboardView, bar())
    await flushPromises()
    expect($('[data-slot="scope"]')!.querySelectorAll('.seg__opt')).toHaveLength(5)
    expect($('[data-slot="actions"]')!.querySelector('[data-testid="dash-pricing"]')).not.toBeNull()
    expect(w.find('[data-testid="insight-phone-tools"]').exists()).toBe(false)
    w.unmount()
  })

  // Review item 6: the last 24 hours are 24 whole hours on the chart and KPIs; the date-only panels say their dates.
  it('reads the last 24 hours as 24 whole hours, never by day, and writes the two dates beside the date-only panels', async () => {
    const now = new Date()
    now.setHours(14, 20, 0, 0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    const today = ymd(now)
    const yday = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
    // 03:00 yesterday is outside the last 24 hours (yesterday 14:00 – today 14:00).
    api.getSnapshotV2.mockResolvedValue({
      generated_at: now.toISOString(), stats: stats(), models: [],
      trend: [point(`${yday} 03:00`, 1000), point(`${yday} 15:00`, 4), point(`${today} 13:00`, 6)]
    })
    nav.route.query = { range: 'h24' }
    const w = mount(DashboardView, bar())
    await flushPromises()
    expect(api.getSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ start_date: yday, end_date: today, granularity: 'hour' }))
    await w.find('[data-kpi="requests"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-kpi="requests"] .kpi__val').text()).toContain('10')
    expect(w.find('[data-kpi="requests"] .kpi__val').text()).not.toContain('1,010')
    const day = w.get('.dash-gran .seg__opt[data-value="day"]')
    expect(day.attributes('aria-disabled')).toBe('true')
    api.getSnapshotV2.mockClear()
    await day.trigger('click')
    await flushPromises()
    expect(api.getSnapshotV2).not.toHaveBeenCalled()
    const dates = `${yday.slice(5).replace('-', '/')} – ${today.slice(5).replace('-', '/')}`
    expect(w.get('[data-testid="dash-models-days"]').text()).toBe(dates)
    expect(w.get('[data-testid="dash-ulist-days"]').text()).toBe(dates)
  })

  // Review item 22: the page is reused for another address of the same route.
  it('follows a new address for the reused page: range and metric from the query, one range load', async () => {
    nav.route.query = { range: 'd7', metric: 'cost' }
    const w = mount(DashboardView, bar())
    await flushPromises()
    expect(w.get('[data-kpi="cost"]').attributes('aria-selected')).toBe('true')
    api.getSnapshotV2.mockClear()
    nav.route.query = { range: 'd30', metric: 'requests' }
    await flushPromises()
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)
    // One range load (the requests list's focused user line is its own snapshot call with a user_id).
    const rangeLoads = api.getSnapshotV2.mock.calls.filter(([q]) => q.user_id == null)
    expect(rangeLoads).toHaveLength(1)
    expect(rangeLoads[0]![0]).toMatchObject({ start_date: ymd(start), end_date: ymd(now), include_model_stats: true })
    expect($('.seg__opt[data-value="d30"]')!.getAttribute('aria-checked')).toBe('true')
    expect(w.get('[data-kpi="requests"]').attributes('aria-selected')).toBe('true')
    expect(api.getUserBreakdown).toHaveBeenCalledWith(expect.objectContaining({ sort_by: 'requests' }))
    // The page's own write comes back equal: nothing more loads.
    api.getSnapshotV2.mockClear()
    nav.route.query = { range: 'd30', metric: 'requests' }
    await flushPromises()
    expect(api.getSnapshotV2).not.toHaveBeenCalled()
    // Leaving for another page changes nothing here.
    nav.route.path = '/admin/usage'
    nav.route.query = { user_id: '7' }
    await flushPromises()
    expect(api.getSnapshotV2).not.toHaveBeenCalled()
  })

  // Review item 11: the four Token parts and the hit rate, as toggles that draw the part on the main chart.
  it('reads the Token parts and draws a pressed one with the other components as grey lines', async () => {
    const noon = new Date()
    noon.setHours(12, 0, 0, 0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(noon)
    const today = ymd(noon)
    // The chart rests on the last whole hour, 11:00: the read-out row reads that bucket.
    api.getSnapshotV2.mockResolvedValue({ generated_at: noon.toISOString(), stats: stats(), models: [], trend: [point(`${today} 11:00`, 100)] })
    const w = mount(DashboardView, bar())
    await flushPromises()
    expect(w.findAll('[data-testid="token-parts"] button').map((b) => b.attributes('data-part'))).toEqual(['input', 'output', 'cache_read', 'cache_write', 'hit_rate'])
    await w.get('[data-part="cache_read"]').trigger('click')
    expect(w.findComponent(AreaChart).props('data').values[11]).toBe(500) // 100 requests × 5
    expect(w.findComponent(AreaChart).props('data').overlays).toHaveLength(3)
    await w.find('[data-kpi="requests"]').trigger('click')
    await flushPromises()
    expect(w.findComponent(AreaChart).props('data').values[11]).toBe(100)
    expect(w.findComponent(AreaChart).props('data').overlays).toBeUndefined()
  })

  // Review 9 #9: the Top 12's first three ranks in the medal colours. The paper is a rank scope (--rank-1 … --rank-5 are
  // its chart's ramp from the metric colour): the medals must not take those, and the ramp stays the metric's.
  // Round 14 (the owner: "words light, not too deep"; "yellow is yellow"): the medals are a clear gold (the warning
  // ink), a cool silver and a bronze, read at 3.3:1 or more on the light paper (was 4.5:1), 4.5:1 in dark.
  it.each<Theme>(['light', 'dark'])('%s: the Top 12 ranks its first three in the medal colours, the chart keeps its ramp', async (theme) => {
    const today = ymd(new Date())
    const users = [7, 8, 9, 10].map((id, i) => ({ date: `${today} 00:00`, user_id: id, username: `u${id}`, email: `u${id}@example.com`, requests: 40 - i, tokens: 9000 - i * 1000, cost: 1, actual_cost: 4 - i }))
    api.getUserUsageTrend.mockResolvedValue({ trend: users })
    setTheme(theme)
    const w = mount(DashboardView, bar())
    await flushPromises()
    const remove = await applyAppStyles({ files: ['components/admin/dashboard/dashboard.css'] })
    const root = getComputedStyle(document.documentElement)
    const ranks = w.findAll('.urow__rk').map((el) => el.element)
    expect(ranks.slice(0, 4).map((el) => el.getAttribute('data-rank'))).toEqual(['1', '2', '3', null])
    const quiet = parseColor(root.getPropertyValue('--ink-3'))
    expect(sameColor(textColor(ranks[3]), quiet)).toBe(true)
    for (const rank of [1, 2, 3]) {
      const got = textColor(ranks[rank - 1])
      expect(sameColor(got, quiet), `rank ${rank} is the quiet ink`).toBe(false)
      expect(sameColor(got, parseColor(root.getPropertyValue(`--medal-${rank}`))), `rank ${rank}`).toBe(true)
      expect(contrast(got, MEASURED_PAPER[theme]), `rank ${rank}`).toBeGreaterThanOrEqual(theme === 'light' ? 3.3 : 4.5)
    }
    // The chart's ramp in the paper's scope: rank 1 is the metric colour itself.
    const paper = w.get('[data-testid="dash-paper"]').element
    expect(sameColor(parseColor('var(--rank-1)', paper), parseColor('var(--rank-base)', paper))).toBe(true)
    remove()
    setTheme('light')
  })
})
