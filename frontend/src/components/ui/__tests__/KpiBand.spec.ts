import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import KpiBand from '../KpiBand.vue'
import type { KpiCellDef } from '../types'
import { RELAYOUT_EVENT } from '@/components/layout/shellLayout'

const CELLS: KpiCellDef[] = [
  { id: 'tokens', label: 'Tokens', metric: 'token', numberKind: 'tokens' },
  { id: 'requests', label: 'Requests', metric: 'request', role: 'tab', numberKind: 'requests' },
  { id: 'latency', label: 'Latency', role: 'read' },
  { id: 'cost', label: 'Cost', metric: 'cost', numberKind: 'money' },
  { id: 'keys', label: 'Keys', role: 'static', color: '#123456' }
]

const wrappers: VueWrapper[] = []

function band(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  const w = mount(KpiBand, {
    props: { cells: CELLS, modelValue: 'tokens', ...props, 'onUpdate:modelValue': (v: string) => w.setProps({ modelValue: v }) } as never,
    slots,
    attachTo: document.body
  })
  wrappers.push(w)
  return w
}

const cell = (w: VueWrapper, id: string) => w.get(`[data-kpi="${id}"]`)
const lastEmit = (w: VueWrapper) => w.emitted('update:modelValue')?.slice(-1)[0]

function key(el: Element, k: string) {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
  el.dispatchEvent(e)
  return e
}

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('KpiBand · cells', () => {
  it('tab cells form a tablist with one tab stop; read and static cells are not tabs', () => {
    const w = band({ ariaLabel: 'Usage' })
    expect(w.attributes('role')).toBe('tablist')
    expect(w.attributes('aria-label')).toBe('Usage')
    const tabs = w.findAll('[role="tab"]')
    expect(tabs.map((t) => t.attributes('data-kpi'))).toEqual(['tokens', 'requests', 'cost'])
    expect(tabs.map((t) => t.attributes('aria-selected'))).toEqual(['true', 'false', 'false'])
    expect(tabs.map((t) => t.attributes('tabindex'))).toEqual(['0', '-1', '-1'])
    expect(cell(w, 'tokens').classes()).toContain('is-selected')

    for (const id of ['latency', 'keys']) {
      const c = cell(w, id)
      expect(c.attributes('role')).toBeUndefined()
      expect(c.attributes('tabindex')).toBeUndefined()
      expect(c.attributes('aria-selected')).toBeUndefined()
      expect(c.attributes('data-metric')).toBeUndefined()
    }
    expect(cell(w, 'latency').classes()).toContain('kpi--read')
    expect(cell(w, 'keys').classes()).toContain('kpi--static')
  })

  it('is no tablist without tab cells', () => {
    const w = band({ cells: CELLS.filter((c) => c.role === 'read' || c.role === 'static') })
    expect(w.attributes('role')).toBeUndefined()
  })

  it('keys tab cells to their metric and colours each cell', () => {
    const w = band()
    expect(cell(w, 'cost').attributes('data-metric')).toBe('cost')
    const colour = (id: string) => (cell(w, id).element as HTMLElement).style.getPropertyValue('--c')
    expect(colour('tokens')).toBe('var(--m-token)')
    expect(colour('latency')).toBe('var(--ink-3)')
    expect(colour('keys')).toBe('#123456')
  })

  it('shows the colour key except on static cells or when turned off', () => {
    const w = band({ cells: [...CELLS, { id: 'plain', label: 'Plain', key: false }] })
    const hasKey = (id: string) => cell(w, id).find('.kpi__key').exists()
    expect(hasKey('tokens')).toBe(true)
    expect(hasKey('latency')).toBe(true)
    expect(hasKey('keys')).toBe(false)
    expect(hasKey('plain')).toBe(false)
  })

  it('writes each figure in its kind; a missing value reads "—"', () => {
    const w = band({ values: { tokens: 1_234_567, requests: 128406, cost: 12.5 } })
    const figure = (id: string) => cell(w, id).get('.kpi__num .sr-only').text()
    expect(figure('tokens')).toBe('1.235M')
    expect(figure('requests')).toBe('128,406')
    expect(figure('cost')).toBe('$12.50')
    expect(figure('latency')).toBe('—')
  })

  it('lays cells out in equal columns unless told otherwise', () => {
    // jsdom's CSSOM may normalise 0 to 0px
    expect((band().element as HTMLElement).style.gridTemplateColumns).toMatch(/^repeat\(5, minmax\(0(px)?, 1fr\)\)$/)
    expect((band({ columns: '2fr 1fr 1fr 1fr 1fr' }).element as HTMLElement).style.gridTemplateColumns).toBe('2fr 1fr 1fr 1fr 1fr')
  })
})

