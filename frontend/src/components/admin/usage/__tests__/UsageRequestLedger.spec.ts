// Backend 0.6.5 lists administrator usage by request: unbilled (failed / canceled) requests sit between usage rows,
// rows carry a result and a switch count.
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import UsageTable from '../UsageTable.vue'

vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
}))

describe('UsageTable — request rows', () => {
  const usageRow = {
    id: 5, source: 'usage', result: 2, switches: 2, request_id: 'r-usage', model: 'gpt-6.1-sol', account: { id: 1, name: 'acc-1' },
    input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, cache_creation_tokens: 0, actual_cost: 0.01, total_cost: 0.01,
    rate_multiplier: 1, account_rate_multiplier: 1, billing_mode: 'token', image_count: 0
  }
  const unbilledRow = {
    id: 5, source: 'unbilled', result: 3, switches: 0, request_id: 'r-unbilled', model: 'gpt-6.1-sol', account: null,
    input_tokens: null, output_tokens: null, cache_read_tokens: null, cache_creation_tokens: null, actual_cost: null, total_cost: null,
    rate_multiplier: null, account_rate_multiplier: null, billing_mode: 'token', image_count: 0
  }
  const DataTableStub = {
    props: ['data', 'rowKey'],
    template: `<div><div v-for="row in data" :key="rowKey(row)" :data-key="rowKey(row)">
      <slot name="cell-account" :row="row" /><slot name="cell-result" :row="row" /><slot name="cell-switches" :row="row" /><slot name="cell-tokens" :row="row" /><slot name="cell-cost" :row="row" />
    </div></div>`
  }
  const mountTable = () => mount(UsageTable, {
    props: { data: [usageRow, unbilledRow] as never, columns: [] },
    global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } }
  })

  it('keys rows by source and id, since usage and unbilled ids are separate sequences', () => {
    expect(mountTable().findAll('[data-key]').map((el) => el.attributes('data-key'))).toEqual(['usage:5', 'unbilled:5'])
  })

  // Round 18 (G1): the result and the switch count are columns of their own (optional), not marks under the account.
  it('writes the result and the switch count in their own columns, the account alone', () => {
    const [usage, unbilled] = mountTable().findAll('[data-key]')
    expect(usage.get('[data-testid="usage-account"]').text()).toBe('acc-1')
    expect(usage.find('[data-testid="usage-request-marks"]').exists()).toBe(false)
    expect(usage.get('[data-testid="usage-result"]').text()).toBe('admin.usage.resultRescued')
    expect(usage.get('[data-testid="usage-result"]').attributes('data-tone')).toBe('warn')
    expect(usage.get('[data-testid="usage-switches"]').text()).toBe('2')
    expect(unbilled.get('[data-testid="usage-result"]').text()).toBe('admin.usage.resultFailed')
    expect(unbilled.get('[data-testid="usage-result"]').attributes('data-tone')).toBe('err')
  })

  it('shows a dash instead of zero tokens and cost for a request without a bill, its result word in the tip', () => {
    const [usage, unbilled] = mountTable().findAll('[data-key]')
    expect(unbilled.get('[data-testid="usage-unbilled"]').text()).toBe('—')
    expect(unbilled.get('[data-testid="usage-unbilled"]').attributes('title')).toBeTruthy()
    expect(unbilled.text()).not.toContain('$0.000000')
    expect(usage.find('[data-testid="usage-unbilled"]').exists()).toBe(false)
    expect(usage.text()).toContain('$0.010000')
  })
})
