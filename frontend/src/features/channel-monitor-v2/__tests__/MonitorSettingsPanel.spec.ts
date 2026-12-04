import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { getConfig, updateConfig, getAllIncludingInactive, showSuccess } = vi.hoisted(() => ({
  getConfig: vi.fn(), updateConfig: vi.fn(), getAllIncludingInactive: vi.fn(), showSuccess: vi.fn()
}))
vi.mock('@/api/channelMonitorV2', () => ({ getConfig, updateConfig, MONITOR_ERROR_CATEGORIES: ['timeout', 'authentication'] }))
vi.mock('@/api/admin', () => ({ adminAPI: { groups: { getAllIncludingInactive } } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess, showError: vi.fn(), cachedPublicSettings: { channel_monitor_enabled: true, channel_monitor_mode: 'v2' } }) }))
vi.mock('@/composables/useAdminPermission', async () => {
  const { ref } = await vi.importActual<typeof import('vue')>('vue')
  return { useAdminPermission: () => ({ canManage: ref(true) }) }
})
vi.mock('@/utils/featureFlags', () => ({ isChannelMonitorV2Mode: () => true, getChannelMonitorMode: () => 'v2' }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, te: () => false })
}))

import MonitorSettingsPanel from '../MonitorSettingsPanel.vue'

const config = () => ({
  enabled: true, refresh_interval_seconds: 60, group_ids: [], ignored_error_categories: [],
  platforms: [{ platform: 'openai', enabled: true, models: ['gpt-a'] }], health_thresholds: {}
})

beforeEach(() => {
  vi.clearAllMocks()
  getConfig.mockResolvedValue(config())
  getAllIncludingInactive.mockResolvedValue([{ id: 4, name: 'Claude-Max(可外接)', platform: 'openai' }])
})

describe('MonitorSettingsPanel', () => {
  it('reports whether it differs from what was loaded, and saves through its form', async () => {
    updateConfig.mockImplementation(async (value) => JSON.parse(JSON.stringify(value)))
    const wrapper = mount(MonitorSettingsPanel, { props: { formId: 'v2-form' }, global: { stubs: { SettingsDesk: { template: '<div><slot /></div>' }, RouterLink: true } } })
    await flushPromises()
    const states = () => wrapper.emitted('state')!.map(([state]) => state as { dirty: boolean; loading: boolean })
    expect(states().at(-1)).toMatchObject({ loading: false, dirty: false })

    const group = wrapper.get('.msp-group')
    expect(group.get('.msp-group__name').text()).toBe('Claude-Max(可外接)')
    expect(group.get('.msp-group__name .bt-seg:last-child').text()).toBe('(可外接)')
    expect(group.get('.msp-group__platform').text()).toBe('OpenAI')
    expect(group.get('.msp-group__id').text()).toBe('#4')
    await wrapper.get('input[type="checkbox"]').setValue(true)
    expect(states().at(-1)).toMatchObject({ dirty: true })

    await wrapper.get('form#v2-form').trigger('submit')
    await flushPromises()
    expect(JSON.parse(JSON.stringify(updateConfig.mock.calls[0][0])).group_ids).toEqual([4])
    expect(showSuccess).toHaveBeenCalledWith('channelMonitorV2.settings.saveSuccess')
    expect(states().at(-1)).toMatchObject({ dirty: false })
  })
})
