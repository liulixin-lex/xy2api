// Mobile list plan (step 1): the user usage page's errors tab, a table at every width, its columns and row action as
// they were.
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import UserErrorRequestsTable from '../UserErrorRequestsTable.vue'

const { getDetail } = vi.hoisted(() => ({ getDetail: vi.fn() }))
vi.mock('@/api/usage', async () => ({ ...(await vi.importActual<typeof import('@/api/usage')>('@/api/usage')), getMyErrorDetail: getDetail }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

describe('UserErrorRequestsTable layout', () => {
  it('keeps its rows opening their detail', () => {
    const DataTableStub = { name: 'DataTable', props: { clickableRows: Boolean }, template: '<div />' }
    const wrapper = mount(UserErrorRequestsTable, {
      props: { rows: [], total: 0, loading: false, page: 1, pageSize: 20 },
      global: { stubs: { DataTable: DataTableStub, Pagination: true, UserErrorDetailModal: true } },
    })
    const table = wrapper.findComponent(DataTableStub)
    expect(table.props('clickableRows')).toBe(true)
  })

  // Re-review item 1, batch 4 wrote the key name whole. Round 18 (G1/G4): the name inside the column's 150px cap, never
  // cut; R18 fix (R-render #5): a key name is a NAME its owner wrote — it breaks at a space, after a "-" or before a
  // bracket, never inside a word or brackets (「测试 key（临时，周五删除）」 spilled 14px out of the phone's frozen cell
  // as one slug piece); a deleted key is a small mark after it.
  it('writes the key name whole at its natural breaks, the deleted mark after it', () => {
    const cjk = mount(UserErrorRequestsTable, {
      props: { rows: [{ id: 2, created_at: '2026-06-05T23:59:50Z', key_name: '测试 key（临时，周五删除）', status_code: 502 } as never], total: 1, loading: false, page: 1, pageSize: 20 },
      global: { stubs: { Pagination: true, UserErrorDetailModal: true, Teleport: true } },
    })
    const bt = cjk.get('[data-testid="error-key-cell"] .bt')
    expect(bt.classes()).toContain('bt--name')
    // pieces: 测试 · key · （临时，周五删除） — the bracket whole, a break before it
    expect(bt.findAll('.bt-seg').map((s) => s.text())).toEqual(['测试', 'key', '（临时，周五删除）'])
    expect(bt.text().replace(/\u200b/g, '')).toBe('测试 key（临时，周五删除）')
    const name = 'production-key-for-the-billing-and-analytics-pipeline-with-a-very-long-name-xyz'
    const wrapper = mount(UserErrorRequestsTable, {
      props: { rows: [{ id: 1, created_at: '2026-06-05T23:59:50Z', key_name: name, key_deleted: true, status_code: 502 } as never], total: 1, loading: false, page: 1, pageSize: 20 },
      global: { stubs: { Pagination: true, UserErrorDetailModal: true, Teleport: true } },
    })
    const cell = wrapper.get('[data-testid="error-key-cell"]')
    expect(cell.html()).not.toContain('truncate')
    expect(cell.text()).toBe(`${name}usage.errors.keyDeleted`)
    expect(cell.get('[data-testid="error-key-deleted"]').classes()).toContain('ue-mark')
    expect(wrapper.get('[data-testid="error-status"]').attributes('data-tone')).toBe('err')
  })

  // Round 18 (G1/G5): the inbound path without its label, the IP and its region apart, the time over its date; a
  // message longer than two lines of its column opens the detail instead of making the row tall.
  it('writes one field a column, and sends a long message to the detail', async () => {
    const row = {
      id: 3, created_at: '2026-06-05T23:59:50Z', key_name: 'k', model: 'claude-haiku-4-5-20251001', inbound_endpoint: '/v1/messages',
      client_ip: '1.2.3.4', status_code: 429, category: 'rate_limit', message: `limited ${'y'.repeat(300)}`,
    }
    const wrapper = mount(UserErrorRequestsTable, {
      props: { rows: [row as never], total: 1, loading: false, page: 1, pageSize: 20, visibleColumnKeys: ['key_name', 'model', 'endpoint', 'client_ip', 'ip_geo', 'status', 'message', 'created_at'] },
      global: { stubs: { Pagination: true, UserErrorDetailModal: true, Teleport: true } },
    })
    expect(wrapper.get('[data-testid="error-endpoint"]').text()).toBe('/v1/messages')
    expect(wrapper.text()).not.toContain('usage.inbound:')
    expect(wrapper.get('[data-testid="error-ip"]').text()).toBe('1.2.3.4')
    expect(wrapper.get('[data-testid="error-time"]').findAll('span')).toHaveLength(2)
    const status = wrapper.findAll('thead th').find((th) => th.text().includes('usage.errors.status'))!
    expect(status.classes().join(' ')).toMatch(/text-right/)
    expect(wrapper.find('[data-testid="error-message"]').exists()).toBe(false)
    await wrapper.get('[data-testid="error-message-long"]').trigger('click')
    const modal = wrapper.findComponent({ name: 'UserErrorDetailModal' })
    expect(modal.attributes('show')).toBe('true')
    expect(modal.attributes('errorid') ?? modal.attributes('error-id')).toBe('3')
  })

  // Second re-review: on a touch screen the cut name has no tip; a tap on the row opens the detail with the whole name.
  it('opens the row\'s detail on a click, the whole key name in it', async () => {
    const name = 'production-key-for-the-billing-and-analytics-pipeline-with-a-very-long-name-xyz'
    const row = { id: 7, created_at: '2026-06-05T23:59:50Z', key_name: name, key_deleted: false, model: 'gpt-6.1-sol', status_code: 502, category: 'upstream' }
    getDetail.mockResolvedValueOnce(row)
    const wrapper = mount(UserErrorRequestsTable, {
      props: { rows: [row as never], total: 1, loading: false, page: 1, pageSize: 20 },
      global: { stubs: { Pagination: true, Teleport: true } },
      attachTo: document.body,
    })
    expect(wrapper.find('[data-testid="error-detail-key"]').exists()).toBe(false)
    await wrapper.get('tbody tr').trigger('click')
    await flushPromises()
    expect(getDetail).toHaveBeenCalledWith(7)
    expect(document.querySelector('[data-testid="error-detail-key"] p')?.textContent?.trim()).toBe(name)
    wrapper.unmount()
  })

  // Browser acceptance (step 1), items 5 and 6: a details column frozen on the right, whatever columns are chosen; its
  // header an icon named for screen readers, its 40px button opening the row's detail.
  it('adds a 44px details column after the chosen ones, its button opening the detail', async () => {
    getDetail.mockResolvedValueOnce({ id: 3, created_at: '2026-06-05T23:59:50Z', key_name: 'k', key_deleted: false, status_code: 500, category: 'upstream' })
    const wrapper = mount(UserErrorRequestsTable, {
      props: { rows: [{ id: 3, created_at: '2026-06-05T23:59:50Z', key_name: 'k', key_deleted: false } as never], total: 1, loading: false, page: 1, pageSize: 20, visibleColumnKeys: ['key_name', 'status'] },
      global: { stubs: { Pagination: true, Teleport: true, Icon: true } },
      attachTo: document.body,
    })
    // Round 18 (G2): the table's blank before the frozen details column is not a column of its own.
    const ths = wrapper.findAll('th').filter((th) => !th.classes().includes('dt-filler'))
    expect(ths).toHaveLength(3)
    expect(ths[2].classes()).toEqual(expect.arrayContaining(['w-11', 'min-w-11', '!px-0']))
    const header = ths[2].get('[data-testid="error-detail-header"]')
    expect(header.attributes('role')).toBe('img')
    expect(header.attributes('aria-label')).toBe('usage.errors.detail.button')
    const button = wrapper.get('[data-testid="error-detail-open"]')
    expect(button.classes()).toEqual(expect.arrayContaining(['h-10', 'w-10']))
    expect(button.attributes('aria-label')).toBe('usage.errors.detail.open')
    await button.trigger('click')
    await flushPromises()
    expect(getDetail).toHaveBeenLastCalledWith(3)
    wrapper.unmount()
  })
})
