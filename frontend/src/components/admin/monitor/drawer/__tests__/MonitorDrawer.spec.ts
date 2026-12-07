import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { ChannelMonitor } from '@/api/admin/channelMonitor'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const api = vi.hoisted(() => ({ listHistory: vi.fn(async () => ({ items: [] as unknown[] })) }))
vi.mock('@/api/admin/channelMonitor', () => ({ listHistory: api.listHistory }))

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

  // Round 11: the primary model's last checks as the shared probe strip (the same piece as the user's status page);
  // third wave: in the drawer's head, all sixty (the drawer is the detail), after the shared three readings
  it('shows the primary model\'s last checks as the probe strip, its slots there before the history comes', async () => {
    let resolve: (value: { items: unknown[] }) => void = () => {}
    api.listHistory.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    const wrapper = mountDrawer()
    const strip = () => wrapper.get('[data-test="monitor-drawer-history"]')
    expect(strip().findAll('.mc-tl__bar')).toHaveLength(60)
    expect(api.listHistory).toHaveBeenCalledWith(7, { model: 'gpt-x', limit: 60 })
    resolve({ items: [
      { id: 2, model: 'gpt-x', status: 'failed', latency_ms: null, ping_latency_ms: null, message: '', checked_at: '2026-11-30T10:05:00Z' },
      { id: 1, model: 'gpt-x', status: 'operational', latency_ms: 640, ping_latency_ms: 20, message: '', checked_at: '2026-11-30T10:00:00Z' }
    ] })
    await flushPromises()
    const bars = strip().findAll('.mc-tl__bar')
    expect(bars).toHaveLength(60)
    // newest on the right: the failed check last, the operational one before it (the full probe colours by data-state,
    // monitorDesk.css; round 22: every block one height, the drawer's strip not a status row's, so never calm or faded)
    expect(bars[59].attributes('data-state')).toBe('err')
    expect(bars[58].attributes('data-state')).toBe('ok')
    expect(bars[0].attributes('data-state')).toBe('none')
    expect(strip().classes()).not.toContain('mc-tl--bare')
  })

  it('heads the drawer with the user card\'s readings and all sixty checks, the ping from the newest check', async () => {
    api.listHistory.mockResolvedValueOnce({ items: [
      { id: 2, model: 'gpt-x', status: 'degraded', latency_ms: 812, ping_latency_ms: 420, message: '', checked_at: '2026-11-30T10:05:00Z' },
      { id: 1, model: 'gpt-x', status: 'operational', latency_ms: 640, ping_latency_ms: 20, message: '', checked_at: '2026-11-30T10:00:00Z' }
    ] })
    const wrapper = mountDrawer()
    const head = wrapper.get('[data-test="monitor-drawer-head"]')
    expect(head.find('[data-testid="monitor-figures"]').exists()).toBe(true)
    expect(head.get('[data-testid="monitor-availability"]').text()).toBe('97.50%')
    // Round 17 (the owner, 「丙」): the availability is plain everywhere in the V1 status UI, the drawer included
    expect(head.get('[data-testid="monitor-availability"]').classes()).toEqual(['mf-v'])
    expect(head.get('[data-testid="monitor-latency"]').text()).toBe('812ms')
    expect(head.get('[data-testid="monitor-ping"]').text()).toBe('monitorCommon.latencyEmpty')
    await flushPromises()
    expect(head.get('[data-testid="monitor-ping"]').text()).toBe('420ms')
    const strip = head.get('[data-test="monitor-drawer-history"]')
    expect(strip.findAll('.mc-tl__bar')).toHaveLength(60)
    // whether it runs moved from the old head into the settings list
    expect(wrapper.get('.ld-kv').text()).toContain('admin.channelMonitor.columns.enabled')
    expect(wrapper.get('.ld-kv').text()).toContain('common.enabled')
  })
})
