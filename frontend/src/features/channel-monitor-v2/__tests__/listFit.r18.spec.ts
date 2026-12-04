import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { MonitorHealth, MonitorMatrixRow, MonitorMetric } from '@/api/channelMonitorV2'
import RelayPulseMatrix from '../RelayPulseMatrix.vue'
import FilterMultiSelect from '../FilterMultiSelect.vue'
import { GAP_MAX, gapFor } from '../fitTableGaps'

/*
 * Round 18 (the owner: every list's columns as wide as their content, nothing misaligned, covered or clipped, one field
 * per column, nothing moving under the pointer), the V2 channel status:
 *  - the pulse matrix: one column per dimension (platform, then the group and the model when the view has them), the
 *    figures right-aligned under right-aligned words, one grid for the header and the rows (subgrid), the whole matrix
 *    scrolling sideways when it does not fit (a phone, a zoomed pulse) instead of four tracks for six cells;
 *  - its bucket card and the filters' lists: measured, then placed inside the window (flip and shift);
 *  - the tables' gaps (G2, as DataTable): the room the columns leave goes to the gaps, at most 40px more each, then to
 *    the blank at the row's end;
 *  - the trend's reading: each value holds the room of its longest form, so the line never re-wraps under the cursor.
 */

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key, te: () => true, locale: { value: 'zh' } }),
}))
enableAutoUnmount(afterEach)

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(here, '../statusV2.css'), 'utf8')
const matrixSource = readFileSync(resolve(here, '../RelayPulseMatrix.vue'), 'utf8')

const health: MonitorHealth = { overall: 'healthy', error_rate: 'healthy', ttft: 'healthy', cache: 'healthy', score: 90, minimum_sample: 1 }
const metric = (requests = 10): MonitorMetric => ({
  success_requests: requests - 1,
  error_requests: 1,
  request_count: requests,
  token_count: 100,
  rpm: 1.5,
  tpm: 10,
  error_rate: 0.1,
  cache_rate: 0.5,
  cache_rate_numerator: 5,
  cache_rate_denominator: 10,
  ttft: { sample_count: requests, p50_ms: 100, p95_ms: 300, avg_ms: 150 },
  duration: { sample_count: requests, p50_ms: 500, p95_ms: 900, avg_ms: 600 },
})
const coverage = {
  requested_start: '2026-08-01T00:00:00Z',
  requested_end: '2026-08-01T00:03:00Z',
  coverage_start: '2026-08-01T00:00:00Z',
  data_through: '2026-08-01T00:03:00Z',
  computed_at: '2026-08-01T00:03:00Z',
  aggregation_lag_seconds: 0,
  coverage_complete: true,
  bucket_seconds: 60,
}
const row = (overrides: Partial<MonitorMatrixRow> = {}): MonitorMatrixRow => ({
  platform: 'openai',
  metrics: metric(),
  health,
  buckets: [{ bucket_start: '2026-08-01T00:01:00Z', metrics: metric(), health }],
  ...overrides,
})
const mountMatrix = (rows: MonitorMatrixRow[], showThroughput = true) =>
  mount(RelayPulseMatrix, { props: { rows, coverage, healthMode: 'overall', showThroughput }, attachTo: document.body })

