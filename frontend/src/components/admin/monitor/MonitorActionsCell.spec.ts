import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import MonitorActionsCell from '@/components/admin/monitor/MonitorActionsCell.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

function makeMonitor(overrides: Partial<ChannelMonitor> = {}): ChannelMonitor {
  return {
    id: 42,
    name: 'primary',
    provider: 'openai',
    api_mode: 'chat_completions',
    endpoint: 'https://api.example.com',
    api_key_masked: 'sk-t***',
    primary_model: 'gpt-4o-mini',
    extra_models: [],
    group_name: '',
    enabled: true,
    interval_seconds: 60,
    jitter_seconds: 0,
    last_checked_at: null,
    created_by: 1,
    created_at: '2026-07-16T00:00:00Z',
    updated_at: '2026-07-16T00:00:00Z',
    primary_status: '',
    primary_latency_ms: null,
    availability_7d: 0,
    extra_models_status: [],
    template_id: null,
    extra_headers: {},
    body_override_mode: 'off',
    body_override: null,
    check_mode: 'probe',
    account_id: null,
    ...overrides,
  }
}

const mountCell = (props: { row: ChannelMonitor; running: boolean; duplicating: boolean }) =>
  mount(MonitorActionsCell, { props, attachTo: document.body, global: { stubs: { Teleport: false } } })
const menuItem = (key: string) => document.querySelector<HTMLButtonElement>(`.menu__item[data-key="${key}"]`)

// Round 11 D1 (less noise): check now and edit are the row's buttons; duplicate and delete wait in its "⋯" menu, as on
// the other lists (four icons on every row before).
describe('MonitorActionsCell duplicate action', () => {
  it('shows check now, edit and the menu on the row, duplicate and delete in the menu', async () => {
    const wrapper = mountCell({ row: makeMonitor(), running: false, duplicating: false })
    expect(wrapper.findAll('.ld-ops > button').map((b) => b.attributes('data-testid'))).toEqual(['monitor-run', 'monitor-edit', 'monitor-more'])
    expect(menuItem('duplicate')).toBeNull()
    await wrapper.get('[data-testid="monitor-more"]').trigger('click')
    expect(wrapper.get('[data-testid="monitor-more"]').classes()).toContain('is-open')
    expect([...document.querySelectorAll('.menu__item')].map((b) => b.getAttribute('data-key'))).toEqual(['duplicate', 'delete'])
    expect(menuItem('delete')!.classList.contains('is-danger')).toBe(true)
    wrapper.unmount()
  })

  it('emits the selected monitor when duplicate is picked, and closes the menu', async () => {
    const row = makeMonitor()
    const wrapper = mountCell({ row, running: false, duplicating: false })
    await wrapper.get('[data-testid="monitor-more"]').trigger('click')
    menuItem('duplicate')!.click()
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('duplicate')).toEqual([[row]])
    expect(wrapper.get('[data-testid="monitor-more"]').classes()).not.toContain('is-open')
    wrapper.unmount()
  })

  it('emits the selected monitor when delete is picked', async () => {
    const row = makeMonitor()
    const wrapper = mountCell({ row, running: false, duplicating: false })
    await wrapper.get('[data-testid="monitor-more"]').trigger('click')
    menuItem('delete')!.click()
    expect(wrapper.emitted('delete')).toEqual([[row]])
    wrapper.unmount()
  })

  it('disables duplicate while the same monitor is being duplicated, under its running word', async () => {
    const wrapper = mountCell({ row: makeMonitor(), running: false, duplicating: true })
    await wrapper.get('[data-testid="monitor-more"]').trigger('click')
    const item = menuItem('duplicate')!
    expect(item.disabled).toBe(true)
    expect(item.textContent).toContain('admin.channelMonitor.duplicating')
    wrapper.unmount()
  })

  it('disables duplicate when the stored API key cannot be decrypted, and says why in the menu', async () => {
    const wrapper = mountCell({ row: makeMonitor({ api_key_decrypt_failed: true }), running: false, duplicating: false })
    await wrapper.get('[data-testid="monitor-more"]').trigger('click')
    expect(menuItem('duplicate')!.disabled).toBe(true)
    expect(document.querySelector('[data-testid="monitor-duplicate-note"]')!.textContent).toBe('admin.channelMonitor.duplicateKeyUnavailable')
    wrapper.unmount()
  })
})

describe('MonitorActionsCell simulation actions', () => {
  it('shows simulation buttons only when enabled and emits the selected row', async () => {
    const row = makeMonitor()
    const wrapper = mount(MonitorActionsCell, {
      props: {
        row,
        running: false,
        duplicating: false,
        showSimulationActions: true,
      },
      attachTo: document.body,
      global: { stubs: { Teleport: false } },
    })

    expect(wrapper.findAll('.ld-ops > button').map((button) => button.attributes('data-testid'))).toEqual([
      'monitor-run',
      'monitor-sim-normal',
      'monitor-sim-degraded',
      'monitor-sim-error',
      'monitor-edit',
      'monitor-more',
    ])
    await wrapper.get('[data-testid="monitor-sim-normal"]').trigger('click')
    expect(wrapper.emitted('generate-normal')).toEqual([[row]])
    await wrapper.get('[data-testid="monitor-sim-error"]').trigger('click')
    expect(wrapper.emitted('generate-error')).toEqual([[row]])
    wrapper.unmount()
  })

  it('disables all simulation actions while a generation is active', async () => {
    const wrapper = mount(MonitorActionsCell, {
      props: {
        row: makeMonitor(),
        running: false,
        duplicating: false,
        showSimulationActions: true,
        simulationRunning: true,
        degradedGenerating: true,
      },
      attachTo: document.body,
      global: { stubs: { Teleport: false } },
    })

    expect(wrapper.get('[data-testid="monitor-sim-normal"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="monitor-sim-degraded"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="monitor-sim-error"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="monitor-sim-degraded"] .sr-only').text()).toContain('admin.channelMonitor.simulationGenerating')
    wrapper.unmount()
  })
})
