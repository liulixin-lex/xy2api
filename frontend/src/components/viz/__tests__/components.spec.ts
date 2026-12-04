import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import AreaChart from '../AreaChart.vue'
import FocusLines from '../FocusLines.vue'
import Spark from '../Spark.vue'
import FlowRibbons from '../FlowRibbons.vue'
import Histogram from '../Histogram.vue'
import ArcDial from '../ArcDial.vue'
import HBar from '../HBar.vue'
import RankBars from '../RankBars.vue'
import type { AreaChartData } from '../types'

const HOUR = 3600_000
const labels = Array.from({ length: 6 }, (_, i) => `${String(i).padStart(2, '0')}:00`)
const base = (over: Partial<AreaChartData> = {}): AreaChartData => ({
  values: [10, 20, null, 40, 30, 50],
  times: labels.map((_, i) => i * HOUR),
  bucketMs: HOUR,
  labels,
  unit: 'hour',
  maxTicks: 12,
  ...over
})

/* jsdom may lack PointerEvent: a MouseEvent carrying pointerType stands in. */
function pointer(type: string, clientX: number, pointerType = 'mouse') {
  const e = new MouseEvent(type, { bubbles: true, clientX, clientY: 50 })
  Object.defineProperty(e, 'pointerType', { value: pointerType })
  return e
}

/* A touch event with one finger at (x, y); jsdom's TouchEvent may lack Touch, so the lists are plain objects. */
function touch(type: string, clientX: number, clientY: number) {
  const e = new Event(type, { bubbles: true, cancelable: true })
  const list = type === 'touchend' ? [] : [{ clientX, clientY }]
  Object.defineProperty(e, 'touches', { value: list })
  Object.defineProperty(e, 'changedTouches', { value: [{ clientX, clientY }] })
  return e
}

const wrappers: VueWrapper[] = []
function mountIt<T>(c: T, props: Record<string, unknown>, attrs: Record<string, unknown> = {}) {
  const w = mount(c as never, { props, attrs, attachTo: document.body })
  wrappers.push(w)
  return w
}

beforeEach(() => {
  document.documentElement.dataset.motion = 'reduced'
})
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  delete document.documentElement.dataset.motion
})

