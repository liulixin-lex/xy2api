import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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

  it('floats on hover as one clickable card (round 11: the shared hover-float hook)', () => {
    const wrapper = mount(MonitorCard, { props: { item: item(), window: '7d', availabilityValue: 96.5, countdownSeconds: 30 } })
    expect(wrapper.attributes()).toHaveProperty('data-hover-float')
  })

  it('shows the state as a capsule, the provider as a tag in its platform colours, and each figure in its band', () => {
    const wrapper = mount(MonitorCard, { props: { item: item(), window: '7d', availabilityValue: 96.5, countdownSeconds: 30 } })
    const pill = wrapper.get('.mstate')
    expect(pill.attributes('data-band')).toBe('warn')
    expect(pill.classes()).toContain('bg-(--tone-slow-fill)')
    // the dot takes the capsule's ink (monitorDesk.css: background-color: currentColor), so it reads 3:1+ on the wash
    expect(pill.get('i').classes()).toEqual([])
    expect(wrapper.get('.mc-mark').attributes('data-pf')).toBe('anthropic')
    // the readings are large (22px semibold): the bright display colour of their band; a fast latency stays plain
    expect(wrapper.get('[data-testid="monitor-latency"]').classes()).toContain('text-(--slow-ink)') // 4.2 s: middling
    expect(wrapper.get('[data-testid="monitor-ping"]').classes()).toEqual(['mf-v']) // 20 ms ping: fast, plain ink
    expect(wrapper.get('[data-testid="monitor-availability"]').classes()).toContain('text-(--slow-ink)') // 96.5%
  })

  it('keeps an availability not loaded yet quiet', () => {
    const wrapper = mount(MonitorCard, { props: { item: item(), window: '15d', availabilityValue: null, countdownSeconds: 30 } })
    expect(wrapper.get('[data-testid="monitor-availability"]').classes()).toContain('is-none')
  })
})

describe('MonitorTimeline (round 11): the last checks as blocks in the probe colours', () => {
  const mountTimeline = () =>
    mount(MonitorTimeline, {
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

  it('fills each check by its state (oldest left, newest right) and pads the unchecked slots with the pale empty block', () => {
    const bars = mountTimeline().findAll('.mc-tl__bar').map((b) => b.classes())
    expect(bars[0]).toContain('bg-(--probe-empty)')
    expect(bars[1]).toContain('bg-(--probe-slow)')
    expect(bars[2]).toContain('bg-(--probe-fail)')
    expect(bars[3]).toContain('bg-(--probe-ok)')
  })

  it('marks each bar with its state for the height (no inline height) and lays one column per check', () => {
    const wrapper = mountTimeline()
    for (const bar of wrapper.findAll('.mc-tl__bar')) expect(bar.attributes('style') ?? '').not.toMatch(/height/)
    expect(wrapper.findAll('.mc-tl__bar').map((b) => b.attributes('data-state'))).toEqual(['none', 'warn', 'err', 'ok'])
    expect(wrapper.get('.mc-tl__bars').attributes('style')).toContain('--n: 4')
  })

  // Round 11, the owner's third reference: wide blocks with a small radius and a 4px gap (the card counts how many fit
  // at 12px or more); the detail's full strip narrows the gap first.
  it('draws sixty blocks 28px high, square-cornered, 2px apart at most', () => {
    const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../monitor/monitorDesk.css'), 'utf8')
    const bars = /\.mc-tl__bars \{([^}]*)\}/.exec(css)![1]
    const bar = /\.mc-tl__bar \{([^}]*)\}/.exec(css)![1]
    expect(bars).toMatch(/grid-template-columns: repeat\(var\(--n, 60\), minmax\(0, 1fr\)\)/)
    expect(bars).toMatch(/gap: min\(2px, 0\.45cqi\)/)
    expect(bars).toMatch(/height: 28px/)
    expect(bar).toMatch(/border-radius: 1px/)
    // the head's two words are in two faces (UI and numbers): one baseline, not two tops (A0 detect-align, 1px)
    expect(/\.mc-tl__head \{([^}]*)\}/.exec(css)![1]).toMatch(/align-items: baseline/)
  })
})
