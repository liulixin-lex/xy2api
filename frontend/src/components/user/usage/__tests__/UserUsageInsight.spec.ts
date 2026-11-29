import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}:${JSON.stringify(p)}` : key), locale: ref('zh') })
}))

import UserUsageInsight from '../UserUsageInsight.vue'
import { FlowList } from '@/components/viz'
import UiSegmented from '@/components/ui/UiSegmented.vue'

const stats = {
  total_requests: 352, total_input_tokens: 2_000_000, total_output_tokens: 452_000, total_cache_tokens: 0, total_cache_read_tokens: 0,
  total_cache_creation_tokens: 10_800, total_tokens: 2_568_000, total_cost: 3.89, total_actual_cost: 3.89, average_duration_ms: 10_800,
  endpoints: [{ endpoint: '/v1/messages', requests: 200, total_tokens: 1, cost: 1, actual_cost: 1 }]
}
const model = (name: string, tokens: number) => ({
  model: name, requests: 10, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: tokens, cost: 1, actual_cost: 1
})

function mountInsight(filters: { model?: string | null; group_id?: number | null } = {}) {
  return mount(UserUsageInsight, {
    props: {
      stats: stats as never,
      trend: [],
      yesterday: null,
      range: 'today',
      span: { start: '2026-11-29', end: '2026-11-29' },
      gran: 'hour',
      now: Date.now(),
      rangeText: '今天',
      models: [model('gpt-6-astra', 670_000), model('claude-sonnet-4-8', 645_000)],
      modelsLoading: false,
      groups: [{ group_id: 3, group_name: 'GPT team', requests: 1, total_tokens: 1, cost: 1, actual_cost: 1 }, { group_id: 0, group_name: '', requests: 1, total_tokens: 1, cost: 1, actual_cost: 1 }] as never,
      endpoints: stats.endpoints as never,
      filters,
      metric: 'tokens',
      mode: 'none'
    }
  })
}

describe('UserUsageInsight', () => {
  it('shows the range figures and the average duration as a static cell', () => {
    const w = mountInsight()
    expect(w.get('[data-kpi="dur"]').text()).toContain('10.8')
    expect(w.get('[data-kpi="dur"]').text()).toContain('352')
    expect(w.get('[data-kpi="requests"]').text()).toContain('userInsight.usage.tokPerReq')
  })

  // Round 9: the average duration's figure takes the list's latency ink for its speed tier (userUsage.css).
  it('marks the paper with the average duration\'s speed tier', () => {
    expect(mountInsight().get('[data-testid="uu-insight"]').attributes('data-dur-sev')).toBe('good')
  })

  it('a model row filters the list, again clears it', async () => {
    const w = mountInsight()
    const rows = w.findComponent(FlowList).props('rows') as Array<{ id: string; act: string }>
    expect(rows.map((r) => r.id)).toEqual(['gpt-6-astra', 'claude-sonnet-4-8'])
    w.findComponent(FlowList).vm.$emit('pick', rows[0], document.body)
    expect(w.emitted('filter')![0]).toEqual([{ model: 'gpt-6-astra' }])
    await w.setProps({ filters: { model: 'gpt-6-astra' } })
    w.findComponent(FlowList).vm.$emit('pick', rows[0], document.body)
    expect(w.emitted('filter')![1]).toEqual([{ model: undefined }])
  })

  it('groups filter by id; the ungrouped row and endpoints are readings only', async () => {
    const w = mountInsight()
    const seg = w.findAllComponents(UiSegmented).find((s) => s.attributes('data-testid') === 'uu-dist')!
    seg.vm.$emit('update:modelValue', 'group')
    await w.vm.$nextTick()
    const groups = w.findComponent(FlowList).props('rows') as Array<{ id: string; act: string }>
    expect(Object.fromEntries(groups.map((r) => [r.id, r.act]))).toEqual({ 3: 'filter', 0: 'none' })
    w.findComponent(FlowList).vm.$emit('pick', groups.find((r) => r.id === '3'), document.body)
    expect(w.emitted('filter')![0]).toEqual([{ group_id: 3 }])
    seg.vm.$emit('update:modelValue', 'endpoint')
    await w.vm.$nextTick()
    expect((w.findComponent(FlowList).props('rows') as Array<{ act: string }>).every((r) => r.act === 'none')).toBe(true)
  })
})
