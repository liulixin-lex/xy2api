import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import RedeemDrawer from '../RedeemDrawer.vue'
import type { RedeemCode } from '@/types'

const { batchUpdate } = vi.hoisted(() => ({ batchUpdate: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { redeem: { batchUpdate } } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const UiDrawerStub = {
  props: ['open', 'title'],
  template: '<div data-test="drawer"><slot name="sub" /><slot name="header" /><slot name="tabs" /><slot /></div>'
}
const SelectStub = {
  props: ['modelValue', 'options'],
  emits: ['update:modelValue'],
  template: '<select v-bind="$attrs" :value="modelValue ?? \'\'" @change="$emit(\'update:modelValue\', $event.target.value)"><option v-for="o in options" :key="String(o.value)" :value="o.value ?? \'\'">{{ o.label }}</option></select>'
}

const code = (over: Partial<RedeemCode> = {}): RedeemCode => ({
  id: 7,
  code: 'GIFT-7',
  type: 'subscription',
  value: 0,
  status: 'unused',
  used_by: null,
  used_at: null,
  created_at: '2026-11-01T00:00:00Z',
  expires_at: null,
  notes: 'spring',
  group_id: 3,
  validity_days: 30,
  ...over
})

const mountDrawer = (props: Record<string, unknown>) =>
  mount(RedeemDrawer, {
    props: { open: true, tab: 'overview', code: code(), ids: [5, 7, 9], groups: [{ value: 3, label: 'Pro' }, { value: 4, label: 'Max' }], canEdit: true, canDelete: true, ...props },
    global: { stubs: { UiDrawer: UiDrawerStub, Select: SelectStub, UiSegmented: true, Icon: true } }
  })

describe('RedeemDrawer', () => {
  beforeEach(() => {
    batchUpdate.mockReset()
    batchUpdate.mockResolvedValue({ updated: 1, message: 'ok' })
  })

  it('lists a subscription code and offers copy and delete while it is unused', async () => {
    const wrapper = mountDrawer({})
    expect(wrapper.get('[data-test="redeem-drawer-overview"]').text()).toContain('admin.redeemDesk.group')
    await wrapper.get('[data-test="redeem-drawer-copy"]').trigger('click')
    expect(wrapper.emitted('copy')?.[0]).toEqual(['GIFT-7'])
    await wrapper.get('[data-test="redeem-drawer-delete"]').trigger('click')
    expect(wrapper.emitted('delete')?.[0]?.[0]).toMatchObject({ id: 7 })

    await wrapper.setProps({ code: code({ status: 'used' }) })
    expect(wrapper.find('[data-test="redeem-drawer-delete"]').exists()).toBe(false)
  })

  it('sends only the changed fields of this one code', async () => {
    const wrapper = mountDrawer({ tab: 'edit' })
    expect(wrapper.get<HTMLButtonElement>('[data-test="redeem-edit-save"]').element.disabled).toBe(true)
    await wrapper.get('[data-test="redeem-edit-notes"]').setValue('summer')
    await wrapper.get('[data-test="redeem-edit-group"]').setValue('4')
    await wrapper.get('[data-test="redeem-drawer-edit"]').trigger('submit')
    await flushPromises()
    expect(batchUpdate).toHaveBeenCalledWith([7], { notes: 'summer', group_id: 4 })
    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.get('[data-test="redeem-edit-msg"]').text()).toContain('admin.commerceDesk.saved')
  })
})
