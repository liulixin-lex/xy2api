import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import AccountSchedCell from '../AccountSchedCell.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

const account = { id: 7, name: 'GPT Team · 07', platform: 'openai', type: 'oauth', schedulable: true, priority: 30 }
const mountCell = (props: Record<string, unknown> = {}) =>
  mount(AccountSchedCell, { attachTo: document.body, props: { account: account as never, save: vi.fn().mockResolvedValue(undefined), ...props } })

describe('AccountSchedCell', () => {
  it('switches scheduling and writes the priority under the switch', async () => {
    const wrapper = mountCell()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('[data-test="sched-priority"]').text()).toBe('admin.accountsDesk.drawer.head.priority:{"n":30}')
    await wrapper.get('[role="switch"]').trigger('click')
    expect(wrapper.emitted('toggle')).toEqual([[false]])
    wrapper.unmount()
  })

  it('edits the priority in place: a click opens the quick editor, which saves through the page', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const wrapper = mountCell({ save })
    await wrapper.get('[data-test="sched-priority"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="sched-priority"]').attributes('aria-expanded')).toBe('true')
    const editor = document.querySelector<HTMLElement>('[data-testid="account-priority-cell"]')!
    expect(editor).not.toBeNull()
    editor.querySelector<HTMLElement>('[data-testid="account-priority-decrement"]')!.click()
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith(29))
    wrapper.unmount()
  })

  it('without the right to manage, neither the switch nor the priority can change', async () => {
    const wrapper = mountCell({ disabled: true })
    expect(wrapper.get('[role="switch"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="sched-priority"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  // Round 10: with the priority column shown, the priority is written there only; the switch stands alone.
  it('leaves the priority out under the switch while the priority column shows it', () => {
    const wrapper = mountCell({ showPriority: false })
    expect(wrapper.find('[data-test="sched-priority"]').exists()).toBe(false)
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    wrapper.unmount()
  })
})
