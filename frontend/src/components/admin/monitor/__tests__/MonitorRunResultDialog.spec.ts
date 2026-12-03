import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import MonitorRunResultDialog from '../MonitorRunResultDialog.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

describe('MonitorRunResultDialog', () => {
  it('shows each checked model with the shared state capsule and its latency in the band ink', () => {
    const wrapper = mount(MonitorRunResultDialog, {
      props: {
        show: true,
        results: [
          // Round 17: response time is red only from the 30 s timeout (10–30 s is the amber band)
          { model: 'gpt-x', status: 'failed', latency_ms: 30_000, ping_latency_ms: null, message: 'timeout', checked_at: '2026-11-29T04:00:00Z' },
          { model: 'gpt-y', status: 'operational', latency_ms: 480, ping_latency_ms: 20, message: '', checked_at: '2026-11-29T04:00:00Z' },
        ],
      },
      global: { stubs: { BaseDialog: { template: '<div><slot /><slot name="footer" /></div>' }, MonitorQuotaView: true } },
    })
    const pills = wrapper.findAll('.mstate')
    expect(pills.map((p) => p.attributes('data-band'))).toEqual(['err', 'ok'])
    const latencies = wrapper.findAll('.tabular-nums')
    expect(latencies[0].classes()).toContain('text-(--err-ink)')
    expect(latencies[1].classes()).toContain('text-(--ok-ink)')
  })
})
