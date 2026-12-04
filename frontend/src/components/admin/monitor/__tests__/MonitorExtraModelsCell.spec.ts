import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import MonitorExtraModelsCell from '../MonitorExtraModelsCell.vue'
import MonitorPrimaryModelCell from '../MonitorPrimaryModelCell.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const row = (overrides: Partial<ChannelMonitor> = {}) => ({
  id: 1,
  name: 'm',
  provider: 'anthropic',
  primary_model: 'claude-sonnet-4-5-20250929',
  primary_status: 'degraded',
  extra_models: ['claude-opus-4-1', 'claude-haiku-4-5'],
  extra_models_status: [
    { model: 'claude-opus-4-1', status: 'operational', latency_ms: 812 },
    { model: 'claude-haiku-4-5', status: 'failed', latency_ms: null },
  ],
  check_mode: 'probe',
  ...overrides,
}) as unknown as ChannelMonitor

/*
 * Round 18 (G1): the primary-model cell held the model, its state, "N more models" and the quota snapshot (up to five
 * lines, rows 125px tall). Now the model is alone in its cell and the extra models are a count in a column of their own,
 * their states in the count's tip as a headed table with the latency right-aligned (G3).
 */
describe('MonitorExtraModelsCell', () => {
  it('shows the count, and the extra models under a header with the latency right-aligned in its tip', () => {
    const w = mount(MonitorExtraModelsCell, { props: { row: row() }, global: { stubs: { teleport: true } } })
    expect(w.get('[data-test="monitor-extra-models"]').text()).toBe('2')
    const table = w.get('[data-test="monitor-extra-models-table"]')
    expect(table.findAll('thead th').map((th) => th.text())).toEqual(['admin.monitorDesk.models', 'admin.channelMonitor.columns.status', 'admin.channelMonitor.columns.latency'])
    expect(table.findAll('thead th')[2].classes()).toContain('mpm-tip__num')
    const cells = table.findAll('tbody tr')[0].findAll('td')
    expect(cells[0].text()).toBe('claude-opus-4-1')
    expect(cells[2].classes()).toContain('mpm-tip__num')
  })

  it('reads 0 without a tip when there are no extra models', () => {
    const w = mount(MonitorExtraModelsCell, { props: { row: row({ extra_models: [], extra_models_status: [] }) } })
    expect(w.text()).toBe('0')
    expect(w.find('[data-test="monitor-extra-models"]').exists()).toBe(false)
  })
})

describe('MonitorPrimaryModelCell (round 18)', () => {
  it('holds the model alone, breaking only after "-", "_", "." or "/"', () => {
    const w = mount(MonitorPrimaryModelCell, { props: { row: row() } })
    expect(w.text()).toBe('claude-sonnet-4-5-20250929')
    expect(w.get('.bt').classes()).toContain('bt--slug')
    // No state, no "N more models", no quota snapshot in this cell any more.
    expect(w.text()).not.toContain('admin.monitorDesk.extraModels')
    expect(w.find('.mpm__state').exists()).toBe(false)
  })
})
