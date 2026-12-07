import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { MonitorTimelinePoint } from '@/api/channelMonitor'
import MonitorTimeline from '../monitor/MonitorTimeline.vue'

/* Round 22 (lane R, P3): a status row's record is now its own width at a fixed pitch (4, 6, 7 or 8px blocks 2px apart,
   capped at 6px in the stacked layout) or fluid on a phone (1px apart). A press or hover over the centre of a block
   must read that block, not a neighbour: first, middle and last, at each pitch the page uses. */

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, named?: Record<string, unknown>) => (named && 'n' in named ? `${key}:${named.n}` : key), te: () => true, locale: { value: 'en' } }),
  }
})

const N = 60
const buckets: MonitorTimelinePoint[] = Array.from({ length: N }, (_, i) => ({
  status: 'operational',
  latency_ms: 400 + i,
  ping_latency_ms: 20,
  checked_at: new Date(Date.now() - i * 60000).toISOString(),
}))

afterEach(() => {
  document.body.innerHTML = ''
})

/** The strip at `left`, `n` blocks of `w` px `gap` px apart: what the page lays out. */
function layOut(el: HTMLElement, left: number, w: number, gap: number) {
  const width = N * w + (N - 1) * gap
  el.getBoundingClientRect = () => ({ left, top: 0, right: left + width, bottom: 18, width, height: 18, x: left, y: 0, toJSON: () => ({}) }) as DOMRect
}

describe('status row strip: a block’s centre reads that block at every pitch', () => {
  it.each([
    ['desktop 4px', 4, 2],
    ['desktop 6px (the owner’s 1707px window, the stacked cap)', 6, 2],
    ['desktop 7px', 7, 2],
    ['desktop 8px', 8, 2],
    ['phone, fluid (336px, 1px apart)', (336 - (N - 1)) / N, 1],
  ])('%s', async (_name, w, gap) => {
    const wrapper = mount(MonitorTimeline, { attachTo: document.body, props: { bare: true, buckets } })
    const strip = wrapper.get<HTMLElement>('[data-testid="monitor-strip"]').element
    const left = 300
    layOut(strip, left, w, gap)
    for (const i of [0, 1, 29, 30, 58, 59]) {
      const clientX = left + i * (w + gap) + w / 2
      strip.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX, clientY: 9 }))
      await nextTick()
      expect(Number(strip.getAttribute('aria-valuenow')), `block ${i}`).toBe(i + 1)
    }
    wrapper.unmount()
  })
})