describe('KpiBand · selecting', () => {
  it('a click on another tab cell selects it', async () => {
    const w = band()
    await cell(w, 'cost').trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([['cost']])
    expect(cell(w, 'cost').attributes('aria-selected')).toBe('true')
    expect(cell(w, 'cost').attributes('tabindex')).toBe('0')
    expect(cell(w, 'tokens').attributes('tabindex')).toBe('-1')
  })

  it('clicks on the selected cell, a read cell or a static cell do nothing', async () => {
    const w = band()
    await cell(w, 'tokens').trigger('click')
    await cell(w, 'latency').trigger('click')
    await cell(w, 'keys').trigger('click')
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('a button or [data-stop] inside a cell handles its own click', async () => {
    const w = band({}, { 'after-cost': '<button class="info">i</button>', 'sub-cost': '<span data-stop class="stop">x</span>' })
    await cell(w, 'cost').get('.info').trigger('click')
    await cell(w, 'cost').get('.stop').trigger('click')
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })
})

describe('KpiBand · keyboard', () => {
  it('→ moves to the next tab, skipping read cells, wraps, and takes focus along', async () => {
    const w = band()
    const tokens = cell(w, 'tokens').element as HTMLElement
    tokens.focus()
    expect(key(tokens, 'ArrowRight').defaultPrevented).toBe(true)
    await nextTick()
    expect(lastEmit(w)).toEqual(['requests'])
    expect(document.activeElement).toBe(cell(w, 'requests').element)

    key(document.activeElement!, 'ArrowRight')
    await nextTick()
    expect(lastEmit(w)).toEqual(['cost'])
    expect(document.activeElement).toBe(cell(w, 'cost').element)

    key(document.activeElement!, 'ArrowRight')
    await nextTick()
    expect(lastEmit(w)).toEqual(['tokens'])
  })

  it('← wraps from the first tab to the last', async () => {
    const w = band()
    key(cell(w, 'tokens').element, 'ArrowLeft')
    await nextTick()
    expect(lastEmit(w)).toEqual(['cost'])
    expect(document.activeElement).toBe(cell(w, 'cost').element)
  })

  it('Enter or Space selects the focused tab', async () => {
    const w = band()
    expect(key(cell(w, 'requests').element, 'Enter').defaultPrevented).toBe(true)
    expect(lastEmit(w)).toEqual(['requests'])
    await nextTick()
    key(cell(w, 'cost').element, ' ')
    expect(lastEmit(w)).toEqual(['cost'])
    await nextTick()
    // the selected one again: nothing new
    key(cell(w, 'cost').element, 'Enter')
    expect(w.emitted('update:modelValue')).toHaveLength(2)
  })

  it('keys pressed inside a cell (on its own controls) or on non-tab cells are left alone', () => {
    const w = band({}, { 'after-tokens': '<button class="info">i</button>' })
    const inner = key(cell(w, 'tokens').get('.info').element, 'ArrowRight')
    key(cell(w, 'latency').element, 'ArrowRight')
    key(cell(w, 'keys').element, 'Enter')
    expect(inner.defaultPrevented).toBe(false)
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })
})

describe('KpiBand · slots', () => {
  it('fills the head, at, after, sub, body and spark slots of a cell', () => {
    const w = band(
      {},
      {
        'head-tokens': '<em class="head">β</em>',
        'at-tokens': '<time class="at">12:00</time>',
        'after-tokens': '<span class="after">↑</span>',
        'sub-tokens': '<span class="sub">vs last week</span>',
        'body-tokens': '<p class="body">detail</p>',
        'spark-tokens': '<svg class="spark"></svg>'
      }
    )
    const c = cell(w, 'tokens')
    expect(c.find('.kpi__lab .head').exists()).toBe(true)
    expect(c.find('.kpi__at .at').text()).toBe('12:00')
    expect(c.find('.kpi__val .after').exists()).toBe(true)
    expect(c.find('.kpi__sub .sub').text()).toBe('vs last week')
    expect(c.find('.body').exists()).toBe(true)
    expect(c.find('.kpi__spark .spark').exists()).toBe(true)
    // only where given
    expect(cell(w, 'cost').find('.kpi__sub').exists()).toBe(false)
    expect(cell(w, 'cost').find('.kpi__spark').exists()).toBe(false)
  })

  it('cell-<id> replaces the whole cell content', () => {
    const w = band({}, { 'cell-latency': '<div class="custom">p95 1.2s</div>' })
    const c = cell(w, 'latency')
    expect(c.find('.custom').text()).toBe('p95 1.2s')
    expect(c.find('.kpi__lab').exists()).toBe(false)
    expect(c.find('.kpi__val').exists()).toBe(false)
  })
})

describe('KpiBand · fitting the figures', () => {
  function rect(width: number): DOMRect {
    return { width, height: 0, left: 0, right: width, top: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  }

  /** Every figure's cell is 100px wide; a figure's width at full size comes from `natural`, scaled with its font. */
  function stubLayout(natural: Record<string, number>) {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('kpi__val') ? 100 : 0
    })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (!this.classList.contains('kpi__num')) return rect(0)
      const val = this.parentElement as HTMLElement
      const id = (this.closest('[data-kpi]') as HTMLElement).dataset.kpi as string
      const scale = parseFloat(val.style.fontSize) / 16 || 1
      return rect((natural[id] ?? 0) * scale)
    })
  }

  const fontSizes = (w: VueWrapper) => w.findAll('.kpi__val').map((v) => (v.element as HTMLElement).style.fontSize)

  it('does not scale without layout', () => {
    const w = band()
    expect(w.findAll('.is-fit')).toHaveLength(0)
    expect(fontSizes(w).every((s) => s === '')).toBe(true)
  })

  it('steps the whole band down to the largest size at which every figure fits', async () => {
    const natural: Record<string, number> = { tokens: 130, requests: 60 }
    stubLayout(natural)
    const w = band()
    await nextTick()
    // 100 / 130 = 0.77 -> the 76% step, for every cell at once
    expect(w.findAll('.kpi.is-fit')).toHaveLength(CELLS.length)
    expect(new Set(fontSizes(w))).toEqual(new Set(['12.16px']))
  })

  it('round 19: equal displayed texts reuse widths and a changed figure measures its own cell', async () => {
    stubLayout({ tokens: 80, cost: 50 })
    const w = band({ values: { tokens: 3_100_000, cost: 1 } })
    await nextTick()
    const countReads = (id: string) => {
      const el = w.get(`[data-kpi="${id}"] .kpi__num`).element
      const read = vi.fn(el.getBoundingClientRect.bind(el))
      el.getBoundingClientRect = read
      return read
    }
    const token = countReads('tokens')
    const cost = countReads('cost')
    await w.setProps({ values: { tokens: 3_100_001, cost: 1.001 } })
    expect(token).not.toHaveBeenCalled()
    expect(cost).not.toHaveBeenCalled()
    await w.setProps({ values: { tokens: 3_100_001, cost: 2 } })
    expect(token).not.toHaveBeenCalled()
    expect(cost).toHaveBeenCalledOnce()
    await w.setProps({ values: { tokens: 3_100_001, cost: 1 } })
    expect(cost).toHaveBeenCalledOnce()
  })

  it('grows back once the figures fit again', async () => {
    const natural: Record<string, number> = { tokens: 130 }
    stubLayout(natural)
    const w = band({ values: { tokens: 1 } })
    await nextTick()
    expect(w.findAll('.is-fit')).not.toHaveLength(0)

    natural.tokens = 80
    await w.setProps({ values: { tokens: 2 } })
    await nextTick()
    await nextTick()
    expect(w.findAll('.is-fit')).toHaveLength(0)
    expect(fontSizes(w).every((s) => s === '')).toBe(true)
  })

  it('refits on the shell\'s relayout event, never below 60%', async () => {
    const natural: Record<string, number> = { tokens: 90 }
    stubLayout(natural)
    const w = band()
    await nextTick()
    expect(w.findAll('.is-fit')).toHaveLength(0)

    natural.tokens = 400
    window.dispatchEvent(new Event(RELAYOUT_EVENT))
    await nextTick()
    await nextTick()
    expect(new Set(fontSizes(w))).toEqual(new Set([`${16 * 0.6}px`]))
  })
})

