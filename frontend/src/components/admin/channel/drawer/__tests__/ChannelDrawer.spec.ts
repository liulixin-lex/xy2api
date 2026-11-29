import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { Channel } from '@/api/admin/channels'
import type { AdminGroup } from '@/types'

const { update, getById } = vi.hoisted(() => ({ update: vi.fn(), getById: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { channels: { update, getById } } }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : key) })
}))

import ChannelDrawer from '../ChannelDrawer.vue'

const channel = {
  id: 2, name: 'OpenAI', description: 'GPT', status: 'active', billing_model_source: 'channel_mapped', restrict_models: false,
  group_ids: [5, 6], model_mapping: { openai: { 'gpt-a': 'gpt-b' } }, apply_pricing_to_account_stats: false, account_stats_pricing_rules: [],
  model_pricing: [{ platform: 'openai', models: ['gpt-a', 'gpt-c'], billing_mode: 'token', input_price: 0.0000025, output_price: 0.00001, cache_write_price: null, cache_read_price: null, image_input_price: null, image_output_price: null, per_request_price: null, intervals: [], time_pricing: null }],
  created_at: '', updated_at: ''
} as unknown as Channel
const groups = [{ id: 5, name: 'GPT 标准', platform: 'openai' }, { id: 6, name: 'GPT 高速', platform: 'openai' }] as AdminGroup[]
const mountDrawer = (props: Record<string, unknown> = {}) =>
  mount(ChannelDrawer, {
    props: { open: true, tab: 'overview', channel, ids: [2], groups, canManage: true, canDelete: true, canToggleStatus: true, ...props },
    global: { stubs: { UiDrawer: { props: ['open'], template: '<div v-if="open"><slot name="header" /><slot name="tabs" /><slot /></div>' }, UiSegmented: { props: ['modelValue'], emits: ['update:modelValue'], template: '<button type="button" @click="$emit(\'update:modelValue\', \'disabled\')" />' } } }
  })

beforeEach(() => {
  update.mockReset()
  getById.mockReset()
})

describe('ChannelDrawer', () => {
  it('lists each platform with its groups, mapping and prices per million tokens', () => {
    const text = mountDrawer().get('[data-platform="openai"]').text()
    expect(text).toContain('GPT 标准、GPT 高速')
    expect(text).toContain('gpt-a → gpt-b')
    expect(text).toContain('gpt-a, gpt-c')
    expect(text).toContain('$2.5')
    expect(text).toContain('$10 / MTok')
  })

  it('sends only the changed name and status, and leaves the status out where the switch is locked', async () => {
    update.mockResolvedValue({})
    const wrapper = mountDrawer({ tab: 'edit' })
    await wrapper.get('[data-test="channel-edit-name"]').setValue('OpenAI 2')
    await wrapper.get('[data-test="channel-edit-status"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(2, { name: 'OpenAI 2', status: 'disabled' })
    expect(wrapper.emitted('saved')![0][0]).toMatchObject({ name: 'OpenAI 2', status: 'disabled' })

    update.mockClear()
    const locked = mountDrawer({ tab: 'edit', canToggleStatus: false })
    await locked.get('[data-test="channel-edit-status"]').trigger('click')
    await locked.get('[data-test="channel-edit-name"]').setValue('Renamed')
    await locked.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(2, { name: 'Renamed' })
  })

  it("leaves channel B's form alone when channel A's save answers after moving to B (3H-9)", async () => {
    const beta = { ...channel, id: 3, name: 'Beta', description: 'B desc' } as Channel
    let answer!: (value: unknown) => void
    update.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve))).mockResolvedValue({})
    const wrapper = mountDrawer({ tab: 'edit', ids: [2, 3] })
    const name = () => wrapper.get<HTMLInputElement>('[data-test="channel-edit-name"]').element
    await wrapper.get('[data-test="channel-edit-name"]').setValue('A-new')
    await wrapper.get('form').trigger('submit')
    await wrapper.setProps({ channel: beta })
    expect(name().value).toBe('Beta')
    answer({ ...channel, name: 'A-new' })
    await flushPromises()
    expect(name().value).toBe('Beta')
    expect(wrapper.get<HTMLTextAreaElement>('[data-test="channel-edit-description"]').element.value).toBe('B desc')
    // A's answer still goes to A's row.
    expect(wrapper.emitted('saved')![0][0]).toMatchObject({ id: 2, name: 'A-new' })
    await wrapper.get('[data-test="channel-edit-name"]').setValue('Beta 2')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenLastCalledWith(3, { name: 'Beta 2' })
  })

  it("sends the revision it started from and hands the row the server's new one (3H-8)", async () => {
    const dated = { ...channel, revision: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' } as Channel
    update.mockImplementation(async (id: number, req: Record<string, unknown>) => ({ ...dated, ...req, id, revision: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' }))
    const wrapper = mountDrawer({ tab: 'edit', channel: dated })
    await wrapper.get('[data-test="channel-edit-name"]').setValue('OpenAI 2')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenLastCalledWith(2, { name: 'OpenAI 2', revision: '2026-01-01T00:00:00Z' })
    expect(wrapper.emitted('saved')![0][0]).toMatchObject({ id: 2, name: 'OpenAI 2', revision: '2026-01-02T00:00:00Z' })
    await wrapper.get('[data-test="channel-edit-description"]').setValue('next')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenLastCalledWith(2, { description: 'next', revision: '2026-01-02T00:00:00Z' })
  })

  it('keeps the draft on a revision conflict and reloads the latest on demand (3H-8)', async () => {
    update.mockRejectedValueOnce(Object.assign(new Error('configuration changed'), { status: 409, code: 'CONFIGURATION_REVISION_CONFLICT' }))
    getById.mockResolvedValueOnce({ ...channel, name: 'Renamed elsewhere', revision: '2026-01-03T00:00:00Z' })
    const wrapper = mountDrawer({ tab: 'edit', channel: { ...channel, updated_at: '2026-01-01T00:00:00Z' } })
    await wrapper.get('[data-test="channel-edit-name"]').setValue('Mine')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenLastCalledWith(2, { name: 'Mine', revision: '2026-01-01T00:00:00Z' })
    expect(wrapper.get('.ld-form__msg').text()).toBe('admin.listDesk.revisionConflict')
    expect(wrapper.get<HTMLInputElement>('[data-test="channel-edit-name"]').element.value).toBe('Mine')
    await wrapper.get('[data-test="channel-edit-reload"]').trigger('click')
    await flushPromises()
    expect(getById).toHaveBeenCalledWith(2)
    expect(wrapper.get<HTMLInputElement>('[data-test="channel-edit-name"]').element.value).toBe('Renamed elsewhere')
    expect(wrapper.emitted('saved')!.at(-1)![0]).toMatchObject({ id: 2, revision: '2026-01-03T00:00:00Z' })
  })
})
