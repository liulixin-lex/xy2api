const ipGeoMocks = vi.hoisted(() => ({
  getEntry: vi.fn(() => ({ status: 'idle' as const })),
  fetchOne: vi.fn(),
  fetchBatch: vi.fn(),
}))

vi.mock('@/utils/ipGeoLookup', () => ipGeoMocks)
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
    }),
  }
})

import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import zh from '@/i18n/locales/zh/admin/resilience'
import en from '@/i18n/locales/en/admin/resilience'
import UsageTable from '../UsageTable.vue'

// Availability fallback is internal routing: only the admin usage page shows
// "fallback: origin → serving group"; users see their own group only.
const DataTableGroupStub = {
  props: ['data', 'columns'],
  template: `
    <div>
      <div v-for="row in data" :key="row.request_id" :data-request-id="row.request_id">
        <slot name="cell-group" :row="row" />
        <slot v-if="columns.some(col => col.key === 'served_group')" name="cell-served_group" :row="row" />
      </div>
    </div>
  `,
}

const baseRow = {
  model: 'gpt-6',
  actual_cost: 0.1,
  total_cost: 0.1,
  rate_multiplier: 1,
  input_tokens: 1,
  output_tokens: 1,
  cache_creation_tokens: 0,
  cache_read_tokens: 0,
  cache_creation_5m_tokens: 0,
  cache_creation_1h_tokens: 0,
  cache_ttl_overridden: false,
}

const rows = [
  { ...baseRow, request_id: 'req-fallback', group_id: 8, group: { id: 8, name: 'Backup' }, origin_group_id: 3, origin_group_name: 'Main' },
  { ...baseRow, request_id: 'req-plain', group_id: 3, group: { id: 3, name: 'Main' } },
]

function mountTable(props: Record<string, unknown> = {}) {
  return mount(UsageTable, {
    props: { data: rows, loading: false, columns: [], ...props },
    global: { stubs: { DataTable: DataTableGroupStub, Icon: true, Teleport: true } },
  })
}

describe('UsageTable availability fallback marker', () => {
  it('shows "fallback: origin → serving group" when the admin page asks for it', () => {
    const wrapper = mountTable({ viewer: 'admin', showFallbackOrigin: true })
    const markers = wrapper.findAll('[data-testid="usage-fallback-marker"]')
    expect(markers).toHaveLength(1)
    const marker = wrapper.get('[data-request-id="req-fallback"]').get('[data-testid="usage-fallback-marker"]')
    // Round 18 (G2): a small named turn mark after the capsule, not a word; its tip says which group served it and why
    expect(marker.classes()).toContain('ut-fb')
    expect(marker.attributes('role')).toBe('img')
    expect(marker.attributes('aria-label')).toBe('admin.usage.cols.fallbackMark')
    expect(marker.text()).toBe('')
    expect(marker.attributes('title')).toBe('admin.usage.cols.fallbackMark · admin.resilience.usage.fallback:{"group":"Backup"}\nadmin.resilience.usage.fallbackTitle')
    expect(wrapper.get('[data-request-id="req-fallback"]').text()).toContain('Main')
  })

  it('never shows the fallback to users, even if an older server still sends the origin fields', () => {
    const wrapper = mountTable()
    expect(wrapper.find('[data-testid="usage-fallback-marker"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('admin.resilience.usage.fallback')
    expect(wrapper.get('[data-request-id="req-plain"]').text()).toBe('Main')
  })

  // Review item 5: the marker compares the two groups; the origin label stays as the main label.
  it.each([
    ['the same group', { group_id: 3, group: { id: 3, name: 'Main' }, origin_group_id: 3, origin_group_name: 'Main', fallback: true }],
    ['no serving group', { group_id: null, group: undefined, origin_group_id: 3, origin_group_name: 'Main' }]
  ])('shows no cross-group marker for %s, keeping the original group as the label', (_, patch) => {
    const wrapper = mountTable({ showFallbackOrigin: true, data: [{ ...baseRow, request_id: 'req-x', ...patch }] })
    const row = wrapper.get('[data-request-id="req-x"]')
    expect(row.find('[data-testid="usage-fallback-marker"]').exists()).toBe(false)
    expect(row.text()).toBe('Main')
    expect(row.text()).not.toContain('#null')
  })

  // Round 15 (the owner's admin usage page: every group capsule grey, no icon, no rate): the server records the
  // requested group on every row, the serving one too. A row served by the group it asked for shows that group in full.
  it('round 19: paints requested and serving groups indigo and keeps the known platform mark and rate', () => {
    const served = { id: 3, name: 'Main', platform: 'openai', rate_multiplier: 0.5, subscription_type: 'standard' }
    const wrapper = mountTable({
      viewer: 'admin',
      columns: [{ key: 'served_group', label: 'Serving group' }],
      showFallbackOrigin: true,
      data: [
        { ...baseRow, request_id: 'req-same', group_id: 3, group: served, origin_group_id: 3, origin_group_name: 'Main' },
        { ...baseRow, request_id: 'req-cross', group_id: 8, group: { ...served, id: 8, name: 'Backup' }, origin_group_id: 3, origin_group_name: 'Main' },
      ],
    })
    const same = wrapper.get('[data-request-id="req-same"] .group-badge')
    expect(same.attributes('data-cat')).toBe('6')
    expect(same.attributes('data-pf')).toBeUndefined()
    expect(same.find('.group-badge__icon').exists()).toBe(true)
    expect(same.text()).toContain('0.5x')
    // A real fallback still shows its origin by name, beside the marker (the row carries no more of the origin)
    const cross = wrapper.get('[data-request-id="req-cross"] .group-badge')
    expect(cross.attributes('data-cat')).toBe('6')
    expect(cross.attributes('data-pf')).toBeUndefined()
    expect(cross.text()).toBe('Main')
    const serving = wrapper.get('[data-request-id="req-cross"] [data-testid="usage-served-group-cell"] .group-badge')
    expect(serving.attributes('data-cat')).toBe('6')
    expect(serving.attributes('data-platform')).toBe('openai')
    expect(serving.text()).toContain('Backup')
    expect(wrapper.find('[data-request-id="req-cross"] [data-testid="usage-fallback-marker"]').exists()).toBe(true)
  })

  it('names a row served by the group it asked for by that group, even without the origin\'s name', () => {
    const wrapper = mountTable({
      viewer: 'admin',
      showFallbackOrigin: true,
      data: [{ ...baseRow, request_id: 'req-noname', group_id: 3, group: { id: 3, name: 'Main', platform: 'openai', rate_multiplier: 1 }, origin_group_id: 3, origin_group_name: '' }],
    })
    expect(wrapper.get('[data-request-id="req-noname"] .group-badge__name').text()).toBe('Main')
  })

  it.each([['zh', zh, '按兜底分组计费'], ['en', en, 'billed by the fallback group']])('%s explains fallback pricing', (_, messages, billed) => {
    const title = messages.resilience.usage.fallbackTitle
    expect(title).toContain(billed)
  })
})
