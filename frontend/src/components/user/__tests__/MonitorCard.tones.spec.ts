import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { UserMonitorView } from '@/api/channelMonitor'
import MonitorCard from '../monitor/MonitorCard.vue'
import MonitorTimeline from '../monitor/MonitorTimeline.vue'

vi.mock('@/utils/featureFlags', () => ({ isChannelMonitorQuotaVisible: () => false }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, te: () => true }) }
})

function item(overrides: Partial<UserMonitorView> = {}): UserMonitorView {
  return {
    id: 1,
    name: 'Claude 高速',
    provider: 'anthropic',
    group_name: 'Claude 高速',
    primary_model: 'claude-sonnet-4-8',
    primary_status: 'degraded',
    primary_latency_ms: 4200,
    primary_ping_latency_ms: 20,
    availability_7d: 96.5,
    extra_models: [],
    timeline: [],
    ...overrides,
  }
}

describe('MonitorCard (round 9): one bordered card, colour where it means something', () => {
  it('is a card of its own, not a paper (no per-child fill, no grain layer)', () => {
    const wrapper = mount(MonitorCard, { props: { item: item(), window: '7d', availabilityValue: 96.5, countdownSeconds: 30 } })
    expect(wrapper.classes()).toContain('mc')
    expect(wrapper.classes()).not.toContain('paper')
  })

  it('shows the state as a capsule, the provider as a tag in its platform colours, and each figure in its band', () => {
    const wrapper = mount(MonitorCard, { props: { item: item(), window: '7d', availabilityValue: 96.5, countdownSeconds: 30 } })
    const pill = wrapper.get('.mstate')
    expect(pill.attributes('data-band')).toBe('warn')
    expect(pill.classes()).toContain('bg-amber-100')
    expect(pill.get('i').classes()).toContain('bg-amber-500')
    expect(wrapper.get('.mprov').attributes('data-pf')).toBe('anthropic')
    const values = wrapper.findAll('.mc-fig__v')
    expect(values[0].classes()).toContain('text-amber-600') // 4.2 s response: middling
    expect(values[1].classes()).toContain('text-emerald-600') // 20 ms ping: fast
    expect(values[2].classes()).toContain('text-amber-600') // 96.5% availability
  })

  it('keeps an availability not loaded yet quiet', () => {
    const wrapper = mount(MonitorCard, { props: { item: item(), window: '15d', availabilityValue: null, countdownSeconds: 30 } })
    expect(wrapper.findAll('.mc-fig__v')[2].classes()).toContain('is-none')
  })
})

describe('MonitorTimeline: the last checks in the state fills', () => {
  it('fills each check by its state and pads the unchecked slots with hairline stubs', () => {
    const wrapper = mount(MonitorTimeline, {
      props: {
        countdownSeconds: 10,
        length: 4,
        buckets: [
          { status: 'operational', latency_ms: 400, ping_latency_ms: 20, checked_at: '2026-11-29T04:00:00Z' },
          { status: 'failed', latency_ms: null, ping_latency_ms: null, checked_at: '2026-11-29T03:55:00Z' },
          { status: 'degraded', latency_ms: 12000, ping_latency_ms: 30, checked_at: '2026-11-29T03:50:00Z' },
        ],
      },
    })
    const bars = wrapper.findAll('.mc-tl__bar').map((b) => b.classes())
    expect(bars[0]).toContain('is-empty')
    expect(bars[1]).toContain('bg-amber-500')
    expect(bars[2]).toContain('bg-red-500')
    expect(bars[3]).toContain('bg-emerald-500')
  })
})
