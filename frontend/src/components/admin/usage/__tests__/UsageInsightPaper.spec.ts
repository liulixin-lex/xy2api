import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
import UsageInsightPaper from '../UsageInsightPaper.vue'

const api = vi.hoisted(() => ({ getUserBreakdown: vi.fn() }))
vi.mock('@/api/admin/dashboard', () => ({ getUserBreakdown: api.getUserBreakdown }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), locale: ref('zh') })
}))

const today = (() => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
})()
const model = (name: string, tokens: number) => ({ model: name, requests: 10, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: tokens, cost: 1, actual_cost: 1, account_cost: 0.5 })
const base = () => ({
  stats: { total_requests: 1200, total_input_tokens: 0, total_output_tokens: 300, total_cache_tokens: 0, total_cache_creation_tokens: 0, total_cache_read_tokens: 0, total_tokens: 4500, total_cost: 12, total_actual_cost: 10.5, total_account_cost: 4, average_duration_ms: 2400, success: 1100, rescued: 60, failed: 40, e2e_first_output_p50_ms: 850, e2e_first_output_samples: 900, cache_ratio: 0.42 },
  statsPhase: 'loaded' as const,
  trend: [{ date: `${today} 00:00`, requests: 5, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: 2, cost: 1, actual_cost: 1 }],
  yesterday: null,
  range: 'today' as const,
  span: { start: today, end: today },
  gran: 'hour' as const,
  now: Date.now(),
  rangeText: 'today',
  models: { requested: [model('claude-a', 300), model('gpt-b', 100)], upstream: [model('up-x', 50)], mapping: [] },
  modelsLoading: false,
  groups: [{ group_id: 3, group_name: 'Main', requests: 5, total_tokens: 90, cost: 1, actual_cost: 1 }, { group_id: 0, group_name: '', requests: 1, total_tokens: 10, cost: 0, actual_cost: 0 }],
  endpoints: { inbound: [], upstream: [], path: [] },
  filters: {},
  breakdownFilters: { user_id: 7 },
  metric: 'tokens' as const,
  modelSource: 'requested' as const,
  endpointSource: 'inbound' as const,
  mode: 'none' as const
})

const wrappers: VueWrapper[] = []
const mountPaper = (over: Record<string, unknown> = {}) => {
  const w = mount(UsageInsightPaper, { props: { ...base(), ...over } as never, attachTo: document.body, global: { stubs: { Teleport: true } } })
  wrappers.push(w)
  return w
}
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  api.getUserBreakdown.mockReset()
})

describe('UsageInsightPaper', () => {
  it('writes the KPIs from usage/stats: requests with the 1–3 results, the static readings with the P50 sample count', () => {
    const w = mountPaper()
    expect(w.get('[data-kpi="requests"] .kpi__val').text()).toContain('1,200')
    expect(w.get('[data-kpi="cost"] .kpi__val').text()).toContain('10.50')
    expect(w.findAll('[data-kpi="requests"] .ux-res')).toHaveLength(3)
    expect(w.get('[data-testid="usage-avg-dur"]').text()).toBe('2.40s')
    expect(w.get('[data-testid="usage-p50"]').text()).toBe('850ms')
    expect(w.get('[data-stat="p50"]').text()).toContain('900')
  })

  it('says the P50 is loading or unknown while the stats are not this filter\'s', () => {
    expect(mountPaper({ statsPhase: 'loading' }).get('[data-testid="usage-p50"]').text()).toBe('admin.insight.usage.kpi.loading')
    expect(mountPaper({ statsPhase: 'failed' }).get('[data-testid="usage-p50"]').text()).toBe('admin.insight.usage.kpi.unknown')
  })

  it('says the average is loading before the first stats answer, and keeps an earlier answer meanwhile', () => {
    expect(mountPaper({ stats: null, statsPhase: 'loading' }).get('[data-testid="usage-avg-dur"]').text()).toBe('admin.insight.usage.kpi.loading')
    expect(mountPaper({ statsPhase: 'loading' }).get('[data-testid="usage-avg-dur"]').text()).toBe('2.40s')
  })

  it('folds the trend under a result filter and says what it leaves out', () => {
    const w = mountPaper({ filters: { result: 3 } })
    expect(w.get('[data-testid="usage-trend-caveat"]').text()).toContain('admin.insight.usage.trend.result')
    expect(w.find('.ux-trend').classes()).toContain('is-trend-off')
  })

  it('filters the table by a requested model (again clears it) and by a group; the ungrouped row is inert', async () => {
    const w = mountPaper()
    await w.get('.mrow[data-id="claude-a"]').trigger('click')
    expect(w.emitted('filter')?.[0]).toEqual([{ model: 'claude-a' }])
    const w2 = mountPaper({ filters: { model: 'claude-a' } })
    expect(w2.get('.mrow[data-id="claude-a"]').classes()).toContain('is-on')
    await w2.get('.mrow[data-id="claude-a"]').trigger('click')
    expect(w2.emitted('filter')?.[0]).toEqual([{ model: undefined }])
    await w.get('.ux-dist .seg__opt[data-value="group"]').trigger('click')
    await w.get('.mrow[data-id="3"]').trigger('click')
    expect(w.emitted('filter')?.[1]).toEqual([{ group_id: 3 }])
    expect(w.get('.mrow[data-id="0"]').element.tagName).toBe('DIV')
  })

  it('opens the users behind an upstream model in the drawer, by the metric\'s sort and with the page filters', async () => {
    api.getUserBreakdown.mockResolvedValue({ users: [{ user_id: 7, email: 'u@example.com', requests: 3, input_tokens: 0, output_tokens: 0, cache_tokens: 0, total_tokens: 40, cost: 1, actual_cost: 1, account_cost: 0 }] })
    const w = mountPaper({ modelSource: 'upstream' })
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenCalledWith(expect.objectContaining({ model: 'up-x', model_source: 'upstream', sort_by: 'total_tokens', limit: 50, user_id: 7, start_date: today }))
    expect(document.body.textContent).toContain('u@example.com')
    expect(w.emitted('filter')).toBeUndefined()
  })
})
