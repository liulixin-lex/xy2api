import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import UsageCleanupDialog from '../UsageCleanupDialog.vue'
import Pagination from '@/components/common/Pagination.vue'

const { listCleanupTasks, showError } = vi.hoisted(() => ({ listCleanupTasks: vi.fn(), showError: vi.fn() }))
vi.mock('@/components/admin/usage/UsageFilters.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/api/admin/usage', () => ({ adminUsageAPI: { listCleanupTasks } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
enableAutoUnmount(afterEach)
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })
const page = (number: number) => ({ items: [{ id: number, status: 'succeeded', deleted_rows: number, filters: {} }], total: 15, page: number, page_size: 5 })
async function openDialog() {
  listCleanupTasks.mockResolvedValueOnce(page(1))
  const wrapper = mount(UsageCleanupDialog, {
    props: { show: false, filters: {}, startDate: '2026-09-01', endDate: '2026-09-02' },
    global: { stubs: { BaseDialog: { template: '<div><slot/><slot name="footer"/></div>' }, UsageFilters: true, ConfirmDialog: true, Pagination: true } },
  })
  await wrapper.setProps({ show: true })
  await flushPromises()
  return wrapper
}

describe('cleanup task pagination', () => {
  it.each(['success', 'failure'])('ignores an older page request that completes with %s', async (outcome) => {
    const wrapper = await openDialog()
    let resolve!: (value: object) => void
    let reject!: (error: Error) => void
    listCleanupTasks.mockImplementationOnce(() => new Promise((res, rej) => { resolve = res; reject = rej }))
    wrapper.findComponent(Pagination).vm.$emit('update:page', 2)
    await flushPromises()
    listCleanupTasks.mockResolvedValueOnce(page(3))
    wrapper.findComponent(Pagination).vm.$emit('update:page', 3)
    await flushPromises()
    if (outcome === 'success') resolve(page(2))
    else reject(new Error('old failure'))
    await flushPromises()
    expect(wrapper.findComponent(Pagination).props('page')).toBe(3)
    expect(wrapper.text()).toContain('#3')
    expect(showError).not.toHaveBeenCalled()
  })

  it('ignores a pending result after the dialog is closed and reopened', async () => {
    const wrapper = await openDialog()
    let resolve!: (value: object) => void
    listCleanupTasks.mockImplementationOnce(() => new Promise(res => { resolve = res }))
    wrapper.findComponent(Pagination).vm.$emit('update:page', 2)
    await flushPromises()
    await wrapper.setProps({ show: false })
    listCleanupTasks.mockResolvedValueOnce(page(1))
    await wrapper.setProps({ show: true })
    await flushPromises()
    resolve(page(2))
    await flushPromises()
    expect(wrapper.findComponent(Pagination).props('page')).toBe(1)
    expect(wrapper.text()).toContain('#1')
  })
})

// Round 18 (G1/G3): the task list is a table, a column each — id, state, range, deleted rows (right-aligned), created,
// the cancel button at the right; a failed task's error on its own line under its row.
describe('cleanup task list columns', () => {
  it('writes each task field in its own column, the deleted rows right-aligned', async () => {
    listCleanupTasks.mockResolvedValueOnce({
      items: [
        { id: 7, status: 'failed', deleted_rows: 12345, filters: { start_time: '2026-09-01T00:00:00Z', end_time: '2026-09-02T00:00:00Z' }, created_at: '2026-09-03T08:00:00Z', error_message: 'db timeout' },
      ],
      total: 1, page: 1, page_size: 5,
    })
    const wrapper = mount(UsageCleanupDialog, {
      props: { show: false, filters: {}, startDate: '2026-09-01', endDate: '2026-09-02' },
      global: { stubs: { BaseDialog: { template: '<div><slot/><slot name="footer"/></div>' }, UsageFilters: true, ConfirmDialog: true, Pagination: true } },
    })
    await wrapper.setProps({ show: true })
    await flushPromises()
    const table = wrapper.get('[data-testid="cleanup-tasks"]')
    expect(table.findAll('thead th').map((th) => th.text())).toEqual(['ID', 'common.status', 'admin.usage.cleanup.range', 'admin.usage.cleanup.deletedRows', 'admin.usage.cleanup.createdAt', '', 'common.actions'])
    const cells = table.findAll('tbody tr')[0].findAll('td')
    expect(cells[0].text()).toBe('#7')
    expect(cells[3].text()).toBe((12345).toLocaleString())
    expect(cells[3].classes()).toContain('is-num')
    expect(table.findAll('thead th')[3].classes()).toContain('is-num')
    expect(table.get('.ucd-tasks__err').text()).toBe('db timeout')
  })
})
