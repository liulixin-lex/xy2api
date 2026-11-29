import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { update, setSchedulable, getById } = vi.hoisted(() => ({ update: vi.fn(), setSchedulable: vi.fn(), getById: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { accounts: { update, setSchedulable, getById } } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ isSimpleMode: false }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

import AccountDrawerEdit from '../AccountDrawerEdit.vue'

const account = { id: 4, name: 'GPT Team · 04', notes: null, platform: 'openai', type: 'oauth', schedulable: true, priority: 30, concurrency: 8, rate_multiplier: 1, group_ids: [2], extra: {} }
const groups = [
  { id: 2, name: 'GPT 标准', platform: 'openai', status: 'active' },
  { id: 3, name: 'GPT 团队', platform: 'openai', status: 'active' }
]
const mountEdit = (canManage = true, acc: Record<string, unknown> = account) => mount(AccountDrawerEdit, { attachTo: document.body, props: { account: acc as never, groups: groups as never, canManage } })
const claude = { ...account, id: 9, name: 'Claude Max · 01', platform: 'anthropic', type: 'oauth', base_rpm: 20, group_ids: [] }

describe('AccountDrawerEdit', () => {
  beforeEach(() => {
    update.mockReset().mockImplementation(async (id: number, patch: Record<string, unknown>) => ({ ...account, ...patch, id }))
    setSchedulable.mockReset().mockImplementation(async (_id: number, schedulable: boolean) => ({ ...account, schedulable }))
  })

  it('sends only the fields that changed, and scheduling through its own endpoint', async () => {
    const wrapper = mountEdit()
    await wrapper.get('[data-test="edit-name"]').setValue('GPT Team · 04b')
    await wrapper.get('input[name="priority"]').setValue('40')
    await wrapper.findAll('.af__chk input')[1].setValue(true)
    await wrapper.get('[role="switch"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(4, { name: 'GPT Team · 04b', priority: 40, group_ids: [2, 3] })
    expect(setSchedulable).toHaveBeenCalledWith(4, false)
    expect(wrapper.emitted('saved')!.at(-1)![0]).toMatchObject({ name: 'GPT Team · 04b', schedulable: false })
    expect(wrapper.get('.af__msg').classes()).toContain('is-ok')
    wrapper.unmount()
  })

  it('refuses an invalid value and names it, sending nothing', async () => {
    const wrapper = mountEdit()
    await wrapper.get('input[name="concurrency"]').setValue('0')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).not.toHaveBeenCalled()
    expect(wrapper.get('input[name="concurrency"]').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('.af__msg').text()).toBe('admin.accountsDesk.drawer.edit.invalid')
    wrapper.unmount()
  })

  it('asks once on a mixed-channel conflict and saves again with the confirmation', async () => {
    update.mockRejectedValueOnce({ status: 409, error: 'mixed_channel_warning' })
    const wrapper = mountEdit()
    await wrapper.findAll('.af__chk input')[1].setValue(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.af__msg').text()).toBe('admin.accountsDesk.drawer.edit.mixedConfirm')
    await wrapper.get('[data-test="edit-confirm-mixed"]').trigger('click')
    await flushPromises()
    expect(update).toHaveBeenLastCalledWith(4, { group_ids: [2, 3], confirm_mixed_channel_risk: true })
    expect(wrapper.emitted('saved')).toHaveLength(1)
    wrapper.unmount()
  })

  it('opens the full editor, and a viewer cannot save', async () => {
    const wrapper = mountEdit(false)
    expect(wrapper.get('[data-test="edit-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="edit-full"]').trigger('click')
    expect(wrapper.emitted('full-edit')).toHaveLength(1)
    wrapper.unmount()
  })

  it('shows the base RPM only where it applies (Anthropic OAuth / setup-token)', () => {
    const openai = mountEdit()
    expect(openai.find('[data-test="edit-base-rpm"]').exists()).toBe(false)
    openai.unmount()
    const wrapper = mountEdit(true, claude)
    expect((wrapper.get('[data-test="edit-base-rpm"]').element as HTMLInputElement).value).toBe('20')
    wrapper.unmount()
  })

  it('saves the base RPM into the full account extra settings, keeping every other key', async () => {
    getById.mockReset().mockResolvedValue({ ...claude, extra: { base_rpm: 20, rpm_strategy: 'sticky_exempt', max_sessions: 3, window_cost_limit: 50 } })
    const wrapper = mountEdit(true, claude)
    await wrapper.get('[data-test="edit-base-rpm"]').setValue('30')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(getById).toHaveBeenCalledWith(9)
    expect(update).toHaveBeenCalledWith(9, { extra: { base_rpm: 30, rpm_strategy: 'sticky_exempt', max_sessions: 3, window_cost_limit: 50 } })
    wrapper.unmount()
  })

  it('an empty base RPM removes the limit and its strategy', async () => {
    getById.mockReset().mockResolvedValue({ ...claude, extra: { base_rpm: 20, rpm_strategy: 'tiered', rpm_sticky_buffer: 2, max_sessions: 3 } })
    const wrapper = mountEdit(true, claude)
    await wrapper.get('[data-test="edit-base-rpm"]').setValue('')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(9, { extra: { max_sessions: 3 } })
    wrapper.unmount()
  })

  it('reads nothing more while the base RPM is unchanged', async () => {
    getById.mockReset()
    const wrapper = mountEdit(true, claude)
    await wrapper.get('[data-test="edit-name"]').setValue('Claude Max · 01b')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(getById).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledWith(9, { name: 'Claude Max · 01b' })
    wrapper.unmount()
  })
})
