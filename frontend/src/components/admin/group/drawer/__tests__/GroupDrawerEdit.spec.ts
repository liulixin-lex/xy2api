import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { update } = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { groups: { update } } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import GroupDrawerEdit from '../GroupDrawerEdit.vue'

const group = { id: 3, name: 'GPT 标准', description: 'stable', status: 'active', platform: 'openai' }
const mountEdit = (canManage = true) => mount(GroupDrawerEdit, { props: { group: group as never, canManage } })

describe('GroupDrawerEdit', () => {
  beforeEach(() => {
    update.mockReset().mockImplementation(async (id: number, patch: Record<string, unknown>) => ({ ...group, ...patch, id }))
    // The drawer's rows are laid out (jsdom lays nothing out): an empty name is told on its row (useFormIssues).
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  })
  afterEach(() => vi.restoreAllMocks())

  it('sends only what changed (the name trimmed, the status) and hands the row its new values', async () => {
    const wrapper = mountEdit()
    await wrapper.get('[data-test="edit-name"]').setValue('  GPT 标准 2 ')
    await wrapper.get('[role="switch"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(3, { name: 'GPT 标准 2', status: 'inactive' })
    expect(wrapper.emitted('saved')!.at(-1)![0]).toEqual({ id: 3, name: 'GPT 标准 2', status: 'inactive' })
    expect((wrapper.get('[data-test="edit-name"]').element as HTMLInputElement).value).toBe('GPT 标准 2')
  })

  it('tells an empty name on its row and sends nothing', async () => {
    const wrapper = mountEdit()
    await wrapper.get('[data-test="edit-name"]').setValue('   ')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="edit-name"]').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[data-field="name"] .form-issue').text()).toBe('admin.groupsDesk.drawer.nameRequired')
  })

  it('keeps saving closed to a viewer, and hands "full edit" to the page', async () => {
    const wrapper = mountEdit(false)
    await wrapper.get('[data-test="edit-description"]').setValue('x')
    expect(wrapper.get('[data-test="edit-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="edit-full"]').trigger('click')
    expect(wrapper.emitted('full-edit')).toHaveLength(1)
  })

  it('keeps an edit made while saving as unsaved, and takes only what was sent as saved (3H-10)', async () => {
    let answer!: (value: unknown) => void
    update.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const wrapper = mountEdit()
    const save = () => wrapper.get<HTMLButtonElement>('[data-test="edit-save"]').element
    await wrapper.get('[data-test="edit-name"]').setValue('GPT 标准 2 ')
    await wrapper.get('form').trigger('submit')
    await wrapper.get('[data-test="edit-description"]').setValue('changed while saving')
    answer({ ...group, name: 'GPT 标准 2' })
    await flushPromises()
    expect(update.mock.calls[0][1]).toMatchObject({ name: 'GPT 标准 2' })
    expect(update.mock.calls[0][1]).not.toHaveProperty('description')
    expect((wrapper.get('[data-test="edit-name"]').element as HTMLInputElement).value).toBe('GPT 标准 2')
    expect((wrapper.get('[data-test="edit-description"]').element as HTMLTextAreaElement).value).toBe('changed while saving')
    expect(save().disabled).toBe(false)
  })
})
