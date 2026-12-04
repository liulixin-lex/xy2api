// Round 9 (owner, 11-29): the user usage page is back on the original columns and cells: the group, type and billing
// mode as coloured badges; the latency as first token, total duration and average TPS beside a bar graded by speed.
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

import UsageTable from '@/components/admin/usage/UsageTable.vue'
import { userUsageColumns } from '@/components/admin/usage/usageColumns'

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

// Round 18: the page's own default columns (D4): API 密钥 | 模型 | 入站端点 | 分组 | 类型 | Token | 费用 | 延迟 | 时间, plus 计费模式.
const columns = userUsageColumns((key) => key, { tokenSpeed: false })
  .filter((col) => ['api_key', 'model', 'inbound_endpoint', 'group', 'stream', 'billing_mode', 'tokens', 'cost', 'latency', 'created_at'].includes(col.key))

function mountTable() {
  return mount(UsageTable, {
    props: { data: [row] as never, loading: false, columns, viewer: 'user', showAccountBilling: false, showUpstreamEndpoint: false },
    global: { stubs: { Teleport: true, IpGeoCell: true } }
  })
}

describe('UsageTable original cells on the user page', () => {
  it('writes the key and the model as they are, and the group, type and billing mode as coloured badges', () => {
    const w = mountTable()
    expect(w.text()).toContain('workspace')
    expect(w.get('[data-testid="usage-model-steps"]').text()).toBe('gpt-6-astra')
    expect(w.find('.group-badge__name').text()).toBe('GPT team')
    // round 11 (P2): the request type is a tag in its category colour (components/admin/tone.ts), a stream sky
    expect(w.get('[data-testid="request-type-badge"]').classes()).toContain('cat-tag')
    expect(w.get('[data-testid="request-type-badge"]').attributes('data-cat')).toBe('1')
  })

  // Round 18: two lines (first token, duration) under the same short labels as the admin list; the output speed is the
  // optional 输出速度 column.
  it('reads the latency as first token and duration beside the graded bar', () => {
    const w = mountTable()
    const grid = w.get('[data-testid="usage-latency-cell"] > div')
    expect(grid.findAll(':scope > span').map((s) => s.text())).toEqual(['usage.latencyFirstToken', '420ms', 'usage.duration', '3.11s'])
    expect(w.get('[data-testid="usage-latency-first-token"]').classes()).toContain('text-(--lat-good)')
    expect(w.get('[data-testid="usage-latency-cell"] > span[aria-hidden="true"]').classes()).toEqual(expect.arrayContaining(['from-(--lat-good-bar)', 'to-(--lat-good-bar)']))
  })

  it('writes the input and output on one line and the charge in green, with no account cost', () => {
    const w = mountTable()
    expect(w.get('[data-testid="usage-token-cell"] .ut-fig__line').text()).toBe('1,470610')
    expect(w.findAll('[data-testid="usage-token-cell"] .ut-fig__line').length).toBeLessThanOrEqual(2)
    expect(w.get('[data-testid="usage-cost-cell"]').text()).toContain('$0.005200')
    expect(w.find('[data-testid="usage-account-billed"]').exists()).toBe(false)
  })
})
