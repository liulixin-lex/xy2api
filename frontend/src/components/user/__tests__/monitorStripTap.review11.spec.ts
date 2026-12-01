import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { MonitorTimelinePoint } from '@/api/channelMonitor'
import MonitorTimeline from '../monitor/MonitorTimeline.vue'

/* Review 11 (G1 #4, suggestion 1): on a touch screen the first tap on a probe block set the reading (the slider's value
   changed) but showed no tip: the tip was asked for before Vue had handed the new reading to the tip directive, so a
   second tap was needed. From a strip never focused or read, one real touch press shows the whole reading at once:
   time, state, latency and PING. (G1 #9) The slow middle state's chip is the slow tone, not the observing grey. */

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, named?: Record<string, unknown>) => (named && 'n' in named ? `${key}:${named.n}` : key), te: () => true, locale: { value: 'en' } }),
  }
})

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000).toISOString()
const point = (status: MonitorTimelinePoint['status'], minutesAgo: number, latency: number | null, ping: number | null): MonitorTimelinePoint => ({
  status,
  latency_ms: latency,
  ping_latency_ms: ping,
  checked_at: at(minutesAgo),
})

const mountStrip = () =>
  mount(MonitorTimeline, {
    attachTo: document.body,
    // newest first: the newest check, degraded at 777 ms with a 40 ms ping, then two older ones
    props: { countdownSeconds: 9, length: 4, buckets: [point('degraded', 0, 777, 40), point('operational', 1, 410, 18), point('failed', 2, null, null)] },
  })

/** The strip laid out 400px wide from x = 0: block i covers [i × 100, (i + 1) × 100). */
function layOut(el: HTMLElement) {
  el.getBoundingClientRect = () => ({ left: 0, top: 100, right: 400, bottom: 128, width: 400, height: 28, x: 0, y: 100, toJSON: () => ({}) }) as DOMRect
}
/** One real touch press at x, as the browser sends it: the pointer's press, then the click after the tap. */
function touchAt(el: HTMLElement, clientX: number) {
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, clientX, clientY: 110 }))
  el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, clientX, clientY: 110 }))
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY: 110 }))
}
const tipShown = () => {
  const tip = document.getElementById('sq-tip')
  return tip && !tip.hidden ? tip : null
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('probe strip: the first tap reads the check (review 11, G1 #4)', () => {
  it('shows time, state, latency and PING on the first touch press, from a strip never focused', async () => {
    const wrapper = mountStrip()
    const strip = wrapper.get<HTMLElement>('[data-testid="monitor-strip"]').element
    layOut(strip)
    expect(document.activeElement).not.toBe(strip)
    expect(tipShown()).toBeNull()

    touchAt(strip, 390) // the newest block, at the right
    const tip = tipShown()
    expect(tip, 'a tip on the first tap').not.toBeNull()
    expect(tip!.querySelector('.sq-tip__title')!.textContent).toMatch(/\d{2}:\d{2}:\d{2}/)
    expect(tip!.querySelector('.sq-tip__chip')!.textContent).toBe('monitorCommon.status.degraded')
    const rows = [...tip!.querySelectorAll('.sq-tip__c')].map((c) => c.textContent)
    expect(rows).toEqual(['monitorCommon.dialogLatency', '777 ms', 'monitorCommon.endpointPing', '40 ms'])
    wrapper.unmount()
  })

  it('reads the block under each later tap at once, too', async () => {
    const wrapper = mountStrip()
    const strip = wrapper.get<HTMLElement>('[data-testid="monitor-strip"]').element
    layOut(strip)
    touchAt(strip, 390)
    touchAt(strip, 250) // the operational check before it
    const tip = tipShown()!
    expect(tip.querySelector('.sq-tip__chip')!.textContent).toBe('monitorCommon.status.operational')
    expect([...tip.querySelectorAll('.sq-tip__c')].map((c) => c.textContent)).toContain('410 ms')
    wrapper.unmount()
  })
})

describe('probe strip: the slow state in the tip is the slow tone (review 11, G1 #9)', () => {
  it('gives a degraded check the slow chip, an ok one the ok chip and a failed one the error chip', () => {
    const wrapper = mountStrip()
    const strip = wrapper.get<HTMLElement>('[data-testid="monitor-strip"]').element
    layOut(strip)
    const chipAt = (x: number) => {
      touchAt(strip, x)
      return tipShown()!.querySelector('.sq-tip__chip')!
    }
    const slow = chipAt(390)
    expect(slow.classList.contains('sq-tip__tone--slow')).toBe(true)
    expect(slow.classList.contains('sq-tip__tone--observe')).toBe(false)
    expect(slow.querySelector('.sq-tip__dot')).not.toBeNull()
    expect(chipAt(250).classList.contains('sq-tip__tone--ok')).toBe(true)
    expect(chipAt(150).classList.contains('sq-tip__tone--error')).toBe(true)
    wrapper.unmount()
  })
})