describe('AreaChart', () => {
  it('draws a broken line across a missing bucket and rests on the last bucket', async () => {
    const w = mountIt(AreaChart, { data: base({ ariaLabel: 'Token 趋势' }), metric: 'token' })
    await nextTick()
    const svg = w.find('svg.xy-chart__svg')
    expect(svg.attributes('aria-label')).toBe('Token 趋势')
    expect(svg.attributes('tabindex')).toBe('0')
    expect(svg.attributes('style')).toContain('--viz-c: var(--m-token)')
    const d = w.find('path.xy-line:not(.xy-line--tail):not(.xy-line--over)').attributes('d') ?? ''
    expect((d.match(/M/g) ?? []).length).toBe(2)
    /* Resting cursor: time chip on the last bucket, value chip with its value. */
    expect(w.find('.xy-cursor').classes()).toContain('is-pinned')
    expect(w.find('.xy-xchip text').text()).toBe('05:00')
    expect(w.find('.xy-ychip text').text()).toBe('50')
    expect(w.emitted('read')?.at(-1)).toEqual([5, 'pin'])
  })

  it('with no samples draws the grid only: no labels, no cursor, no data', async () => {
    const w = mountIt(AreaChart, { data: base({ values: [null, null, null] }) })
    await nextTick()
    expect(w.findAll('.xy-gridline').length).toBeGreaterThan(0)
    expect(w.findAll('.xy-grid .xy-axis-label')).toHaveLength(0)
    expect(w.find('.xy-cursor').exists()).toBe(false)
    expect(w.find('path.xy-line').attributes('d')).toBe('')
    expect(w.find('path.xy-area').attributes('d')).toBe('')
  })

  it('draws a single point as a dot without area', async () => {
    const w = mountIt(AreaChart, { data: base({ values: [7] }) })
    await nextTick()
    expect(w.find('path.xy-line').attributes('d')).toMatch(/^M[\d.]+,[\d.]+l0\.01,0$/)
    expect(w.find('path.xy-area').attributes('d')).toBe('')
    expect(w.find('circle.xy-enddot').exists()).toBe(true)
  })

  it('dashes the running bucket and dots the comparison', async () => {
    const w = mountIt(AreaChart, { data: base({ partial: true, compare: [5, 5, 5, 5, 5, 5] }) })
    await nextTick()
    expect(w.find('path.xy-line--tail').attributes('d')).toMatch(/^M.+C/)
    expect(w.find('path.xy-ghost--compare').attributes('d')).toMatch(/^M/)
  })

  it('segments at the threshold: the over-run in the status colour, unmasked, and the cursor takes the tone', async () => {
    const w = mountIt(AreaChart, {
      data: base({ values: [1, 2, 9, 2, 1, 8], threshold: { value: 3, tone: 'err', label: '上限 3%' } })
    })
    await nextTick()
    const over = w.find('path.xy-line--over')
    expect(over.attributes('style')).toContain('var(--err)')
    expect(over.attributes('mask')).toBeUndefined()
    expect(over.attributes('clip-path')).toMatch(/url\(#ac\d+-over\)/)
    expect(w.find('.xy-limit__tag').text()).toBe('上限 3%')
    /* Resting on bucket 5 (value 8 > 3): dot and value chip in the status colour. */
    expect(w.find('.xy-cursor__dot').attributes('style')).toContain('var(--err)')
    expect(w.find('.xy-ychip rect').attributes('style')).toContain('var(--err)')
  })

  it('moves the cursor with the keyboard and the pointer, and hides covered tick labels', async () => {
    const w = mountIt(AreaChart, { data: base({ maxTicks: 6 }) })
    await nextTick()
    const svg = w.find('svg')
    await svg.trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(w.emitted('cursor')?.at(-1)).toEqual([4])
    expect(w.emitted('read')?.at(-1)).toEqual([4, 'pointer'])
    expect(w.find('.xy-xchip text').text()).toBe('04:00')
    /* The label under the time chip gives way; the others stay. */
    const covered = w.findAll('.xy-axis .xy-axis-label').map((t) => t.classes().includes('is-covered'))
    expect(covered.filter(Boolean)).toHaveLength(1)
    expect(covered[4]).toBe(true)
    /* Mouse: x = 20 + 1 × (600 − 80) / 5 = 124 → bucket 1. */
    svg.element.dispatchEvent(pointer('pointermove', 124))
    await nextTick()
    expect(w.emitted('read')?.at(-1)).toEqual([1, 'pointer'])
    svg.element.dispatchEvent(pointer('pointerleave', 124))
    await nextTick()
    expect(w.emitted('cursor')?.at(-1)).toEqual([null])
    expect(w.emitted('read')?.at(-1)).toEqual([5, 'pin'])
    expect(w.findAll('.xy-axis-label.is-covered').length).toBeLessThanOrEqual(1)
  })

  // Round 19 (P1): the surface is `touch-action: pan-y pinch-zoom` (a sideways move is no pan for the browser there), so
  // the chart reads a sideways drag without cancelling it: every touch listener is passive and the page's vertical
  // scroll never waits for script.
  it('reads with touch: a sideways drag reads (past the 10px lock), lifting keeps it, a tap outside clears it', async () => {
    const w = mountIt(AreaChart, { data: base() })
    await nextTick()
    const el = w.find('svg').element
    expect(el.style.touchAction).toBe('pan-y pinch-zoom')
    el.dispatchEvent(touch('touchstart', 124, 50))
    const move = touch('touchmove', 228, 52)
    el.dispatchEvent(move)
    el.dispatchEvent(touch('touchend', 228, 52))
    await nextTick()
    expect(move.defaultPrevented).toBe(false)
    expect(w.emitted('cursor')?.at(-1)).toEqual([2])
    document.body.dispatchEvent(touch('touchstart', 0, 0))
    await nextTick()
    expect(w.emitted('cursor')?.at(-1)).toEqual([null])
  })

  it('lets a vertical touch scroll the page: no reading, no preventDefault', async () => {
    const w = mountIt(AreaChart, { data: base() })
    await nextTick()
    const el = w.find('svg').element
    el.dispatchEvent(touch('touchstart', 124, 50))
    const move = touch('touchmove', 128, 90)
    el.dispatchEvent(move)
    el.dispatchEvent(touch('touchend', 128, 90))
    await nextTick()
    expect(move.defaultPrevented).toBe(false)
    expect(w.emitted('cursor')?.some((c) => c[0] != null) ?? false).toBe(false)
  })

  it('listens to touch passively (round 19): the browser never waits for the chart before it scrolls', async () => {
    const calls: Array<[EventTarget, string, unknown]> = []
    const real = EventTarget.prototype.addEventListener
    const spy = vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, opts?: boolean | AddEventListenerOptions) {
      calls.push([this, type, opts])
      return real.call(this, type, fn, opts)
    })
    try {
      const w = mountIt(AreaChart, { data: base() })
      await nextTick()
      const el = w.find('svg').element
      const touches = calls.filter(([target, type]) => target === el && type.startsWith('touch'))
      expect(touches.map(([, type]) => type).sort()).toEqual(['touchcancel', 'touchend', 'touchmove', 'touchstart'])
      for (const [, , opts] of touches) expect((opts as AddEventListenerOptions | undefined)?.passive).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  it('emits marker events for keyboard and click', async () => {
    const m = { ts: 2.5 * HOUR, tone: 'err' as const, label: '触发' }
    const w = mountIt(AreaChart, { data: base({ markers: [m] }), onMarker: () => {} })
    await nextTick()
    const mk = w.find('.xy-mark')
    expect(mk.attributes('role')).toBe('button')
    expect(mk.attributes('aria-label')).toBe('触发')
    await mk.trigger('click')
    await mk.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('marker')).toHaveLength(2)
  })

  it('shares the cursor by time within a group and hides it when out of range', async () => {
    document.documentElement.dataset.motion = 'reduced'
    const a = mountIt(AreaChart, { data: base(), group: 'g1', id: 'a' })
    const b = mountIt(AreaChart, {
      data: base({ times: [3 * HOUR, 4 * HOUR, 5 * HOUR], values: [1, 2, 3], labels: ['03', '04', '05'] }),
      group: 'g1',
      id: 'b'
    })
    await nextTick()
    await a.find('svg').trigger('keydown', { key: 'ArrowLeft' }) // bucket 4 → 04:00
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    await nextTick()
    expect(b.emitted('read')?.at(-1)).toEqual([1, 'pointer'])
    for (let k = 0; k < 3; k++) {
      await a.find('svg').trigger('keydown', { key: 'ArrowLeft' }) // … bucket 1 → 01:00, outside b
      await new Promise((r) => requestAnimationFrame(() => r(null)))
      await nextTick()
    }
    expect(b.emitted('out')).toBeTruthy()
    expect(b.find('.xy-chart').attributes('data-cursor')).toBe('out')
    expect(b.find('.xy-cursor').exists()).toBe(false)
  })
})

describe('FocusLines', () => {
  const series = [
    { id: 1, name: 'a', values: [1, 2, 3, 4] },
    { id: 2, name: 'b', values: [2, 1, 4, 6] },
    { id: 3, name: 'c', values: [null, 3, 2, 1] }
  ]
  const data = { series, focus: 2, labels: ['0', '1', '2', '3'], endText: () => '6 · 40%' }
  it('draws every series as a quiet line, the focus as the metric line with its name at the end', async () => {
    const w = mountIt(FocusLines, { data, metric: 'request', preview: 3, onLabel: () => {} })
    await nextTick()
    const spag = w.findAll('path.xy-spagline')
    expect(spag).toHaveLength(3)
    expect(spag[1].classes()).toContain('is-focus')
    expect(spag[2].classes()).toContain('is-preview')
    expect(w.find('.xy-endlabel__name').text()).toBe('b')
    expect(w.find('.xy-endlabel__val').text()).toBe('6 · 40%')
    await w.find('.xy-endlabel').trigger('click')
    expect(w.emitted('label')?.[0]).toEqual([2])
  })
  it('changing focus moves no point', async () => {
    const w = mountIt(FocusLines, { data })
    await nextTick()
    const before = w.findAll('path.xy-spagline').map((p) => p.attributes('d'))
    await w.setProps({ focus: 1 })
    expect(w.findAll('path.xy-spagline').map((p) => p.attributes('d'))).toEqual(before)
    expect(w.find('.xy-endlabel__name').text()).toBe('a')
  })
})

describe('Spark', () => {
  it('kpi: area, line and a dot at the cursor; decorative', async () => {
    const w = mountIt(Spark, { data: { values: [1, 3, 2, 5], cursor: 2, color: 'var(--m-cost)' } })
    await nextTick()
    expect(w.attributes('aria-hidden')).toBe('true')
    expect(w.find('path.xy-area').attributes('d')).toMatch(/Z$/)
    expect(w.find('circle.xy-dot').exists()).toBe(true)
    expect(w.find('linearGradient[id$="-trend"] stop').attributes('stop-opacity')).toBe('0')
  })
  it('row: thin line over a base, scaled from 0 against the shared max', async () => {
    const w = mountIt(Spark, { variant: 'row', data: { values: [0, 10], color: 'var(--m-token)', cursor: 1 }, max: 20 })
    await nextTick()
    expect(w.find('.xy-spark__base').exists()).toBe(true)
    expect(w.find('path.xy-area').exists()).toBe(false)
    /* Half the shared max sits half-way up the 20px row (h − 1.5 − 0.5 × 16 = 10.5). */
    expect(Number(w.find('.xy-spark__dot').attributes('cy'))).toBeCloseTo(10.5)
    expect(w.find('.xy-spark__line').attributes('style')).toContain('color-mix')
  })
})

describe('FlowRibbons', () => {
  const items = [
    { id: 'a', share: 0.6, color: 'var(--rank-1)' },
    { id: 'b', share: 0.4, color: 'var(--rank-2)' }
  ]
  it('draws one ribbon per item, one seam per pair, and dims the others', async () => {
    const w = mountIt(FlowRibbons, { items, width: 92, dim: 'b' })
    expect(w.findAll('g.xy-ribbon')).toHaveLength(2)
    expect(w.findAll('path.xy-ribbon__seam')).toHaveLength(1)
    expect(w.findAll('.xy-ribbon__dst').every((r) => r.attributes('width') === '2')).toBe(true)
    expect(w.find('g.xy-ribbon[data-id="a"]').classes()).toContain('is-dim')
    expect(w.find('g.xy-ribbon[data-id="b"]').classes()).not.toContain('is-dim')
    expect(w.find('linearGradient').findAll('stop')).toHaveLength(7)
    expect(w.attributes('aria-hidden')).toBe('true')
  })
})

describe('Histogram', () => {
  it('drops every other bucket label to a second row when neighbours would touch (round 10)', async () => {
    const labels = ['<100 ms', '100–200 ms', '200–500 ms', '0.5–1 s', '1–2 s', '2–5 s', '5–10 s', '≥10 s']
    const w = mountIt(Histogram, { data: { buckets: labels.map((label, i) => ({ label, lo: i, hi: i + 1, count: 3 + i })), color: 'var(--m-request)' } })
    await nextTick()
    const ys = w.findAll('svg.xy-chart__svg text.xy-axis-label:not(.xy-bar__val)').map((t) => Number(t.attributes('y')))
    expect(ys).toHaveLength(8)
    expect(ys[1] - ys[0]).toBe(14)
    expect(ys[2]).toBe(ys[0])
    const few = mountIt(Histogram, { data: { buckets: [{ label: '<1s', lo: 0, hi: 1, count: 1 }, { label: '≥1s', lo: 1, hi: null, count: 2 }], color: 'var(--m-request)' } })
    await nextTick()
    const ys2 = few.findAll('svg.xy-chart__svg text.xy-axis-label:not(.xy-bar__val)').map((t) => Number(t.attributes('y')))
    expect(new Set(ys2).size).toBe(1)
  })
  const data = {
    buckets: [
      { label: '<100', lo: 0, hi: 100, count: 5 },
      { label: '100–200', lo: 100, hi: 200, count: 20 },
      { label: '≥200', lo: 200, hi: null, count: 0 }
    ],
    marks: [{ key: 'P50', ms: 150 }],
    color: 'var(--m-request)',
    focus: 1
  }
  it('caps each bar, recedes the others and writes the focused count as a pill', async () => {
    const w = mountIt(Histogram, { data, ariaLabel: '延迟' })
    await nextTick()
    expect(w.findAll('rect.xy-bar')).toHaveLength(2)
    expect(w.findAll('rect.xy-bar__cap')).toHaveLength(2)
    expect(w.find('.xy-pill text').text()).toBe('20')
    expect(w.find('rect.xy-bar').attributes('style')).toContain('var(--single-dim')
    expect(w.find('.xy-pmark__label').text()).toBe('P50 150ms')
    expect(w.find('svg').attributes('aria-label')).toBe('延迟')
  })
  it('keeps the focused pill clear of the percentile labels when the focused bar is the tallest', async () => {
    const tall = {
      buckets: [
        { label: '<1s', lo: 0, hi: 1000, count: 3 },
        { label: '1–3s', lo: 1000, hi: 3000, count: 414 },
        { label: '≥3s', lo: 3000, hi: null, count: 0 }
      ],
      marks: [
        { key: 'P50', ms: 2000 },
        { key: 'P90', ms: 2050 },
        { key: 'P95', ms: 2100 },
        { key: 'P99', ms: 2150 }
      ],
      color: 'var(--m-request)',
      focus: 1
    }
    const w = mountIt(Histogram, { data: tall })
    await nextTick()
    const pillTop = Number(w.find('.xy-pill rect').attributes('y'))
    const labelBottom = Math.max(
      ...w.findAll('.xy-pmark__bg').map((r) => Number(r.attributes('y')) + Number(r.attributes('height')))
    )
    expect(w.findAll('.xy-pmark__bg').map((r) => r.attributes('y'))).toEqual(['3', '18', '33', '48'])
    expect(pillTop).toBeGreaterThanOrEqual(labelBottom + 2)
  })
  it('reads with the keyboard', async () => {
    const w = mountIt(Histogram, { data })
    await nextTick()
    await w.find('svg').trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('cursor')?.at(-1)).toEqual([2])
    await w.find('svg').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('cursor')?.at(-1)).toEqual([null])
  })
})

