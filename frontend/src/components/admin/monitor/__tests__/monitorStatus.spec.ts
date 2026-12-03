import { describe, expect, it } from 'vitest'
import {
  LATENCY_BANDS_MS,
  MONITOR_INK,
  availabilityBand,
  latencyBand,
  latencyInk,
  monitorBand,
  MONITOR_FILL,
  monitorPillClass,
} from '../monitorStatus'

describe('monitorStatus: the monitor pages colour a state, an availability, a latency', () => {
  it('puts a state in its capsule in the theme tokens (round 11): ok, warn, err, neutral; a bar in the probe colour', () => {
    expect(monitorBand('operational')).toBe('ok')
    expect(monitorBand('degraded')).toBe('warn')
    expect(monitorBand('failed')).toBe('err')
    expect(monitorBand('error')).toBe('err')
    expect(monitorBand('')).toBe('none')
    // round 15: the pills' fills (a clear tint in dark), as every status pill
    expect(monitorPillClass('operational')).toBe('bg-(--tone-ok-fill) text-(--ok-ink)')
    expect(monitorPillClass('degraded')).toBe('bg-(--tone-slow-fill) text-(--slow-ink)')
    expect(monitorPillClass('error')).toBe('bg-(--tone-err-fill) text-(--err-ink)')
    expect(monitorPillClass('')).toBe('bg-(--tone-neutral-fill) text-(--tone-neutral-ink)')
    expect(MONITOR_FILL[monitorBand('operational')]).toBe('bg-(--probe-ok)')
    expect(MONITOR_FILL[monitorBand('degraded')]).toBe('bg-(--probe-slow)')
    expect(MONITOR_FILL[monitorBand('failed')]).toBe('bg-(--probe-fail)')
    expect(MONITOR_FILL[monitorBand('')]).toBe('bg-(--probe-empty)')
    // one class per theme: the tokens carry light and dark, no dark: variant of a Tailwind ramp
    expect([monitorPillClass('operational'), MONITOR_FILL.err, MONITOR_INK.ok].join(' ')).not.toMatch(/dark:|emerald|amber|red-/)
  })

  it('bands an availability at 99% and 95%', () => {
    expect(availabilityBand(99.21)).toBe('ok')
    expect(availabilityBand(99)).toBe('ok')
    expect(availabilityBand(98.9)).toBe('warn')
    expect(availabilityBand(95)).toBe('warn')
    expect(availabilityBand(94.99)).toBe('err')
    expect(availabilityBand(null)).toBe('none')
    expect(MONITOR_INK.none).toBe('')
  })

  // Round 17 (the owner, 「丙」): a response is judged as the backend judges the check (production data: degraded from
  // 10 000 ms, failed at the 30 s timeout), so a figure reads in its block's band; it was 3 s / 10 s.
  it('bands a response at 10 s and 30 s (the backend degrades from 10 s and times out at 30 s) and a ping at 300 ms and 1 s', () => {
    expect(LATENCY_BANDS_MS.response).toEqual({ warn: 10_000, err: 30_000 })
    expect(latencyBand(483, 'response')).toBe('ok')
    expect(latencyBand(3000, 'response')).toBe('ok')
    expect(latencyBand(9999, 'response')).toBe('ok')
    expect(latencyBand(10_000, 'response')).toBe('warn')
    expect(latencyBand(29_999, 'response')).toBe('warn')
    expect(latencyBand(30_000, 'response')).toBe('err')
    expect(latencyBand(20, 'ping')).toBe('ok')
    expect(latencyBand(300, 'ping')).toBe('warn')
    expect(latencyBand(1200, 'ping')).toBe('err')
    expect(latencyBand(null, 'ping')).toBe('none')
  })

  it('inks a response always (green under 10 s, amber to 30 s, red from 30 s) and a ping only when slow or failing', () => {
    expect(latencyInk(3684, 'response')).toBe('text-(--ok-ink)')
    expect(latencyInk(10_656, 'response')).toBe('text-(--warn-ink)')
    expect(latencyInk(30_000, 'response')).toBe('text-(--err-ink)')
    expect(latencyInk(41, 'ping')).toBe('')
    expect(latencyInk(300, 'ping')).toBe('text-(--warn-ink)')
    expect(latencyInk(1000, 'ping')).toBe('text-(--err-ink)')
    // no reading: the quiet ink
    expect(latencyInk(null, 'response')).toBe('is-none')
    expect(latencyInk(undefined, 'ping')).toBe('is-none')
  })
})
