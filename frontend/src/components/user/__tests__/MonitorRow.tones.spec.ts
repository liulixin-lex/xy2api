import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { UserMonitorView } from '@/api/channelMonitor'
import MonitorRow from '../monitor/MonitorRow.vue'
import MonitorTimeline from '../monitor/MonitorTimeline.vue'

/* Round 17 (colour decision 「丙」): a channel is a status row in its provider's panel (it replaces round 9/11's card);
   round 18 (the owner's layout 「B」) makes the row a line of the panel's table. Colour only where it means something:
   the state icon in its probe colour, the strip's blocks (their colour: one height since round 22), the response time in
   its band's ink; the availability and the user's rate are plain figures. */

vi.mock('@/utils/featureFlags', () => ({ isChannelMonitorQuotaVisible: () => false }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, te: () => true }) }
})

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../monitor/monitorDesk.css'), 'utf8')
const rule = (selector: string) => {
  const m = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)
  expect(m, selector).not.toBeNull()
  return m![1]
}

function item(overrides: Partial<UserMonitorView> = {}): UserMonitorView {
  return {
    id: 1,
    name: 'Claude 高速',
    provider: 'anthropic',
    group_name: 'Claude 高速',
    primary_model: 'claude-sonnet-4-8',
    primary_status: 'degraded',
    primary_latency_ms: 4200,
    avg_latency_7d_ms: 4200,
    primary_ping_latency_ms: 20,
    availability_7d: 96.5,
    extra_models: [],
    timeline: [],
    ...overrides,
  }
}
const mountRow = (overrides: Partial<UserMonitorView> = {}, availabilityValue: number | null = 96.5) =>
  mount(MonitorRow, {
    props: {
      item: item(overrides),
      displayStatus: item(overrides).primary_status,
      responseLatencyMs: item(overrides).avg_latency_7d_ms ?? null,
      availabilityValue,
    },
  })

