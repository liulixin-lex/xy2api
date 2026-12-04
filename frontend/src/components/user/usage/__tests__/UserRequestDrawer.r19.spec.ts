import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import UserRequestDrawer from '../UserRequestDrawer.vue'

vi.mock('vue-i18n', async (original) => ({
  ...(await original<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))

const row = {
  id: 42, request_id: 'req-1', created_at: '2026-11-28T06:31:55Z', user_id: 5, api_key_id: 1,
  api_key: { name: 'prod' }, model: 'claude-x', group_id: 3, group: { id: 3, name: 'Main' },
  input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0,
  actual_cost: 0.01, total_cost: 0.01, duration_ms: 100, first_token_ms: 20,
} as never

const DrawerStub = {
  props: ['open'],
  template: '<div v-if="open"><slot name="title" /><slot name="sub" /><slot name="header" /><slot /></div>',
}

describe('UserRequestDrawer round 19 detail picks', () => {
  it('offers API key, model and group actions and emits the row before closing', async () => {
    const w = mount(UserRequestDrawer, {
      props: {
        row,
        picks: { api_key: { value: undefined }, model: { value: undefined }, group: { value: undefined } },
      },
      global: { stubs: { UiDrawer: DrawerStub, UsageTierDetailsDialog: true, Icon: true, IpGeoCell: true } },
    })
    expect(w.findAll('[data-pick]').map((b) => b.attributes('data-pick'))).toEqual(['model', 'group', 'api_key'])
    await w.get('[data-pick="group"]').trigger('click')
    expect(w.emitted('cellPick')).toEqual([['group', row]])
    expect(w.emitted('close')).toHaveLength(1)
    await w.setProps({ picks: undefined })
    expect(w.find('[data-pick]').exists()).toBe(false)
    w.unmount()
  })
})
