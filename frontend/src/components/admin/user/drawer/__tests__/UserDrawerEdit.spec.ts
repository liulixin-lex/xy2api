import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { update } = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { users: { update } } }))
vi.mock('@/composables/useStepUp', () => ({
  useStepUp: () => ({ run: (fn: () => Promise<unknown>) => fn(), visible: { value: false } }),
  isStepUpBlocked: () => false,
  isStepUpCancelled: () => false,
  stepUpBlockReason: () => ''
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import UserDrawerEdit from '../UserDrawerEdit.vue'

const user = { id: 5, email: 'a@example.test', username: 'alice', notes: '', role: 'user', status: 'active', concurrency: 2, rpm_limit: 0, balance: 1, allowed_groups: [] }
const mountEdit = (props: Record<string, unknown> = {}) =>
  mount(UserDrawerEdit, { props: { user: user as never, canEdit: true, canToggle: true, ...props }, global: { stubs: { TotpStepUpDialog: true } } })

describe('UserDrawerEdit', () => {
  beforeEach(() => {
    update.mockReset().mockImplementation(async (id: number, patch: Record<string, unknown>) => ({ ...user, ...patch, id }))
    // The drawer's rows are laid out (jsdom lays nothing out): a bad number is told on its row (useFormIssues).
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  })
  afterEach(() => vi.restoreAllMocks())

  it('sends only the fields that changed, the status with them, and hands the row its new values', async () => {
    const wrapper = mountEdit()
    expect(wrapper.get('[data-test="edit-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="edit-username"]').setValue('alice2')
    await wrapper.get('[data-test="edit-concurrency"]').setValue('4')
    await wrapper.get('[role="switch"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(5, { username: 'alice2', concurrency: 4, status: 'disabled' })
    expect(wrapper.emitted('saved')!.at(-1)![0]).toEqual({ id: 5, username: 'alice2', concurrency: 4, status: 'disabled' })
    expect(wrapper.get('.ld-form__msg').classes()).toContain('is-ok')
  })

  it('reads an empty RPM limit as no limit (0) and tells a bad concurrency on its row, sending nothing', async () => {
    const wrapper = mountEdit({ user: { ...user, rpm_limit: 30 } })
    await wrapper.get('[data-test="edit-rpm"]').setValue('')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenLastCalledWith(5, { rpm_limit: 0 })

    await wrapper.get('[data-test="edit-concurrency"]').setValue('-1')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="edit-concurrency"]').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[data-field="concurrency"] .form-issue').text()).toBe('admin.users.concurrencyNonNegative')
  })

  it('offers no status switch to someone who may not toggle, and never sends it', async () => {
    const wrapper = mountEdit({ canToggle: false })
    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
    await wrapper.get('[data-test="edit-notes"]').setValue('vip')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(5, { notes: 'vip' })
  })

  it('keeps an edit made while saving as unsaved, and takes only what was sent as saved (3H-10)', async () => {
    let answer!: (value: unknown) => void
    update.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const wrapper = mountEdit()
    const notes = () => wrapper.get<HTMLTextAreaElement>('[data-test="edit-notes"]')
    const save = () => wrapper.get<HTMLButtonElement>('[data-test="edit-save"]').element
    await notes().setValue('A')
    await wrapper.get('form').trigger('submit')
    await notes().setValue('B')
    answer({ ...user, notes: 'A' })
    await flushPromises()
    expect(update).toHaveBeenCalledWith(5, { notes: 'A' })
    expect(notes().element.value).toBe('B')
    expect(save().disabled).toBe(false)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenLastCalledWith(5, { notes: 'B' })
  })
})