describe('ArcDial', () => {
  it('turns the needle to the reading and draws the scale and thresholds', async () => {
    const w = mountIt(ArcDial, { value: 77, tone: 'warn', ariaLabel: '健康分 77' })
    expect(w.attributes('role')).toBe('img')
    expect(w.attributes('aria-label')).toBe('健康分 77')
    expect(w.find('.xy-dial__needle').attributes('style')).toContain('rotate(207.9deg)')
    expect(w.findAll('.xy-dial__thr').map((t) => t.attributes('data-tone'))).toEqual(['warn', 'ok'])
    expect((w.find('.xy-dial__major').attributes('d') ?? '').match(/M/g)).toHaveLength(11)
    expect((w.find('.xy-dial__minor').attributes('d') ?? '').match(/M/g)).toHaveLength(40)
    expect(w.find('.xy-arc__fill').attributes('style')).toContain('--tone: var(--warn)')
    await w.setProps({ value: 50 })
    expect(w.find('.xy-dial__needle').attributes('style')).toContain('rotate(135deg)')
    await w.setProps({ value: null })
    expect(w.find('.xy-arc__fill').attributes('style')).toContain('opacity: 0')
  })
})

describe('HBar', () => {
  it('picks the tone from the thresholds and marks overflow', () => {
    expect(mountIt(HBar, { value: 85 }).attributes('data-tone')).toBe('warn')
    expect(mountIt(HBar, { value: 50 }).attributes('data-tone')).toBe('neutral')
    const over = mountIt(HBar, { value: 112 })
    expect(over.attributes('data-tone')).toBe('err')
    expect(over.attributes('data-over')).toBe('')
    expect(over.find('i').attributes('style')).toContain('scaleX(1)')
    expect(mountIt(HBar, { value: null }).classes()).toContain('is-empty')
    expect(mountIt(HBar, { value: 30, color: 'var(--err)' }).find('i').attributes('style')).toContain('scaleX(0.3)')
  })
})