describe('MonitorRow (round 17; round 18 「B」): one row in its provider’s panel, colour where it means something', () => {
  it('is a list row, not a paper or a floating card', () => {
    const wrapper = mountRow()
    expect(wrapper.element.tagName).toBe('LI')
    expect(wrapper.classes()).toEqual(['mr'])
    expect(wrapper.attributes()).not.toHaveProperty('data-hover-float')
  })

  it('renders the resolved row state with a filled circle in its probe colour, named for assistive tech', () => {
    const cases = [
      ['operational', 'ok'],
      ['degraded', 'warn'],
      ['failed', 'err'],
      ['error', 'err'],
      ['', 'none'],
    ] as const
    for (const [status, band] of cases) {
      const icon = mountRow({ primary_status: status as UserMonitorView['primary_status'] }).get('[data-testid="monitor-state"]')
      expect(icon.attributes('data-band')).toBe(band)
      expect(icon.attributes('role')).toBe('img')
      expect(icon.attributes('aria-label')).toBe(status ? `monitorCommon.status.${status}` : 'monitorCommon.status.unknown')
    }
    expect(rule(".mr-icon[data-band='ok']")).toMatch(/background: var\(--probe-ok\)/)
    expect(rule(".mr-icon[data-band='warn']")).toMatch(/background: var\(--probe-slow\)/)
    expect(rule(".mr-icon[data-band='err']")).toMatch(/background: var\(--probe-fail\)/)
    expect(rule('.mr-icon')).toMatch(/background: var\(--probe-empty\)/)
  })

  it('leaves the availability plain, inks the response time by its band and keeps a fast ping plain', () => {
    const wrapper = mountRow()
    // 96.5% was the slow band's ink until round 17 (「丙」): a plain figure now
    expect(wrapper.get('[data-testid="monitor-availability"]').classes()).toEqual(['mr-v'])
    expect(wrapper.get('[data-testid="monitor-latency"]').classes()).toContain('text-(--ok-ink)') // 4.2 s: under 10 s
    expect(wrapper.get('[data-testid="monitor-ping"]').classes()).toEqual(['mr-v']) // 20 ms: fast, plain ink
    expect(mountRow({ avg_latency_7d_ms: 10_656 }).get('[data-testid="monitor-latency"]').classes()).toContain('text-(--warn-ink)')
    expect(mountRow({ avg_latency_7d_ms: 30_000 }).get('[data-testid="monitor-latency"]').classes()).toContain('text-(--err-ink)')
    expect(mountRow({}, 12).get('[data-testid="monitor-availability"]').classes()).toEqual(['mr-v'])
    // the plain ink is the cell's (inherited), so a band's ink utility on the figure itself still wins
    expect(rule('.mr-num')).toMatch(/color: var\(--ink-1\)/)
    expect(css).not.toMatch(/\n\.mr-v \{/)
  })

  it('keeps an availability not loaded yet quiet', () => {
    expect(mountRow({}, null).get('[data-testid="monitor-availability"]').classes()).toContain('is-none')
  })

  it('renders the bounded ping supplied by the API for a generated sample', () => {
    const wrapper = mountRow({
      primary_status: 'operational',
      primary_ping_latency_ms: 29,
      timeline: [
        { status: 'operational', latency_ms: 1200, ping_latency_ms: null, checked_at: '2026-12-10T12:05:00Z' },
        { status: 'operational', latency_ms: 1400, ping_latency_ms: 29, checked_at: '2026-12-10T12:00:00Z' },
      ],
    })

    expect(wrapper.get('[data-testid="monitor-ping"]').text()).toBe('29ms')
  })

  it('keeps an actual endpoint ping even when the model request fails', () => {
    for (const primary_status of ['failed', 'error'] as const) {
      const wrapper = mountRow({ primary_status, primary_ping_latency_ms: 29 })
      expect(wrapper.get('[data-testid="monitor-ping"]').text()).toBe('29ms')
    }
  })

  it('honours an empty API ping without resurrecting an old timeline value', () => {
    const wrapper = mountRow({
      primary_status: 'operational',
      primary_ping_latency_ms: null,
      timeline: [{ status: 'operational', latency_ms: 1400, ping_latency_ms: 29, checked_at: '2026-12-01T12:00:00Z' }],
    })
    expect(wrapper.get('[data-testid="monitor-ping"]').text()).toBe('monitorCommon.latencyEmpty')
  })

  it('leaves ping empty when the latest probe failed', () => {
    const wrapper = mountRow({
      primary_status: 'failed',
      primary_ping_latency_ms: null,
      timeline: [
        { status: 'failed', latency_ms: null, ping_latency_ms: null, checked_at: '2026-12-10T12:05:00Z' },
        { status: 'operational', latency_ms: 1400, ping_latency_ms: 29, checked_at: '2026-12-10T12:00:00Z' },
      ],
    })

    expect(wrapper.get('[data-testid="monitor-ping"]').text()).toBe('monitorCommon.latencyEmpty')
  })
})

describe('MonitorTimeline: the last checks as blocks in the probe colours', () => {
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
    // the colour is the stylesheet's, by data-state (round 22: a status row's strip takes calm tones at rest)
    expect(mountTimeline().findAll('.mc-tl__bar').map((b) => b.attributes('data-state'))).toEqual(['none', 'warn', 'err', 'ok'])
    const bars = rule('.mc-tl__bars')
    expect(bars).toMatch(/--bar-ok: var\(--probe-ok\);/)
    expect(bars).toMatch(/--bar-warn: var\(--probe-slow\);/)
    expect(bars).toMatch(/--bar-err: var\(--probe-fail\);/)
    expect(bars).toMatch(/--bar-none: var\(--probe-empty\);/)
    expect(rule('.mc-tl__bar')).toMatch(/background-color: var\(--bar-none\);/)
    expect(css).toMatch(/\.mc-tl__bar\[data-state='ok'\] \{ background-color: var\(--bar-ok\); \}/)
    expect(css).toMatch(/\.mc-tl__bar\[data-state='warn'\] \{ background-color: var\(--bar-warn\); \}/)
    expect(css).toMatch(/\.mc-tl__bar\[data-state='err'\] \{ background-color: var\(--bar-err\); \}/)
  })

  it('marks each bar with its state (no inline height) and lays one column per check', () => {
    const wrapper = mountTimeline()
    for (const bar of wrapper.findAll('.mc-tl__bar')) expect(bar.attributes('style') ?? '').not.toMatch(/height/)
    expect(wrapper.findAll('.mc-tl__bar').map((b) => b.attributes('data-state'))).toEqual(['none', 'warn', 'err', 'ok'])
    expect(wrapper.get('.mc-tl__bars').attributes('style')).toContain('--n: 4')
  })

  // Round 18 (the owner's layout 「B」): the blocks 3px apart at most (narrowing on a phone's strip) with the probe radius.
  // Round 22: every block one height (rounds 11 and 18 drew slow at 60% and failed at 35%: each tore a notch in the band).
  it('draws sixty blocks 3px apart at most with the probe radius, every one the full height', () => {
    const bars = rule('.mc-tl__bars')
    const bar = rule('.mc-tl__bar')
    expect(bars).toMatch(/grid-template-columns: repeat\(var\(--n, 60\), minmax\(0, 1fr\)\)/)
    expect(bars).toMatch(/gap: min\(3px, 0\.5cqi\)/)
    expect(bars).toMatch(/height: 26px/)
    expect(bars).not.toMatch(/align-items: end/)
    expect(bar).toMatch(/border-radius: min\(var\(--r-probe\), 0\.25cqi\)/)
    expect(bar).not.toMatch(/height:/)
    expect(css).not.toMatch(/\.mc-tl__bar\[data-state='[a-z]+'\] \{[^}]*height/)
    // the head's two words are in two faces (UI and numbers): one baseline, not two tops (A0 detect-align, 1px)
    expect(rule('.mc-tl__head')).toMatch(/align-items: baseline/)
  })
})
