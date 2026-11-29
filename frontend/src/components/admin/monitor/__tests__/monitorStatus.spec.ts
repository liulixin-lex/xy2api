import { describe, expect, it } from 'vitest'
import {
  MONITOR_INK,
  availabilityBand,
  latencyBand,
  monitorBand,
  monitorDotClass,
  monitorPillClass,
  providerTagClass,
} from '../monitorStatus'

describe('monitorStatus: the monitor pages colour a state, an availability, a latency and a provider', () => {
  it('puts a state in its capsule and dot: green operational, amber degraded, red failed or error, grey none', () => {
    expect(monitorBand('operational')).toBe('ok')
    expect(monitorBand('degraded')).toBe('warn')
    expect(monitorBand('failed')).toBe('err')
    expect(monitorBand('error')).toBe('err')
    expect(monitorBand('')).toBe('none')
    expect(monitorPillClass('operational')).toContain('text-emerald-700')
    expect(monitorPillClass('degraded')).toContain('bg-amber-100')
    expect(monitorPillClass('error')).toContain('dark:text-red-300')
    expect(monitorDotClass('failed')).toBe('bg-red-500')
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

  it('tags a provider in its platform hue, an unknown one in the neutral capsule', () => {
    expect(providerTagClass('openai')).toContain('emerald')
    expect(providerTagClass('anthropic')).toContain('orange')
    expect(providerTagClass('gemini')).toContain('sky')
    expect(providerTagClass('kimi')).toContain('pink')
    expect(providerTagClass('someone-else')).toBe(monitorPillClass(''))
  })
})