// Round 18 (owner decision 5, G7): the figures' size is fitted when the figures or the band's width change — never by a
// change of the band's height alone (a neighbouring cell's line, a chart's reading beside it).
describe('KpiBand · fitting only on a width change', () => {
  function rect(width: number): DOMRect {
    return { width, height: 0, left: 0, right: width, top: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  }
  it('refits when its width changes, not when only its height does', async () => {
    let observed: ((entries: { contentRect: { width: number; height: number } }[]) => void) | null = null
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: typeof observed) {
          observed = cb
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const natural: Record<string, number> = { tokens: 90 }
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('kpi__val') ? 100 : 0
    })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (!this.classList.contains('kpi__num')) return rect(0)
      const val = this.parentElement as HTMLElement
      const id = (this.closest('[data-kpi]') as HTMLElement).dataset.kpi as string
      return rect((natural[id] ?? 0) * (parseFloat(val.style.fontSize) / 16 || 1))
    })
    try {
      const w = band()
      await nextTick()
      observed!([{ contentRect: { width: 900, height: 170 } }])
      await nextTick()
      expect(w.findAll('.is-fit')).toHaveLength(0)
      // the figure would no longer fit, but only the band's height changed: no refit
      natural.tokens = 130
      observed!([{ contentRect: { width: 900, height: 191 } }])
      await nextTick()
      await nextTick()
      expect(w.findAll('.is-fit')).toHaveLength(0)
      // its width changed: refit
      observed!([{ contentRect: { width: 880, height: 191 } }])
      await nextTick()
      await nextTick()
      expect(w.findAll('.kpi.is-fit')).toHaveLength(CELLS.length)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('KpiBand · keyboard reach', () => {
  it('keeps one tab stop on the first tab while none is selected', () => {
    const w = band({ modelValue: null })
    expect(w.findAll('[role="tab"]').map((t) => t.attributes('tabindex'))).toEqual(['0', '-1', '-1'])
  })

  it('Home and End go to the first and the last tab', async () => {
    const w = band({ modelValue: 'requests' })
    key(cell(w, 'requests').element, 'End')
    expect(lastEmit(w)).toEqual(['cost'])
    await nextTick()
    key(cell(w, 'cost').element, 'Home')
    expect(lastEmit(w)).toEqual(['tokens'])
  })
})
