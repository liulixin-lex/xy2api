import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

import DashboardView from '../DashboardView.vue'
import { createShellBar, SHELL_BAR_KEY } from '@/components/layout/shellBar'
import type { UserDashboardStats } from '@/api/usage'

const api = vi.hoisted(() => ({
  getDashboardStats: vi.fn(),
  getDashboardSnapshotV2: vi.fn(),
  getDashboardTrend: vi.fn(),
  query: vi.fn(),
  getMyPlatformQuotas: vi.fn(),
  refreshUser: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  simple: false,
  batch: false
}))

vi.mock('@/api/usage', () => ({
  usageAPI: {
    getDashboardStats: api.getDashboardStats,
    getDashboardSnapshotV2: api.getDashboardSnapshotV2,
    getDashboardTrend: api.getDashboardTrend,
    query: api.query
  }
}))
vi.mock('@/api/user', () => ({ getMyPlatformQuotas: api.getMyPlatformQuotas }))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ user: { balance: 286.42 }, isSimpleMode: api.simple, refreshUser: api.refreshUser })
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/dashboard', query: { range: 'h24' } }),
  useRouter: () => ({ push: api.push, replace: api.replace })
}))
vi.mock('@/composables/useBatchImageAccess', () => ({
  useBatchImageAccess: () => ({ canUseBatchImage: ref(api.batch), refreshBatchImageAccess: vi.fn() })
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, locale: ref('zh') }) }
})

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const stats = (): UserDashboardStats => ({
  total_api_keys: 4, active_api_keys: 3, total_requests: 3418, total_input_tokens: 1, total_output_tokens: 1, total_cache_creation_tokens: 0,
  total_cache_read_tokens: 0, total_tokens: 25_000_000, total_cost: 38.6459, total_actual_cost: 38.6459, today_requests: 348,
  today_input_tokens: 1, today_output_tokens: 1, today_cache_creation_tokens: 0, today_cache_read_tokens: 0, today_tokens: 2_500_000,
  today_cost: 3.8641, today_actual_cost: 3.8641, average_duration_ms: 11170, rpm: 2, tpm: 692,
  by_platform: [{ platform: 'anthropic', total_requests: 1281, total_tokens: 9_500_000, total_actual_cost: 38.6459, today_requests: 1, today_tokens: 1, today_actual_cost: 3.8641 }]
})
const point = (date: string, requests: number) => ({
  date, requests, input_tokens: requests * 10, output_tokens: requests * 2, cache_creation_tokens: 0, cache_read_tokens: 0,
  total_tokens: requests * 12, cost: requests / 100, actual_cost: requests / 100
})
const model = (name: string, tokens: number) => ({
  model: name, requests: 10, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: tokens, cost: 1, actual_cost: 1
})

enableAutoUnmount(afterEach)
function bar() {
  document.body.innerHTML = ''
  const ctx = createShellBar()
  for (const k of ['scope', 'filters', 'actions', 'bulk'] as const) {
    const el = document.createElement('div')
    el.dataset.slot = k
    document.body.appendChild(el)
    ctx.targets[k].value = el
  }
  return {
    global: { stubs: { AppLayout: { template: '<div><slot /></div>' } }, provide: { [SHELL_BAR_KEY as symbol]: ctx } },
    attachTo: document.body.appendChild(document.createElement('div'))
  }
}
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)

const shortDay = (d: string) => d.slice(5).replace('-', '/')

describe('user DashboardView · the last 24 hours', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => typeof f === 'function' && (f as ReturnType<typeof vi.fn>).mockReset())
    vi.useFakeTimers({ toFake: ['Date'] })
    // 12:35 on 20 May: the 24 whole hours run from 19 May 12:00 to 20 May 12:00.
    vi.setSystemTime(new Date(2026, 4, 20, 12, 35))
    api.getDashboardStats.mockResolvedValue(stats())
    api.getDashboardSnapshotV2.mockResolvedValue({
      generated_at: new Date().toISOString(),
      trend: [point('2026-05-19 01:00', 1000), point('2026-05-19 19:00', 2)],
      models: [model('early-model', 12000), model('evening-model', 24)]
    })
    api.getDashboardTrend.mockResolvedValue({ trend: [] })
    api.query.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 8, pages: 0 })
    api.getMyPlatformQuotas.mockResolvedValue({ platform_quotas: [] })
    api.refreshUser.mockResolvedValue(undefined)
  })
  afterEach(() => vi.useRealTimers())

  it('counts 24 whole hours in the KPIs and writes the two whole dates on the modules that read by date', async () => {
    mount(DashboardView, bar())
    await flushPromises()

    // KPIs and trend: only 19 May 19:00 is inside the 24 hours (01:00 is not).
    expect($('[data-kpi="requests"]')!.textContent).toContain('2')
    expect($('[data-kpi="requests"]')!.textContent).not.toContain('1,002')
    const snap = api.getDashboardSnapshotV2.mock.calls[0][0]
    expect(snap).toMatchObject({ start_date: '2026-05-19', end_date: '2026-05-20', granularity: 'hour' })

    // The models, the newest records and "view all" read the two whole dates and say so: never "the last 24 hours".
    const days = `${shortDay('2026-05-19')} – ${shortDay('2026-05-20')}`
    const modelHead = $('.dash-models .cell-head .dash-days')!
    expect(modelHead.textContent).toBe(days)
    const recentHead = $('[data-testid="ud-recent"] .cell-head .dash-days')!
    expect(recentHead.textContent).toBe(days)
    expect(document.body.innerHTML).not.toMatch(/dash-days[^>]*>admin\.insight\.range\.h24/)

    $('[data-testid="ud-recent-all"]')!.click()
    expect(api.push).toHaveBeenCalledWith({ path: '/usage', query: { start_date: '2026-05-19', end_date: '2026-05-20' } })
  })
})