describe('pulse matrix: one column per dimension, figures right-aligned (round 18)', () => {
  it('gives the platform, the group and the model columns of their own, as the view carries them', () => {
    const byGroupModel = mountMatrix([row({ group_id: 7, group_name: 'GPT-企业专线（不降智）', model: 'gpt-5.5' })])
    const head = byGroupModel.get('.matrix-header')
    expect(head.findAll('.matrix-dim-h').map((h) => h.text())).toEqual(['channelMonitorV2.filters.platform', 'channelMonitorV2.filters.group', 'channelMonitorV2.filters.model'])
    const body = byGroupModel.get('.matrix-row--body')
    expect(body.findAll('.dimension-cell').map((c) => [c.attributes('data-dim'), c.text()])).toEqual([
      ['platform', 'openai'],
      ['group', 'GPT-企业专线（不降智）'],
      ['model', 'gpt-5.5'],
    ])
    // no cell joins them with slashes any more
    expect(body.text()).not.toContain(' / ')
    // a platform-only view: one dimension column
    const byPlatform = mountMatrix([row()])
    expect(byPlatform.findAll('.matrix-dim-h')).toHaveLength(1)
    expect(byPlatform.findAll('.matrix-row--body .dimension-cell')).toHaveLength(1)
  })

  it('sizes the dimensions and figures to their content and gives the pulse the rest (never under 160px)', () => {
    const style = (w: ReturnType<typeof mountMatrix>) => w.get('[data-testid="pulse-matrix-table"]').attributes('style') ?? ''
    expect(style(mountMatrix([row({ group_id: 7, group_name: 'G', model: 'm' })]))).toContain(
      'grid-template-columns: auto fit-content(176px) fit-content(216px) auto auto auto auto minmax(160px, 1fr)'
    )
    expect(style(mountMatrix([row()], false))).toContain('grid-template-columns: auto auto auto auto minmax(160px, 1fr)')
    // the header and every row share the table's columns
    expect(matrixSource).toMatch(/\.matrix-row \{\s*display: grid;\s*grid-column: 1 \/ -1;\s*grid-template-columns: subgrid;/)
    // the table is at least the box and as wide as its columns: past the box the whole matrix scrolls (no phone tracks)
    expect(matrixSource).toMatch(/\.matrix-table \{\s*display: grid;\s*width: max-content;\s*min-width: 100%;/)
    expect(matrixSource).not.toMatch(/@media \(max-width: 640px\)/)
  })

  it('right-aligns the figures and their words; the first word starts past the health mark', () => {
    const wrapper = mountMatrix([row({ group_id: 7, group_name: 'G' })])
    expect(wrapper.findAll('.matrix-header .matrix-num-h')).toHaveLength(4)
    expect(matrixSource).toMatch(/\.matrix-num-h \{\s*text-align: right;/)
    expect(/\n\.summary-value \{\n {2}color: var\(--ink-2\);([^}]*)\}/.exec(css)![1]).toMatch(/text-align: right;/)
    expect(wrapper.get('.matrix-header .matrix-dim-h').classes()).toContain('matrix-dim-h--mark')
    expect(matrixSource).toMatch(/\.matrix-dim-h--mark \{\s*padding-left: 16px;/) // the 8px dot and its 8px gap
  })
})

describe('pulse matrix: the bucket card stays inside the window (G6)', () => {
  const CARD = { width: 200, height: 180 }
  function withCardSize<T>(run: () => Promise<T>): Promise<T> {
    const real = HTMLElement.prototype.getBoundingClientRect
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('matrix-floating-tooltip')) return { ...CARD, left: 0, top: 0, right: CARD.width, bottom: CARD.height, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
      return real.call(this)
    })
    return run().finally(() => spy.mockRestore())
  }
  const card = () => document.body.querySelector<HTMLElement>('[data-testid="pulse-tooltip"]')!

  it('shifts left at the window’s right edge and goes below the pointer when there is no room above', async () => {
    await withCardSize(async () => {
      const wrapper = mountMatrix([row()])
      const cell = wrapper.findAll('.pulse-cell')[1]
      // jsdom's window: 1024 × 768. Near the top-right corner.
      await cell.trigger('mouseenter', { clientX: 1010, clientY: 60 })
      await nextTick()
      await nextTick()
      expect(card().style.left).toBe(`${1024 - 8 - CARD.width}px`)
      expect(card().style.top).toBe(`${60 + 16}px`)
      expect(card().style.visibility).toBe('')
      // with room above, it sits over the pointer, centred
      await cell.trigger('mousemove', { clientX: 500, clientY: 600 })
      expect(card().style.left).toBe(`${500 - CARD.width / 2}px`)
      expect(card().style.top).toBe(`${600 - 12 - CARD.height}px`)
      wrapper.unmount()
    })
  })

  it('places a focused block’s card the same way (the focus branch is clamped too)', async () => {
    await withCardSize(async () => {
      const wrapper = mountMatrix([row()])
      const cell = wrapper.findAll('.pulse-cell')[0]
      vi.spyOn(cell.element, 'getBoundingClientRect').mockReturnValue({ left: 2, top: 20, right: 12, bottom: 36, width: 10, height: 16, x: 2, y: 20, toJSON: () => ({}) } as DOMRect)
      await cell.trigger('focus')
      await nextTick()
      await nextTick()
      expect(card().style.left).toBe('8px')
      expect(card().style.top).toBe(`${36 + 8}px`)
      wrapper.unmount()
    })
  })
})

describe('filter list: placed inside the window, flipped over the trigger when the room below is short (G6)', () => {
  function stubLayout(trigger: DOMRect, list: { width: number; height: number }) {
    const real = HTMLElement.prototype.getBoundingClientRect
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('select-trigger') ? trigger : real.call(this)
      }),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('filter-dropdown') ? list.width : 0
      }),
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('filter-dropdown') ? list.height : 0
      }),
    ]
    return () => spies.forEach((s) => s.mockRestore())
  }
  const rect = (left: number, top: number, width = 120, height = 32) =>
    ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
  const open = async () => {
    const wrapper = mount(FilterMultiSelect, {
      props: { label: '模型', allLabel: '全部', modelValue: [], options: [{ value: 'a', label: 'a' }] },
      attachTo: document.body,
    })
    await wrapper.get('button.select-trigger').trigger('click')
    await nextTick()
    await nextTick()
    return { wrapper, list: document.body.querySelector<HTMLElement>('.filter-dropdown')! }
  }

  it('opens under the trigger when it fits', async () => {
    const restore = stubLayout(rect(100, 100), { width: 240, height: 300 })
    const { wrapper, list } = await open()
    expect(list.style.top).toBe('136px')
    expect(list.style.left).toBe('100px')
    expect(list.style.maxHeight).toBe('')
    expect(list.style.visibility).toBe('')
    wrapper.unmount()
    restore()
  })

  it('opens over the trigger near the window’s bottom, and shifts left near its right edge', async () => {
    // jsdom's window: 1024 × 768; the trigger 32px tall at 700; the list 240 × 300 (its cap: min(50vh, 360) = 360)
    const restore = stubLayout(rect(900, 700), { width: 240, height: 300 })
    const { wrapper, list } = await open()
    expect(list.style.top).toBe(`${700 - 4 - 300}px`)
    expect(list.style.left).toBe(`${1024 - 8 - 240}px`)
    wrapper.unmount()
    restore()
  })

  it('caps its height to the larger side’s room, scrolling inside', async () => {
    // a 500px window: the trigger at 230–262; the list taller than its CSS cap (min(50vh, 360) = 250) and than either side
    const height = window.innerHeight
    window.innerHeight = 500
    const restore = stubLayout(rect(100, 230), { width: 240, height: 1000 })
    try {
      const { wrapper, list } = await open()
      const roomBelow = 500 - 8 - (262 + 4) // 226
      const roomAbove = 230 - 4 - 8 // 218
      expect(roomBelow).toBeGreaterThan(roomAbove)
      expect(list.style.top).toBe('266px')
      expect(list.style.maxHeight).toBe(`${roomBelow}px`)
      wrapper.unmount()
    } finally {
      restore()
      window.innerHeight = height
    }
  })
})

