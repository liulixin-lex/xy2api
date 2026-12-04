/**
 * Round 18 (owner decision 5 「乙」, G7 不跳动): the trend's reading row holds still while the cursor moves.
 * - every slot is as wide as the widest it can show over the view (ghosts of each distinct shape, digits as 0);
 * - every part a view can show is always there, whatever bucket is read (a part the bucket lacks is blank, in place);
 * - a narrow row hides parts in a fixed order, from its width and those fixed slots only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), locale: ref('zh') })
}))

import ReadSlot from '../ReadSlot.vue'
import InsightReadRow from '../InsightReadRow.vue'
import { fitRow, shapeOf, shapesOf } from '../readFit'
import { METRICS, type InsightMetric } from '../insightFormat'
import type { SlotView } from '../insightTime'
import type { TrendDataPoint } from '@/types'

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('shapes', () => {
  it('writes every digit as 0 and keeps each distinct shape once, without empty texts', () => {
    expect(shapeOf('$1,234.56')).toBe('$0,000.00')
    expect(shapesOf(['12:00', '13:00', '09:30', null, '', '1.23M', '45.6M', '7.89M'])).toEqual(['00:00', '0.00M', '00.0M'])
  })
  it('keeps the longest shapes past the cap', () => {
    expect(shapesOf(['a', 'bbb', 'cc'], 2)).toEqual(['bbb', 'cc'])
  })
})

describe('ReadSlot', () => {
  it('holds one ghost per shape and reads as its value only', () => {
    const w = mount(ReadSlot, { props: { ghosts: ['000,000', '0,000'], text: '42' } })
    wrappers.push(w)
    const ghosts = w.findAll('.rslot__g')
    expect(ghosts.map((g) => g.attributes('data-g'))).toEqual(['000,000', '0,000'])
    expect(ghosts.every((g) => g.attributes('aria-hidden') === 'true' && g.text() === '')).toBe(true)
    expect(w.text()).toBe('42')
  })
})

/**
 * A row laid out by hand (jsdom has no layout): its children in a line, each its given width plus a 16px gap; what does
 * not fit the row's width starts a second line below its bottom. The token parts' group is display: contents.
 */
