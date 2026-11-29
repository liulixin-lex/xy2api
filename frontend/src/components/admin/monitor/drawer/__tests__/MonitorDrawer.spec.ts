import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { ChannelMonitor } from '@/api/admin/channelMonitor'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

import MonitorDrawer from '../MonitorDrawer.vue'

const monitor = {
  id: 7, name: 'GPT', provider: 'openai', api_mode: 'chat_completions', endpoint: 'https://relay.example', api_key_masked: 'sk-***', primary_model: 'gpt-x',
  extra_models: ['gpt-y'], group_name: 'core', enabled: true, interval_seconds: 300, jitter_seconds: 30, last_checked_at: null, created_by: 1, created_at: '', updated_at: '',
  primary_status: 'degraded', primary_latency_ms: 812, availability_7d: 97.5, extra_models_status: [{ model: 'gpt-y', status: 'failed', latency_ms: null }],
  template_id: null, extra_headers: {}, body_override_mode: 'off', body_override: null, check_mode: 'probe', account_id: null
} as unknown as ChannelMonitor
const mountDrawer = (props: Record<string, unknown> = {}) =>
  mount(MonitorDrawer, {
    props: { open: true, monitor, ids: [3, 7], canManage: true, canSeeEndpoint: false, running: false, duplicating: false, ...props },
    global: { stubs: { UiDrawer: { props: ['open'], emits: ['prev'], template: '<div v-if="open"><slot name="header" /><slot /><button data-test="prev" @click="$emit(\'prev\')" /></div>' }, MonitorQuotaView: true } }
  })

describe('MonitorDrawer', () => {
  it('reads every model with its state, and the endpoint only with the upstream-address permission', async () => {
    const wrapper = mountDrawer()
    const models = wrapper.get('[data-test="monitor-drawer-models"]').text()
    expect(models).toContain('gpt-x')
    expect(models).toContain('gpt-y')
    expect(models).toContain('monitorCommon.status.failed')
    expect(wrapper.text()).not.toContain('https://relay.example')
    await wrapper.setProps({ canSeeEndpoint: true })
    expect(wrapper.text()).toContain('https://relay.example')
    await wrapper.get('[data-test="prev"]').trigger('click')
    expect(wrapper.emitted('navigate')![0]).toEqual([3])
  })

  it('passes the row actions up and blocks duplicating a monitor whose key is unreadable', async () => {
    const wrapper = mountDrawer({ monitor: { ...monitor, api_key_decrypt_failed: true } })
    expect(wrapper.text()).toContain('admin.channelMonitor.apiKeyDecryptFailed')
    expect(wrapper.get('[data-test="drawer-duplicate"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="drawer-run"]').trigger('click')
    expect(wrapper.emitted('run')![0][0]).toMatchObject({ id: 7 })
    expect(mountDrawer({ canManage: false }).find('[data-test="drawer-run"]').exists()).toBe(false)
  })
})
