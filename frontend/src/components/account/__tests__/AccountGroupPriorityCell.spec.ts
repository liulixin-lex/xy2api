import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AccountGroupPriorityCell from '../AccountGroupPriorityCell.vue'
import type { Account } from '@/types'
import { update } from '@/api/admin/accounts'

vi.mock('@/api/admin/accounts', () => ({ update: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

const account = (overrides: Partial<Account> = {}) => ({
  id: 7, name: 'Claude 1', platform: 'anthropic', type: 'oauth', priority: 3,
  ...overrides,
}) as Account

const mountCell = (row: Account, save = vi.fn().mockResolvedValue(undefined), disabled = false) =>
  mount(AccountGroupPriorityCell, { props: { account: row, save, disabled } })

const shown = (wrapper: ReturnType<typeof mountCell>) => wrapper.get('[data-testid="account-priority-value"]').text()

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(update).mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('AccountGroupPriorityCell', () => {
  it('inherits: shows the default priority and the inherited mark, and follows a change of the default', async () => {
    const wrapper = mountCell(account({ priority: 3, current_group_priority: 3 }))
    expect(shown(wrapper)).toBe('3')
    expect(wrapper.find('[data-testid="account-group-priority-inherited"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="account-group-priority-reset"]').exists()).toBe(false)

    // 默认优先级在优先级列里改了：继承时这里立即跟着变（current_group_priority 要等刷新）
    await wrapper.setProps({ account: account({ priority: 6, current_group_priority: 3 }) })
    expect(shown(wrapper)).toBe('6')
  })

  it('overridden: shows the override and the restore button, not the default priority', async () => {
    const wrapper = mountCell(account({ priority: 3, current_group_priority: 9, current_group_priority_overridden: true }))
    expect(shown(wrapper)).toBe('9')
    expect(wrapper.find('[data-testid="account-group-priority-inherited"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="account-group-priority-reset"]').exists()).toBe(true)

    await wrapper.setProps({ account: account({ priority: 6, current_group_priority: 9, current_group_priority_overridden: true }) })
    expect(shown(wrapper)).toBe('9')
  })

  it('saves an edit as the group override, never through the account update', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const wrapper = mountCell(account({ priority: 3 }), save)
    await wrapper.get('[data-testid="account-priority-increment"]').trigger('click')
    await vi.runAllTimersAsync()
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({ priority: 4 })
    expect(update).not.toHaveBeenCalled()
  })

  it('restores inheritance', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const wrapper = mountCell(account({ priority: 3, current_group_priority: 9, current_group_priority_overridden: true }), save)
    await wrapper.get('[data-testid="account-group-priority-reset"]').trigger('click')
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({ inherit: true })

    // 页面把应答写回行：回到默认优先级与「继承」标记
    await wrapper.setProps({ account: account({ priority: 3, current_group_priority: 3, current_group_priority_overridden: false }) })
    expect(shown(wrapper)).toBe('3')
    expect(wrapper.find('[data-testid="account-group-priority-inherited"]').exists()).toBe(true)
  })

  it('drops a change still waiting for its debounce when restoring inheritance', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const wrapper = mountCell(account({ priority: 3, current_group_priority: 9, current_group_priority_overridden: true }), save)
    await wrapper.get('[data-testid="account-priority-increment"]').trigger('click')
    expect(shown(wrapper)).toBe('10')

    await wrapper.get('[data-testid="account-group-priority-reset"]').trigger('click')
    await flushPromises()
    await vi.runAllTimersAsync()
    wrapper.unmount()
    await flushPromises()

    // 只有恢复继承：待保存的 10 被丢弃，卸载时也不再提交
    expect(save.mock.calls).toEqual([[{ inherit: true }]])
  })

  it('restores inheritance only after a save already on its way has landed', async () => {
    const order: string[] = []
    let finishSave!: () => void
    const save = vi.fn().mockImplementation((body: { priority?: number; inherit?: boolean }) => {
      order.push(body.inherit ? 'inherit' : `priority:${body.priority}`)
      return body.inherit ? Promise.resolve() : new Promise<void>((resolve) => { finishSave = resolve })
    })
    const wrapper = mountCell(account({ priority: 3, current_group_priority: 9, current_group_priority_overridden: true }), save)
    await wrapper.get('[data-testid="account-priority-increment"]').trigger('click')
    await vi.runAllTimersAsync()
    expect(order).toEqual(['priority:10'])

    await wrapper.get('[data-testid="account-group-priority-reset"]').trigger('click')
    await flushPromises()
    expect(order).toEqual(['priority:10'])
    finishSave()
    await flushPromises()
    expect(order).toEqual(['priority:10', 'inherit'])
  })

  it('reports a failed restore with the group message', async () => {
    const save = vi.fn().mockRejectedValue({ status: 500 })
    const wrapper = mountCell(account({ priority: 3, current_group_priority: 9, current_group_priority_overridden: true }), save)
    await wrapper.get('[data-testid="account-group-priority-reset"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('error')?.[0]).toEqual(['admin.accounts.groupPriority.failed'])
    expect(shown(wrapper)).toBe('9')
  })

  it('is read-only when disabled', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const wrapper = mountCell(account({ priority: 3, current_group_priority: 9, current_group_priority_overridden: true }), save, true)
    expect(wrapper.get('[data-testid="account-group-priority-reset"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="account-priority-increment"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="account-priority-value"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="account-group-priority-reset"]').trigger('click')
    await wrapper.get('[data-testid="account-priority-increment"]').trigger('click')
    await vi.runAllTimersAsync()
    expect(save).not.toHaveBeenCalled()
  })
})
