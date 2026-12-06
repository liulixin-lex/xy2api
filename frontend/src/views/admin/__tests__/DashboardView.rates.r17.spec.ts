// Round 17 (owner: dashboard 「A」): 请求 · Token · 实收 · RPM · TPM · 正常账号. RPM and TPM are readings of their own (the
// site's last five minutes, figure in the plain ink, "last 5 min · site-wide" under it), not tabs; their lines left the
// requests and Token cells (the average duration stays). Same harness as DashboardView.review10.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'

import type { DashboardStats } from '@/types'
import DashboardView from '../DashboardView.vue'
import { createShellBar, SHELL_BAR_KEY } from '@/components/layout/shellBar'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import KpiBand from '@/components/ui/KpiBand.vue'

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
  average_duration_ms: 11168, uptime: 1, rpm: 412, tpm: 5_831_200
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

describe('admin DashboardView, round 17: RPM and TPM cells', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    viewport(1440)
    nav.route.path = '/admin/dashboard'
    nav.route.query = {}
    setActivePinia(createPinia())
    Object.values(api).forEach((f) => typeof f === 'function' && (f as ReturnType<typeof vi.fn>).mockReset())
    api.canUseBatchImage.value = false
    const today = ymd(new Date())
    api.getSnapshotV2.mockResolvedValue({ generated_at: new Date().toISOString(), stats: stats(), trend: [point(`${today} 00:00`, 100), point(`${today} 01:00`, 50)], models: [] })
    api.getUserUsageTrend.mockResolvedValue({ trend: [] })
    api.getUserSpendingRanking.mockResolvedValue({ ranking: [], total_actual_cost: 0, total_requests: 0, total_tokens: 0, start_date: today, end_date: today })
    api.getUsageTrend.mockResolvedValue({ trend: [] })
    api.getModelStats.mockResolvedValue({ models: [] })
    api.getUserBreakdown.mockResolvedValue({ users: [] })
  })

  it('orders the band 请求 · Token · 实收 · RPM · TPM · 正常账号 on a 5 + 1.3 grid, RPM and TPM as readings', async () => {
    const w = mount(DashboardView, bar())
    await flushPromises()
    const band = w.getComponent(KpiBand)
    expect(band.props('cells').map((c: { id: string; role?: string; metric?: string }) => [c.id, c.role ?? 'tab', c.metric ?? null])).toEqual([
      ['requests', 'tab', 'request'], ['tokens', 'tab', 'token'], ['cost', 'tab', 'cost'],
      ['rpm', 'read', 'request'], ['tpm', 'read', 'token'], ['acct', 'static', null]
    ])
    expect(band.props('columns')).toBe('repeat(5, minmax(0, 1fr)) minmax(0, 1.3fr)')
    // readings: no tab role, never selected, keyed by their metric's tile
    for (const id of ['rpm', 'tpm']) {
      const cell = w.get(`[data-kpi="${id}"]`)
      expect(cell.attributes('role')).toBeUndefined()
      expect(cell.attributes('aria-selected')).toBeUndefined()
      expect(cell.classes()).toContain('kpi--read')
      expect(cell.find('.kpi__key--tile').exists()).toBe(true)
    }
  })

  it('writes RPM in full and TPM short, each "last 5 min · site-wide", and clicking them selects nothing', async () => {
    const w = mount(DashboardView, bar())
    await flushPromises()
    expect(w.get('[data-kpi="rpm"] .kpi__val .sr-only').text()).toBe('412')
    expect(w.get('[data-kpi="tpm"] .kpi__val .sr-only').text()).toBe('5.83M')
    expect(w.get('[data-kpi="tpm"] .kpi__val .u.post').text()).toBe('M')
    for (const id of ['rpm', 'tpm']) expect(w.get(`[data-kpi="${id}"] .kpi__sub`).text()).toBe('admin.insight.kpi.last5 · admin.insight.kpi.siteWide')
    const selected = () => w.findAll('[aria-selected="true"]').map((c) => c.attributes('data-kpi'))
    const before = selected()
    await w.get('[data-kpi="rpm"]').trigger('click')
    await w.get('[data-kpi="tpm"]').trigger('click')
    expect(selected()).toEqual(before)
  })

  it('takes RPM and TPM out of the requests and Token lines, keeping the average duration and the cache read', async () => {
    const w = mount(DashboardView, bar())
    await flushPromises()
    const req = w.get('[data-kpi="requests"] .kpi__sub').text()
    expect(req).toContain('admin.insight.kpi.avgDur')
    expect(req).not.toContain('admin.insight.kpi.rpm')
    const tok = w.get('[data-kpi="tokens"] .kpi__sub').text()
    expect(tok).toContain('admin.insight.kpi.cacheRead')
    expect(tok).not.toContain('admin.insight.kpi.tpm')
    expect(w.findAll('[data-kpi="requests"] .kpi__sub b[data-c="request"], [data-kpi="tokens"] .kpi__sub b[data-c="token"]')).toHaveLength(0)
  })

  it('lays a phone out as the accounts, then RPM | TPM, then the three tabs running into the chart', () => {
    const css = readFileSync(resolve(__dirname, '../../../components/admin/dashboard/dashboard.css'), 'utf8')
    const phone = css.slice(css.indexOf('@media (max-width: 820px)'))
    expect(phone).toContain('.dash .dash-kpis { grid-template-columns: repeat(6, minmax(0, 1fr)) !important;')
    expect(phone).toContain('.dash .dash-kpis > [role="tab"] { grid-row: 3; }')
    expect(phone).toMatch(/\[data-kpi="rpm"\], \.dash \.dash-kpis > \[data-kpi="tpm"\] \{ grid-column: span 3; grid-row: 2;/)
  })
})