describe('RankBars', () => {
  const items = [
    { id: 503, label: '503 服务不可用', value: 135, sub: '36.6%', color: 'var(--err)' },
    { id: 429, label: '429 频率超限', value: 90, color: 'var(--warn)' }
  ]
  it('rows are buttons when pickable; focus writes the value as a pill', async () => {
    const w = mountIt(RankBars, { items, compact: true, focus: 503, onPick: () => {} })
    const rows = w.findAll('button.xy-rank__row')
    expect(rows).toHaveLength(2)
    expect(w.attributes('data-single')).toBe('')
    expect(rows[0].classes()).toContain('is-focus')
    expect(rows[0].find('.xy-rank__val').text()).toBe('135')
    await rows[1].trigger('click')
    expect(w.emitted('pick')?.[0]?.[0]).toBe(429)
  })
  it('rows are static without a listener', () => {
    const w = mountIt(RankBars, { items })
    expect(w.findAll('button').length).toBe(0)
    expect(w.findAll('.xy-rank__row.is-static')).toHaveLength(2)
  })
})

/* Review #9: with no sample anywhere, nothing answers the pointer or the keys: no cursor, no read-out. */
describe('empty charts read nothing', () => {
  const two = ['00:00', '01:00']
  const emptyArea = () => base({ values: [null, null], labels: two, times: [0, HOUR] })
  const emptyLines = () => ({ series: [{ id: 1, name: 'a', values: [null, null] }], labels: two })
  const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)))

  async function poke(w: VueWrapper) {
    const svg = w.find('svg')
    await svg.trigger('keydown', { key: 'ArrowRight' })
    await svg.trigger('keydown', { key: 'ArrowLeft' })
    svg.element.dispatchEvent(pointer('pointermove', 124))
    svg.element.dispatchEvent(pointer('pointerdown', 124, 'touch'))
    svg.element.dispatchEvent(pointer('pointermove', 300, 'touch'))
    svg.element.dispatchEvent(pointer('pointerup', 300, 'touch'))
    await nextTick()
  }

  it.each([
    ['AreaChart', AreaChart, emptyArea],
    ['FocusLines', FocusLines, emptyLines]
  ] as const)('%s: keys, mouse and touch draw no cursor and emit no read', async (_n, C, data) => {
    const w = mountIt(C, { data: data() })
    await nextTick()
    await poke(w)
    expect(w.emitted('read')).toBeUndefined()
    expect(w.emitted('cursor')).toBeUndefined()
    expect(w.find('.xy-cursor').exists()).toBe(false)
    expect(w.find('.xy-chart').attributes('data-cursor')).not.toBe('out')
  })

  it('AreaChart: samples → empty → samples drops the cursor, stays silent, then rests and reads again', async () => {
    const w = mountIt(AreaChart, { data: base() })
    await nextTick()
    await w.find('svg').trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(w.emitted('read')?.at(-1)).toEqual([4, 'pointer'])
    const reads = () => w.emitted('read')?.length ?? 0
    await w.setProps({ data: emptyArea() })
    await nextTick()
    expect(w.emitted('cursor')?.at(-1)).toEqual([null])
    expect(w.find('.xy-cursor').exists()).toBe(false)
    const silent = reads()
    await poke(w)
    expect(reads()).toBe(silent)
    expect(w.find('.xy-cursor').exists()).toBe(false)
    await w.setProps({ data: base() })
    await nextTick()
    expect(w.emitted('read')?.at(-1)).toEqual([5, 'pin'])
    expect(w.find('.xy-cursor').classes()).toContain('is-pinned')
    await w.find('svg').trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(w.emitted('read')?.at(-1)).toEqual([4, 'pointer'])
  })

  it('FocusLines: samples → empty → samples', async () => {
    const full = { series: [{ id: 1, name: 'a', values: [1, 2] }], labels: two }
    const w = mountIt(FocusLines, { data: full })
    await nextTick()
    await w.find('svg').trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(w.emitted('read')?.at(-1)).toEqual([0, 'pointer'])
    await w.setProps({ data: emptyLines() })
    await nextTick()
    expect(w.emitted('cursor')?.at(-1)).toEqual([null])
    const silent = w.emitted('read')?.length
    await poke(w)
    expect(w.emitted('read')?.length).toBe(silent)
    expect(w.find('.xy-cursor').exists()).toBe(false)
    await w.setProps({ data: full })
    await nextTick()
    expect(w.emitted('read')?.at(-1)).toEqual([1, 'pin'])
  })

  it('a single missing bucket in a series with samples still reads', async () => {
    const w = mountIt(AreaChart, { data: base() }) // bucket 2 is null
    await nextTick()
    for (let k = 0; k < 3; k++) await w.find('svg').trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(w.emitted('read')?.at(-1)).toEqual([2, 'pointer'])
    expect(w.find('.xy-cursor').exists()).toBe(true)
    const lines = mountIt(FocusLines, {
      data: { series: [{ id: 1, name: 'a', values: [null, 3, 2] }], labels: ['0', '1', '2'] }
    })
    await nextTick()
    for (let k = 0; k < 2; k++) await lines.find('svg').trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(lines.emitted('read')?.at(-1)).toEqual([0, 'pointer'])
  })

  it('an empty chart in a crosshair group neither publishes nor answers', async () => {
    const a = mountIt(AreaChart, { data: base(), group: 'g-empty', id: 'full' })
    const b = mountIt(AreaChart, { data: base({ values: [null, null, null, null, null, null] }), group: 'g-empty', id: 'none' })
    await nextTick()
    await a.find('svg').trigger('keydown', { key: 'ArrowLeft' })
    await frame()
    await nextTick()
    expect(a.emitted('read')?.at(-1)).toEqual([4, 'pointer'])
    expect(b.emitted('read')).toBeUndefined()
    expect(b.find('.xy-cursor').exists()).toBe(false)
    const before = a.emitted('read')?.length
    await b.find('svg').trigger('keydown', { key: 'ArrowLeft' })
    b.find('svg').element.dispatchEvent(pointer('pointermove', 124))
    await frame()
    await nextTick()
    expect(a.emitted('read')?.length).toBe(before)
    expect(b.emitted('read')).toBeUndefined()
  })

  it.each([
    ['no buckets', []],
    ['no bucket with a count', [{ label: '<100', lo: 0, hi: 100, count: null }]]
  ] as const)('Histogram with %s: no read, no cursor', async (_n, buckets) => {
    const w = mountIt(Histogram, { data: { buckets, focus: 0 } })
    await nextTick()
    await poke(w)
    expect(w.emitted('read')).toBeUndefined()
    expect(w.emitted('cursor')).toBeUndefined()
    expect(w.findAll('.xy-hbar.is-hover')).toHaveLength(0)
  })

  it('Histogram: counts → empty drops the cursor without a pin read; a zero count still reads', async () => {
    const full = {
      buckets: [
        { label: 'a', lo: 0, hi: 100, count: 0 },
        { label: 'b', lo: 100, hi: null, count: 4 }
      ],
      focus: 1
    }
    const w = mountIt(Histogram, { data: full })
    await nextTick()
    await w.find('svg').trigger('keydown', { key: 'ArrowLeft' })
    expect(w.emitted('read')?.at(-1)).toEqual([0, 'pointer'])
    const n = w.emitted('read')?.length
    await w.setProps({ data: { buckets: [], focus: 1 } })
    await nextTick()
    expect(w.emitted('cursor')?.at(-1)).toEqual([null])
    expect(w.emitted('read')?.length).toBe(n)
    await poke(w)
    expect(w.emitted('read')?.length).toBe(n)
  })
})
