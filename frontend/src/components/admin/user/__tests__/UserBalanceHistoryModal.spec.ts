import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { AdminUser } from '@/types'
import UserBalanceHistoryModal from '../UserBalanceHistoryModal.vue'

const mocks = vi.hoisted(() => ({ getUserBalanceHistory: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { users: mocks } }))
vi.mock('@/utils/format', () => ({ formatDateTime: () => 'date' }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
const copy = vi.hoisted(() => ({ copyToClipboard: vi.fn() }))
vi.mock('@/composables/useClipboard', async () => {
  const { ref } = await import('vue')
  return { useClipboard: () => ({ copied: ref(false), copiedKey: ref(null), copyToClipboard: copy.copyToClipboard }) }
})
enableAutoUnmount(afterEach)
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => vi.restoreAllMocks())
function result(id: number) {
  return { items: [{ id, type: 'admin_balance', value: id, notes: `History ${id}` }], total: 1, total_recharged: id }
}
function deferred() {
  let resolve!: (value: ReturnType<typeof result>) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<ReturnType<typeof result>>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
async function openDialog() {
  const wrapper = mount(UserBalanceHistoryModal, {
    props: { show: false, user: { id: 1, email: 'one@example.com', balance: 1 } as AdminUser },
    global: { stubs: { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' }, Icon: true, Select: true } }
  })
  await wrapper.setProps({ show: true })
  return wrapper
}

describe('UserBalanceHistoryModal request ordering', () => {
  it('keeps the new user history when an old response finishes later', async () => {
    const old = deferred()
    mocks.getUserBalanceHistory.mockReturnValueOnce(old.promise).mockResolvedValueOnce(result(20))
    const wrapper = await openDialog()
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true, user: { id: 2, email: 'two@example.com', balance: 2 } as AdminUser })
    await flushPromises()
    old.resolve(result(10))
    await flushPromises()
    expect(wrapper.text()).toContain('History 20')
    expect(wrapper.text()).not.toContain('History 10')
    expect(wrapper.text()).toContain('$20.00')
  })

  it('does not end the current filter loading state when an old request finishes', async () => {
    const old = deferred()
    const current = deferred()
    mocks.getUserBalanceHistory.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const wrapper = await openDialog()
    wrapper.findComponent({ name: 'Select' }).vm.$emit('change', 'balance')
    await flushPromises()
    old.resolve(result(10))
    await flushPromises()
    expect(wrapper.find('svg.animate-spin').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('History 10')
    current.resolve(result(20))
    await flushPromises()
    expect(wrapper.find('svg.animate-spin').exists()).toBe(false)
    expect(wrapper.text()).toContain('History 20')
  })

  it.each(['close', 'unmount'])('ignores failures after %s', async (action) => {
    const pending = deferred()
    mocks.getUserBalanceHistory.mockReturnValueOnce(pending.promise)
    const wrapper = await openDialog()
    if (action === 'close') await wrapper.setProps({ show: false })
    else wrapper.unmount()
    pending.reject(new Error('Stale error'))
    await flushPromises()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('still reports current failures and ends loading', async () => {
    const error = new Error('Current error')
    mocks.getUserBalanceHistory.mockRejectedValueOnce(error)
    const wrapper = await openDialog()
    await flushPromises()
    expect(console.error).toHaveBeenCalledWith('Failed to load balance history:', error)
    expect(wrapper.find('svg.animate-spin').exists()).toBe(false)
  })
})

// Round 18 (inventory /admin/users · 余额记录, G1, G4): a table, a field a column; the redeem code whole (until round 18
// its first 8 characters and "...") and copied on a click.
describe('UserBalanceHistoryModal table', () => {
  it('lists time, type, change, the whole redeem code and the notes, a column each', async () => {
    const code = 'ABCDEFGH12345678ABCDEFGH12345678'
    mocks.getUserBalanceHistory.mockResolvedValue({
      items: [
        { id: 1, type: 'balance', value: 10, code, notes: 'promo' },
        { id: 2, type: 'admin_balance', value: -5, code: '', notes: '' }
      ],
      total: 2,
      total_recharged: 10
    })
    const wrapper = await openDialog()
    await flushPromises()
    const heads = wrapper.findAll('[data-test="balance-history-table"] thead th').map((th) => th.text())
    expect(heads).toEqual([
      'admin.users.balanceHistoryColumns.time', 'admin.users.balanceHistoryColumns.type', 'admin.users.balanceHistoryColumns.change',
      'admin.users.balanceHistoryColumns.code', 'admin.users.balanceHistoryColumns.notes'
    ])
    const button = wrapper.get('[data-test="balance-history-code"]')
    expect(button.text()).toBe(code)
    expect(wrapper.text()).not.toContain('...')
    await button.trigger('click')
    expect(copy.copyToClipboard).toHaveBeenCalledWith(code)
    // The change is right-aligned under a right-aligned header.
    expect(wrapper.findAll('thead th')[2].classes()).toContain('bh-r')
    expect(wrapper.findAll('tbody tr')[0].findAll('td')[2].classes()).toContain('bh-r')
    // An admin adjustment says so in the code column.
    expect(wrapper.findAll('tbody tr')[1].findAll('td')[3].text()).toBe('redeem.adminAdjustment')
  })
})