describe('the V2 tables’ gaps (G2, as DataTable)', () => {
  function box(tableWidth: number, fillerWidth: number, boxWidth: number, columns: number) {
    const el = document.createElement('div')
    const heads = Array.from({ length: columns }, () => '<th></th>').join('')
    el.innerHTML = `<table><thead><tr>${heads}<th class="v2-fill"></th></tr></thead></table>`
    const table = el.querySelector('table')!
    const filler = el.querySelector<HTMLElement>('th.v2-fill')!
    vi.spyOn(table, 'getBoundingClientRect').mockReturnValue({ width: tableWidth } as DOMRect)
    vi.spyOn(filler, 'getBoundingClientRect').mockReturnValue({ width: fillerWidth } as DOMRect)
    Object.defineProperty(el, 'clientWidth', { value: boxWidth })
    return el
  }
  const wide = () => vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)

  it('gives the gaps the room the columns leave, at most 40px each, the rest to the blank', () => {
    wide()
    // 7 columns (6 gaps) need 800 of 1262: 462 spare → 40 each (the cap), 222 left for the blank
    expect(gapFor(box(1262, 462, 1262, 7), 0)).toBe(GAP_MAX)
    // need 1170 of 1262: 92 spare over 6 gaps → 15
    expect(gapFor(box(1262, 92, 1262, 7), 0)).toBe(15)
    // the same answer when the gap is already applied (the room is the blank plus the gaps)
    expect(gapFor(box(1262, 2, 1262, 7), 15)).toBe(15)
  })

  it('gives none when the columns do not fit (the table scrolls) or on a phone', () => {
    wide()
    expect(gapFor(box(1400, 0, 1262, 7), 0)).toBe(0)
    // a table wider than the box with a gap applied: the gap shrinks to what fits
    expect(gapFor(box(1083, 0, 1006, 7), 40)).toBe(27)
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList)
    expect(gapFor(box(1262, 462, 1262, 7), 0)).toBe(0)
  })

  it('lays every data column at its content’s width, the blank taking the rest, the padding applied at once', () => {
    expect(css).toMatch(/\.v2-table thead th:not\(\.v2-fill\) \{\s*width: 1px;/)
    expect(css).toMatch(/\.v2-table th,\n\.v2-table td \{\s*padding: 10px calc\(16px \+ var\(--v2-gap-half, 0px\)\);[\s\S]*?transition: none;/)
    expect(css).toMatch(/\.v2-table td \.ld-c \{\s*white-space: nowrap;/)
  })
})

describe('the trend’s reading holds its width under the cursor', () => {
  it('keeps each value the room of its longest form ("100.0%", "123.4s") and the bucket on one line', () => {
    const value = /\.v2-read \.v2-series b \{([^}]*)\}/.exec(css)![1]
    expect(value).toMatch(/display: inline-block;/)
    expect(value).toMatch(/min-width: 6\.5ch;/)
    expect(value).toMatch(/white-space: nowrap;/)
    expect(/\.v2-read__t \{\s*white-space: nowrap;/.test(css)).toBe(true)
  })
})
