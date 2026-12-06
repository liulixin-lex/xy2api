// Round 10 (T4): the KPI cells' small figures in their meaning colours (requests sky, tokens green, cache violet, the
// account charge orange), with the app's real CSS, each 4.5:1 on the paper. Same harness as DashboardView.spec.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'

import type { DashboardStats } from '@/types'
import DashboardView from '../DashboardView.vue'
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

/** A viewport `width` px wide for matchMedia's min-/max-width queries (the setup's mock says yes to every query). */
function viewport(width: number) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query)
    const max = /max-width:\s*(\d+)px/.exec(query)
    const matches = (!min || width >= +min[1]) && (!max || width <= +max[1])
    return { matches, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() } as unknown as MediaQueryList
  })
}

describe('admin DashboardView, round 10', () => {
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

  // Round 14 (the owner: "the original sub2api's words are light; ours are too deep, contrast and saturation too high";
  // "cache read blue"): the metric words are Tailwind's -600 step — in light 3.3:1 or more on the paper and no deeper
  // than 5.2:1 (was "4.5:1 or more"); in dark the bright inks keep 4.5:1
  // Round 17 (owner: dashboard 「A」): RPM and TPM left the requests and Token lines for cells of their own, their figures
  // in the plain ink like the band's other figures (DashboardView.rates.r17.spec); the lines keep cache read and the
  // account charge in their meaning colours.
  it.each<Theme>(['light', 'dark'])('%s: colours cache read and the account charge by meaning; RPM and TPM figures in the plain ink', async (theme) => {
    setTheme(theme)
    const w = mount(DashboardView, bar())
    await flushPromises()
    const remove = await applyAppStyles({ files: ['components/admin/dashboard/dashboard.css'] })
    const root = getComputedStyle(document.documentElement)
    const cases: Array<[string, string, string]> = [
      ['tokens', 'cache', '--m-cache-ink'],
      ['cost', 'account', '--amt-account'],
    ]
    for (const [cell, c, ink] of cases) {
      const el = w.get(`[data-kpi="${cell}"] b[data-c="${c}"]`).element
      const got = textColor(el)
      expect(sameColor(got, parseColor(root.getPropertyValue(ink))), `${cell} ${c}`).toBe(true)
      expect(contrast(got, MEASURED_PAPER[theme]), `${cell} ${c}`).toBeGreaterThanOrEqual(theme === 'light' ? 3.3 : 4.5)
      if (theme === 'light') expect(contrast(got, MEASURED_PAPER[theme]), `${cell} ${c}`).toBeLessThanOrEqual(5.2)
    }
    // a plain figure keeps the band's ink (the average duration, the standard cost)
    expect(w.findAll('[data-kpi="requests"] .kpi__sub b').filter((b) => !b.attributes('data-c')).length).toBe(1)
    expect(w.findAll('[data-kpi="requests"] b[data-c="request"], [data-kpi="tokens"] b[data-c="token"]')).toHaveLength(0)
    // round 17: the RPM and TPM figures are neutral, never their metric's colour
    const ink1 = parseColor(root.getPropertyValue('--ink-1'))
    for (const id of ['rpm', 'tpm']) {
      const fig = textColor(w.get(`[data-kpi="${id}"] .kpi__val .n`).element)
      expect(sameColor(fig, ink1), id).toBe(true)
      expect(contrast(fig, MEASURED_PAPER[theme]), id).toBeGreaterThanOrEqual(4.5)
    }
    remove()
    setTheme('light')
  })
})