function layRow(widths: Record<string, number>, rowW: number) {
  const row = document.createElement('div')
  row.style.columnGap = '16px' // round 19: the solver reads the real flex gap once
  row.innerHTML = `
    <span data-k="t"></span><span data-k="v"></span>
    <span data-k="cmp" data-rp="40" data-rk="cmp"></span>
    <span class="tparts">
      <button data-k="input" data-rp="60" data-rk="part:input"></button><button data-k="output" data-rp="50" data-rk="part:output"></button>
      <button data-k="cache_read" data-rp="30" data-rk="part:cache_read"></button><button data-k="hit" data-rp="10" data-rk="part:hit_rate"></button>
    </span>
    <button data-k="more" data-rp-more data-off></button>`
  document.body.appendChild(row)
  const visible = (el: Element) => !el.closest('[data-off]')
  const boxes = () => {
    const out = new Map<Element, DOMRect>()
    let x = 0
    let line = 0
    for (const el of row.querySelectorAll<HTMLElement>('[data-k]')) {
      if (!visible(el)) continue
      const w = widths[el.dataset.k!]
      if (x > 0 && x + w > rowW) {
        line++
        x = 0
      }
      out.set(el, { left: x, right: x + w, width: w, top: line * 24, bottom: line * 24 + 24, height: 24, x, y: line * 24, toJSON: () => ({}) } as DOMRect)
      x += w + 16
    }
    return out
  }
  const zero = { left: 0, right: 0, width: 0, top: 0, bottom: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  row.getBoundingClientRect = () => ({ left: 0, right: rowW, width: rowW, top: 0, bottom: 24, height: 24, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  for (const el of row.querySelectorAll<HTMLElement>('*')) el.getBoundingClientRect = () => boxes().get(el) ?? zero
  return row
}

describe('fitRow', () => {
  const widths = { t: 40, v: 80, cmp: 90, input: 70, output: 70, cache_read: 80, hit: 80, more: 24 }
  it('leaves a row that fits whole, its "…" hidden', () => {
    const row = layRow(widths, 2000)
    expect(fitRow(row)).toEqual([])
    expect(row.querySelector('[data-rp-more]')!.hasAttribute('data-off')).toBe(true)
  })
  it('hides the lowest priorities first — the hit rate, cache read, then yesterday — and shows the "…" for the parts', () => {
    // all: 40+80+90+70+70+80+80 + 6×16 = 606; without hit and cache read (and with the "…"): 40+80+90+70+70+24 + 5×16 = 454
    const row = layRow(widths, 460)
    expect(fitRow(row)).toEqual(['part:hit_rate', 'part:cache_read'])
    expect(row.querySelector('[data-k="cmp"]')!.hasAttribute('data-off')).toBe(false)
    expect(row.querySelector('[data-rp-more]')!.hasAttribute('data-off')).toBe(false)
    const narrower = layRow(widths, 380)
    expect(fitRow(narrower)).toEqual(['part:hit_rate', 'part:cache_read', 'cmp'])
  })
  it('decides from the widths alone: run again (a reading changed), the same parts stay', () => {
    const row = layRow(widths, 460)
    const first = fitRow(row)
    expect(fitRow(row)).toEqual(first)
  })
  it('leaves a row with no layout (hidden, or a test) whole', () => {
    const row = document.createElement('div')
    row.innerHTML = '<span data-rp="10" data-rk="x" data-off></span>'
    expect(fitRow(row)).toEqual([])
    expect(row.querySelector('[data-rp]')!.hasAttribute('data-off')).toBe(false)
  })
})

describe('InsightReadRow', () => {
  const H = 3_600_000
  const t0 = new Date(2026, 11, 3, 0, 0, 0).getTime()
  const point = (i: number, requests: number): TrendDataPoint =>
    ({ date: '', requests, input_tokens: requests * 10, output_tokens: requests, cache_read_tokens: requests * 4, cache_creation_tokens: requests, total_tokens: requests * 16, cost: requests / 50, actual_cost: requests / 100 }) as TrendDataPoint
  // 00:00 big, 01:00 no data, 02:00 small, 03:00 running
  const live = [point(0, 120_000), null, point(2, 3), point(3, 40)]
  const view: SlotView<TrendDataPoint> = { gran: 'hour', bucketMs: H, times: [0, 1, 2, 3].map((i) => t0 + i * H), rows: live, live, limit: 3, partial: true, pin: 2, multiDay: false }
  const labels = ['00:00', '01:00', '02:00', '03:00']
  const compare = [point(0, 100), point(1, 7), null, point(3, 9)]
  const mountRow = (metric: InsightMetric, idx: number, elapsedNote = false) => {
    const w = mount(InsightReadRow, {
      props: { view, labels, idx, how: 'pointer', metric: METRICS[metric], compare, now: t0 + 3 * H + 20 * 60_000, part: null, prefix: 'dash-read', elapsedNote },
      global: { stubs: { Teleport: true } }
    })
    wrappers.push(w)
    return w
  }
  /** The row's elements and their slots — not what is written in them, nor which are blank for the bucket read. */
  const structure = (w: VueWrapper) =>
    Array.from(w.element.querySelectorAll('*'))
      .filter((el) => !el.closest('.rslot__v'))
      .map((el) => `${el.tagName}.${el.getAttribute('class') ?? ''}[${el.getAttribute('data-rp') ?? ''}|${el.getAttribute('data-rk') ?? ''}|${el.getAttribute('data-g') ?? ''}]`)
      .join('\n')

  it.each<InsightMetric>(['tokens', 'cost', 'requests'])('%s: has the same parts in the same slots for every bucket — big, empty, small, running', (metric) => {
    const shapes = [0, 1, 2, 3].map((i) => structure(mountRow(metric, i, true)))
    expect(new Set(shapes).size).toBe(1)
  })

  it('blanks in place what the bucket lacks: the running tag off the running bucket, yesterday where it has none, all parts on a bucket without data', () => {
    const big = mountRow('tokens', 0)
    expect(big.get('[data-testid="read-running"]').attributes('data-blank')).toBe('true')
    expect(big.get('[data-testid="read-compare"]').attributes('data-blank')).toBeUndefined()
    expect(big.findAll('.tparts__b').every((b) => b.attributes('data-blank') === undefined)).toBe(true)
    const empty = mountRow('tokens', 1)
    expect(empty.get('[data-testid="read-value"]').text()).toBe('admin.insight.read.noData')
    expect(empty.findAll('.tparts__b').every((b) => b.attributes('data-blank') === 'true')).toBe(true)
    expect(empty.get('[data-testid="read-compare"]').attributes('data-blank')).toBeUndefined()
    expect(mountRow('tokens', 2).get('[data-testid="read-compare"]').attributes('data-blank')).toBe('true')
    const running = mountRow('tokens', 3)
    expect(running.get('[data-testid="read-running"]').attributes('data-blank')).toBeUndefined()
    // The short word in the row (its slot is reserved on every bucket, so a long tag would leave ~110px of blank beside
    // every finished bucket); the full "进行中 · 截至 HH:MM" is the tag's tip, and only on the running bucket.
    expect(running.get('[data-testid="read-running"]').text()).toBe('admin.insight.read.runningShort')
    expect(running.get('[data-testid="read-running"]').attributes('title')).toContain('admin.insight.read.running:')
    expect(big.get('[data-testid="read-running"]').attributes('title')).toBeUndefined()
  })

  it('sizes the figure\'s slot by the widest figure of the view, whichever bucket is read', () => {
    const small = mountRow('requests', 2)
    expect(small.get('[data-testid="read-value"]').text()).toBe('3')
    const ghosts = small.findAll('[data-testid="read-value"] .rslot__g').map((g) => g.attributes('data-g'))
    expect(ghosts).toContain('000,000')
    // the Token parts too: the cache read of 00:00 (480K) holds its slot while 02:00 (12) is read
    const tok = mountRow('tokens', 2)
    const cacheRead = tok.get('.tparts__b[data-part="cache_read"]')
    expect(cacheRead.findAll('.rslot__g').map((g) => g.attributes('data-g'))).toContain('000K')
    expect(cacheRead.get('.rslot__v').text()).toBe('12')
  })

  it('puts the parts in their fixed order for a narrow row: hit rate 10, cache write 20, cache read 30, yesterday 40, output 50, input 60', () => {
    const w = mountRow('tokens', 0)
    const prio = Object.fromEntries(w.findAll('[data-rp]').map((el) => [el.attributes('data-rk'), Number(el.attributes('data-rp'))]))
    expect(prio).toEqual({ cmp: 40, 'part:input': 60, 'part:output': 50, 'part:cache_read': 30, 'part:cache_write': 20, 'part:hit_rate': 10 })
    expect(w.get('[data-testid="read-more"]').attributes('data-off')).toBe('')
  })

  // Fix pass (R-logic #5): "No data" is in the UI face, so the figure slot reserves its width in that face; and moving
  // between buckets (with data or not) fits nothing again.
  it('reserves the localized "No data" in its own face in the figure slot when a bucket lacks data', () => {
    const w = mountRow('requests', 0)
    const none = w.get('[data-testid="read-value"] .rslot__g.rd__none')
    expect(none.attributes('data-g')).toBe('admin.insight.read.noData')
    expect(none.classes()).toContain('dash-read__none')
    expect(none.attributes('aria-hidden')).toBe('true')
  })

  it('does not fit the row again when the reading moves between buckets', async () => {
    const w = mount(InsightReadRow, {
      attachTo: document.body,
      props: { view, labels, idx: 0, how: 'pointer', metric: METRICS.tokens, compare, now: t0 + 3 * H + 20 * 60_000, part: null, prefix: 'dash-read' },
      global: { stubs: { Teleport: true } }
    })
    wrappers.push(w)
    await nextTick()
    await nextTick()
    const records: MutationRecord[] = []
    const observer = new MutationObserver((list) => records.push(...list.filter((r) => r.attributeName === 'data-off')))
    observer.observe(w.element, { attributes: true, subtree: true })
    for (const idx of [2, 1, 3, 0]) {
      await w.setProps({ idx })
      await nextTick()
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    observer.disconnect()
    expect(records).toHaveLength(0)
  })
})
