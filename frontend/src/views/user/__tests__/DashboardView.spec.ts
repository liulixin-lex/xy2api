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
  useAuthStore: () => ({ user: { id: 41, balance: 286.42 }, isSimpleMode: api.simple, refreshUser: api.refreshUser })
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/dashboard', query: {} }),
  useRouter: () => ({ push: api.push, replace: api.replace })
}))
vi.mock('@/composables/useBatchImageAccess', () => ({
  useBatchImageAccess: () => ({ canUseBatchImage: ref(api.batch), batchImageEntryShown: ref(api.batch), refreshBatchImageAccess: vi.fn() })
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

describe('user DashboardView', () => {
  beforeEach(() => {
    localStorage.setItem('auth_user', JSON.stringify({ id: 41 }))
    Object.values(api).forEach((f) => typeof f === 'function' && (f as ReturnType<typeof vi.fn>).mockReset())
    api.simple = false
    api.batch = false
    const today = ymd(new Date())
    api.getDashboardStats.mockResolvedValue(stats())
    api.getDashboardSnapshotV2.mockResolvedValue({
      generated_at: new Date().toISOString(),
      start_date: today,
      end_date: today,
      granularity: 'day',
      trend: [point(today, 100)],
      models: [model('claude-sonnet', 2000), model('gpt-astra', 500)]
    })
    api.getDashboardTrend.mockResolvedValue({ trend: [] })
    api.query.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 8, pages: 0 })
    api.getMyPlatformQuotas.mockResolvedValue({ platform_quotas: [] })
    api.refreshUser.mockResolvedValue(undefined)
  })

  it('loads the last 7 days by day: trend and models in one snapshot, the newest records of the same dates', async () => {
    mount(DashboardView, bar())
    await flushPromises()
    const snap = api.getDashboardSnapshotV2.mock.calls[0][0]
    const today = ymd(new Date())
    expect(snap).toMatchObject({ end_date: today, granularity: 'day', include_trend: true, include_model_stats: true })
    expect(api.query).toHaveBeenCalledWith(expect.objectContaining({ start_date: snap.start_date, end_date: today, page_size: 8, sort_by: 'created_at', sort_order: 'desc' }))
    expect(api.refreshUser).toHaveBeenCalled()
  })

  it('shows the balance and the keys in the fourth cell; today and all time in the context row', async () => {
    mount(DashboardView, bar())
    await flushPromises()
    const acct = $('[data-kpi="acct"]')!
    expect(acct.textContent).toContain('dashboard.balance')
    expect(acct.textContent).toContain('286.42')
    expect($('[data-ctx="today"]')!.textContent).toContain('348')
    expect($('[data-ctx="total"]')!.textContent).toContain('$38.6459')
  })

  // Round 18 (owner decision 5 「乙」, G7): the trend's cursor leaves the KPI band exactly as it is (the sparks' dot aside).
  it('keeps the KPI band identical while the trend is read', async () => {
    const w = mount(DashboardView, bar())
    await flushPromises()
    const band = () => w.get('.dash-kpis').html().replace(/<svg[\s\S]*?<\/svg>/g, '')
    const rest = band()
    const chart = w.findAllComponents({ name: 'AreaChart' })[0]
    for (const i of [0, 3, 6]) {
      chart.vm.$emit('cursor', i)
      await new Promise((r) => setTimeout(r, 90))
      expect(band()).toBe(rest)
    }
    for (const id of ['requests', 'tokens', 'cost']) expect(w.get(`[data-kpi="${id}"] .kpi__at`).text()).toBe('')
    chart.vm.$emit('cursor', null)
    await flushPromises()
    expect(band()).toBe(rest)
    expect(w.find('[data-testid="ud-read"]').classes()).toContain('rd')
  })

  it('quick actions sit in the bar: create a key opens the keys page with its form', async () => {
    mount(DashboardView, bar())
    await flushPromises()
    $('[data-slot="actions"] [data-testid="ud-create-key"]')!.click()
    expect(api.push).toHaveBeenCalledWith({ path: '/keys', query: { create: '1' } })
    $('[data-slot="actions"] [data-testid="ud-redeem"]')!.click()
    expect(api.push).toHaveBeenCalledWith('/redeem')
  })

  it('the "⋯" with batch images shows only to a user whose key allows them, and opens the batch image page', async () => {
    mount(DashboardView, bar())
    await flushPromises()
    expect($('[data-testid="ud-more"]')).toBeNull()

    api.batch = true
    const w = mount(DashboardView, bar())
    await flushPromises()
    expect($('[data-slot="actions"] [data-testid="ud-more"]')).not.toBeNull()
    const menu = w.findAllComponents({ name: 'UiMenu' }).find((m) => (m.props('items') as { key: string }[]).some((i) => i.key === 'batch'))!
    menu.vm.$emit('update:open', false)
    menu.vm.$emit('select', { key: 'batch', label: 'batch' })
    expect(api.push).toHaveBeenCalledWith('/batch-image')
  })

  it('"view all" opens the usage page on the same dates', async () => {
    mount(DashboardView, bar())
    await flushPromises()
    $('[data-testid="ud-recent-all"]')!.click()
    const snap = api.getDashboardSnapshotV2.mock.calls[0][0]
    expect(api.push).toHaveBeenCalledWith({ path: '/usage', query: { start_date: snap.start_date, end_date: snap.end_date } })
  })

  it('simple mode: no balance, no platforms', async () => {
    api.simple = true
    mount(DashboardView, bar())
    await flushPromises()
    expect($('[data-kpi="acct"]')!.textContent).toContain('dashboard.apiKeys')
    expect($('[data-testid="ud-platforms"]')).toBeNull()
  })
})
