// Batch 4: the user usage page asks UsageTable for the redesign's two-line cells (`two-line`): key over group, model
// over type and reasoning, first token over duration, in ink; no coloured badges.
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

import UsageTable from '@/components/admin/usage/UsageTable.vue'

const row = {
  id: 7,
  request_id: 'req-7',
  model: 'gpt-6-astra',
  reasoning_effort: 'high',
  api_key: { name: 'workspace' },
  group: { name: 'GPT team' },
  group_id: 3,
  request_type: 'stream',
  stream: true,
  native_compaction_v2: false,
  billing_mode: 'token',
  input_tokens: 1470,
  output_tokens: 610,
  cache_creation_tokens: 0,
  cache_read_tokens: 0,
  cache_creation_5m_tokens: 0,
  cache_creation_1h_tokens: 0,
  input_cost: 0.001,
  output_cost: 0.002,
  cache_creation_cost: 0,
  cache_read_cost: 0,
  total_cost: 0.0052,
  actual_cost: 0.0052,
  rate_multiplier: 1,
  first_token_ms: 420,
  duration_ms: 3110,
  image_count: 0,
  created_at: '2026-11-29T03:43:04Z'
}

const columns = ['api_key', 'model', 'group', 'stream', 'billing_mode', 'tokens', 'cost', 'latency', 'created_at'].map((key) => ({ key, label: key }))

function mountTable(twoLine: boolean) {
  return mount(UsageTable, {
    props: { data: [row] as never, loading: false, columns, viewer: 'user', twoLine, showAccountBilling: false, showUpstreamEndpoint: false },
    global: { stubs: { Teleport: true, IpGeoCell: true } }
  })
}

describe('UsageTable two-line cells on the user page', () => {
  it('writes the key over its group and the model over its type and reasoning', () => {
    const w = mountTable(true)
    const key = w.get('[data-testid="usage-key-cell"]')
    expect(key.get('.cell2__main').text()).toBe('workspace')
    expect(key.get('.cell2__sub').text()).toBe('GPT team')
    const model = w.get('[data-testid="usage-model-steps"]')
    expect(model.get('.cell2__main').text()).toBe('gpt-6-astra')
    expect(model.get('.cell2__sub').text()).toContain('usage.stream')
  })

  it('reads the latency as the first token over the duration, the cost over its standard', () => {
    const w = mountTable(true)
    expect(w.get('[data-testid="usage-latency-first-token"]').text()).toBe('420ms')
    expect(w.get('[data-testid="usage-latency-duration"]').text()).toContain('3.11s')
    expect(w.get('[data-testid="usage-token-cell"]').classes()).toContain('cell2')
    expect(w.text()).toContain('admin.insight.usage.cell.standard')
  })

  it('draws no coloured badges for the group, type and billing mode', () => {
    const w = mountTable(true)
    expect(w.find('.bg-indigo-100').exists()).toBe(false)
    expect(w.get('[data-testid="request-type-badge"]').classes()).not.toContain('rounded')
    expect(mountTable(false).find('.bg-indigo-100').exists()).toBe(true)
  })
})
