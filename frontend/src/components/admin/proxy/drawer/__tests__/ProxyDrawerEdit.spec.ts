import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { Proxy } from '@/types'

const { update } = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { proxies: { update } } }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

import ProxyDrawerEdit from '../ProxyDrawerEdit.vue'

const proxy = { id: 4, name: 'tokyo', protocol: 'http', host: '198.51.100.1', port: 8080, username: null, status: 'active', expires_at: '2026-12-31T00:00:00Z', fallback_mode: 'none', expiry_warn_days: 7, created_at: '', updated_at: '' } as Proxy
const mountEdit = () => mount(ProxyDrawerEdit, { props: { proxy, canManage: true }, global: { stubs: { UiSegmented: { props: ['modelValue'], emits: ['update:modelValue'], template: '<button type="button" @click="$emit(\'update:modelValue\', \'inactive\')" />' } } } })

beforeEach(() => update.mockReset())

describe('ProxyDrawerEdit', () => {
  it('sends only the fields changed and reports the save', async () => {
    update.mockResolvedValue({ ...proxy, name: 'tokyo-2', status: 'inactive' })
    const wrapper = mountEdit()
    expect(wrapper.get('[data-test="proxy-edit-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="proxy-edit-name"]').setValue('tokyo-2')
    await wrapper.get('[data-test="proxy-edit-status"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(4, { name: 'tokyo-2', status: 'inactive' })
    expect(wrapper.emitted('saved')![0][0]).toMatchObject({ id: 4, name: 'tokyo-2', status: 'inactive' })
    expect(wrapper.text()).toContain('admin.proxiesDesk.drawer.saved')
  })

  it('refuses an empty name in place and keeps the backend refusal beside the buttons', async () => {
    const wrapper = mountEdit()
    await wrapper.get('[data-test="proxy-edit-name"]').setValue('  ')
    await wrapper.get('form').trigger('submit')
    expect(update).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('admin.proxies.nameRequired')

    update.mockImplementationOnce(async () => {
      throw Object.assign(new Error('proxy in use'), { message: 'proxy in use' })
    })
    await wrapper.get('[data-test="proxy-edit-name"]').setValue('kept')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.ld-form__msg').classes()).toContain('is-err')
  })
})
