import { describe, expect, it } from 'vitest'
import {
  MONITOR_INK,
  availabilityBand,
  latencyBand,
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

  it('bands a response at 3 s and 10 s (the backend degrades from 10 s) and a ping at 300 ms and 1 s', () => {
    expect(latencyBand(483, 'response')).toBe('ok')
    expect(latencyBand(3000, 'response')).toBe('warn')
    expect(latencyBand(10_000, 'response')).toBe('err')
    expect(latencyBand(20, 'ping')).toBe('ok')
    expect(latencyBand(300, 'ping')).toBe('warn')
    expect(latencyBand(1200, 'ping')).toBe('err')
    expect(latencyBand(null, 'ping')).toBe('none')
  })
})
