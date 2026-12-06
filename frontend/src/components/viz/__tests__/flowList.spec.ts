import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import FlowList, { type FlowRow } from '../FlowList.vue'

const rows: FlowRow[] = [
  { id: 'a', name: 'claude-sonnet-5', value: '132M', details: [['请求', '41,090'], ['实收', '$1.25K']], share: 0.6, color: 'var(--rank-1)', act: 'open' },
  { id: 'b', name: 'gpt-6-astra', value: '111M', details: [['请求', '34,669'], ['实收', '$1.06K']], share: 0.3, color: 'var(--rank-2)', act: 'filter' },
  { id: '__other', name: '其他 3 个', value: '20.6M', meta: 'gpt-6-mini、grok-4、gemini 等', share: 0.1, color: 'var(--rank-other)', act: 'more' },
  { id: 'c', name: 'unknown', value: '1.2M', details: [['请求', '12']], share: 0, color: 'var(--rank-other)', act: 'none' }
]

const wrappers: VueWrapper[] = []
function mountList(props: Record<string, unknown> = {}) {
  const w = mount(FlowList, { props: { rows, ribbonWidth: 92, ...props }, attachTo: document.body })
  wrappers.push(w)
  return w
}
afterEach(() => wrappers.splice(0).forEach((w) => w.unmount()))

/** The heights fit() reads: a row part's box (its computed height; null leaves the element's own). */
function stubPartHeights(heightOf: (el: Element) => number | null) {
  const real = window.getComputedStyle
  return vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = real(el, pseudo)
    const h = /\bmrow__(nm|v|pc)\b/.test((el as Element).className) ? heightOf(el) : null
    return h == null ? style : new Proxy(style, { get: (target, key) => (key === 'height' ? `${h}px` : Reflect.get(target, key)) })
  })
}

describe('FlowList', () => {
  it('draws one ribbon and one row per item; rows that act are buttons, the inert row is not', () => {
    const w = mountList()
    expect(w.findAll('g.xy-ribbon')).toHaveLength(4)
    const r = w.findAll('.mrow')
    expect(r).toHaveLength(4)
    expect(r[0].element.tagName).toBe('BUTTON')
    expect(r[3].element.tagName).toBe('DIV')
    expect(r[3].classes()).toContain('is-inert')
    expect(r[1].attributes('aria-pressed')).toBe('false')
    // Height follows the rows: 2 × top + n × row height.
    expect((w.element as HTMLElement).style.height).toBe(`${6 * 2 + 4 * 46}px`)
  })

  it('writes names, values and shares in full (default share from the ratio)', () => {
    const w = mountList()
    const first = w.findAll('.mrow')[0]
    expect(first.find('.mrow__name').text()).toBe('claude-sonnet-5')
    expect(first.find('.mrow__v').text()).toBe('132M')
    expect(first.find('.mrow__pc').text()).toBe('60.0%')
  })

  it('emits pick for open/filter/drawer rows and more for the rest row', async () => {
    const w = mountList()
    await w.findAll('.mrow')[0].trigger('click')
    await w.findAll('.mrow')[2].trigger('click')
    await w.findAll('.mrow')[3].trigger('click')
    expect(w.emitted('pick')).toHaveLength(1)
    expect((w.emitted('pick')![0][0] as FlowRow).id).toBe('a')
    expect(w.emitted('more')).toHaveLength(1)
  })

  it('keeps the focused row lit and dims its ribbon partners; marks the open row', async () => {
    const w = mountList({ focus: 'b', open: 'a' })
    await nextTick()
    expect(w.find('.flow__rows').classes()).toContain('is-focused')
    expect(w.findAll('.mrow')[1].classes()).toContain('is-on')
    expect(w.findAll('.mrow')[1].attributes('aria-pressed')).toBe('true')
    expect(w.findAll('.mrow')[0].classes()).toContain('is-open')
    expect(w.find('g.xy-ribbon[data-id="a"]').classes()).toContain('is-dim')
    expect(w.find('g.xy-ribbon[data-id="b"]').classes()).not.toContain('is-dim')
  })

  it('previews a row under the mouse and lets go when the pointer leaves', async () => {
    const w = mountList()
    const over = new MouseEvent('pointerover', { bubbles: true })
    Object.defineProperty(over, 'pointerType', { value: 'mouse' })
    w.findAll('.mrow')[1].element.dispatchEvent(over)
    await nextTick()
    expect(w.find('.flow__rows').classes()).toContain('is-previewing')
    expect(w.findAll('.mrow')[1].classes()).toContain('is-hl')
    const leave = new MouseEvent('pointerleave')
    Object.defineProperty(leave, 'pointerType', { value: 'mouse' })
    w.find('.flow__rows').element.dispatchEvent(leave)
    await nextTick()
    expect(w.find('.flow__rows').classes()).not.toContain('is-previewing')
  })

  it('shows an end glyph per action when icons are on', () => {
    const w = mountList({ icons: true })
    expect(w.classes()).toContain('flow--go')
    expect(w.findAll('.mrow__go')).toHaveLength(4)
    expect(w.findAll('.mrow__go svg')).toHaveLength(3)
  })

  // Round 18 (owner: one place, one field; G1): a row reads its name, the list's figure and its share; the row's other
  // figures are its tip, each with its label — no second line mixing two measures.
  it('writes one field per place: name, figure, share; the other figures are the row\'s labelled tip', () => {
    const w = mountList()
    const first = w.findAll('.mrow')[0]
    expect(first.find('.mrow__mt').exists()).toBe(false)
    expect(first.text()).not.toContain('41,090')
    expect(first.findAll(':scope > span').map((el) => el.classes()[0])).toEqual(['mrow__nm', 'mrow__v', 'mrow__pc'])
    expect(first.classes()).toContain('has-tip')
    expect((first.element as HTMLElement & { __tipText?: unknown }).__tipText).toEqual({ title: 'claude-sonnet-5', rows: [['请求', '41,090'], ['实收', '$1.25K']] })
    // an inert row with a tip can still be reached from the keyboard
    expect(w.findAll('.mrow')[3].attributes('tabindex')).toBe('0')
  })

  // G4 (fix pass, R-rules F11): a name breaks only at the natural points of its kind (BreakText): a model or key name
  // (the default, 'slug') after "-", "_", "." before a letter, "/"; an endpoint ('path') after "/" and ":"; a group
  // name ('name') never inside a word or brackets.
  it('breaks a name only at the natural points of its kind', () => {
    const pieces = (name: string, props: Record<string, unknown> = {}) =>
      mountList({ rows: [{ ...rows[0], name }], ...props }).findAll('.mrow__name .bt-seg').map((seg) => seg.text())
    expect(pieces('claude-sonnet-4-5-20250929')).toEqual(['claude-', 'sonnet-', '4-', '5-', '20250929'])
    expect(pieces('gpt-5.1-codex')).toEqual(['gpt-', '5.1-', 'codex'])
    expect(pieces('/v1beta/models:streamGenerateContent', { nameKind: 'path' })).toEqual(['/v1beta/', 'models:', 'streamGenerateContent'])
    expect(pieces('Enterprise（Europe-North-America-East-West）', { nameKind: 'name' })).toEqual(['Enterprise', '（Europe-North-America-East-West）'])
    expect(pieces('GPT-不降智（微稳定）', { nameKind: 'name' })).toEqual(['GPT-', '不降智', '（微稳定）'])
    // A row may say its own kind.
    expect(pieces('a-b（c-d）', { rows: [{ ...rows[0], name: 'a-b（c-d）', kind: 'name' }] })).toEqual(['a-', 'b', '（c-d）'])
    const w = mountList({ rows: [{ ...rows[0], name: 'gpt-5.1-codex' }] })
    expect(w.get('.mrow__name').text()).toBe('gpt-5.1-codex')
    // The full name is read once (the visible pieces are hidden from a screen reader).
    expect(w.get('.mrow__name').attributes('aria-hidden')).toBe('true')
    expect(w.get('.mrow__nm .sr-only').text()).toBe('gpt-5.1-codex')
  })

  // Round 12's rule (text whole or not at all) over G5: a name is never cut back with a "…". A name that needs a third
  // line at this width is written whole and every row grows by that line (the ribbons follow); a hover changes nothing.
  it('writes a name that needs a third line whole: no fold mark, every row a line taller, the same on hover', async () => {
    const box = HTMLElement.prototype.getBoundingClientRect
    const line = 17
    const heightOf = (el: Element) => {
      const id = el.closest<HTMLElement>('.mrow')?.dataset.id
      return el.classList.contains('mrow__nm') ? (id === 'g' ? 3 * line : 2 * line) : el.classList.contains('mrow__v') ? 18 : el.classList.contains('mrow__pc') ? 15 : 20
    }
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const h = heightOf(this)
      return { width: 300, height: h, top: 0, left: 0, right: 300, bottom: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    }
    const styles = stubPartHeights(heightOf)
    try {
      const long = { ...rows[2], id: 'g', name: 'alpha-beta-gamma-delta-epsilon', act: 'none' as const, meta: undefined, details: undefined }
      const w = mountList({ rows: [rows[0], long] })
      await (w.vm as unknown as { fit: () => Promise<void> }).fit()
      await nextTick()
      await nextTick()
      const name = w.findAll('.mrow__name')[1]
      expect(name.text()).toBe('alpha-beta-gamma-delta-epsilon')
      expect(name.find('[data-hide]').exists()).toBe(false)
      expect(w.html()).not.toContain('mrow__fold')
      expect(w.html()).not.toContain('…')
      // Every row (and the ribbons) takes the third line: 3 × 17 + 2 × the row's padding.
      const rowH = (w.findComponent({ name: 'FlowRibbons' }).props('rowH') as number)
      expect(rowH).toBeGreaterThan(46)
      const before = rowH
      const over = new MouseEvent('pointerover', { bubbles: true })
      Object.defineProperty(over, 'pointerType', { value: 'mouse' })
      w.findAll('.mrow')[1].element.dispatchEvent(over)
      await nextTick()
      expect(w.findComponent({ name: 'FlowRibbons' }).props('rowH')).toBe(before)
    } finally {
      HTMLElement.prototype.getBoundingClientRect = box
      styles.mockRestore()
    }
  })

  // A single piece wider than the column is the one case that wraps inside (break-word): the rows grow evenly for it.
  it('makes every row taller when a single piece wraps past two lines, and the ribbons follow', async () => {
    const box = HTMLElement.prototype.getBoundingClientRect
    let nameH = 34
    const heightOf = (el: Element) => (el.classList.contains('mrow__nm') ? nameH : el.classList.contains('mrow__v') ? 18 : el.classList.contains('mrow__pc') ? 15 : 20)
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const h = heightOf(this)
      return { width: 300, height: h, top: 0, left: 0, right: 300, bottom: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    }
    const styles = stubPartHeights(heightOf)
    try {
      const w = mountList({ rows: rows.slice(0, 2) })
      await (w.vm as unknown as { fit: () => Promise<void> }).fit()
      await nextTick()
      await nextTick()
      expect((w.element as HTMLElement).style.height).toBe(`${6 * 2 + 2 * 46}px`)
      nameH = 51
      await (w.vm as unknown as { fit: () => Promise<void> }).fit()
      await vi.waitFor(() => expect((w.element as HTMLElement).style.height).toBe(`${6 * 2 + 2 * 59}px`))
      expect((w.findAll('.mrow')[0].element as HTMLElement).style.height).toBe('59px')
      expect(w.findComponent({ name: 'FlowRibbons' }).props('rowH')).toBe(59)
      // a hover (a preview) leaves the height alone
      const over = new MouseEvent('pointerover', { bubbles: true })
      Object.defineProperty(over, 'pointerType', { value: 'mouse' })
      w.findAll('.mrow')[1].element.dispatchEvent(over)
      await nextTick()
      expect((w.element as HTMLElement).style.height).toBe(`${6 * 2 + 2 * 59}px`)
    } finally {
      HTMLElement.prototype.getBoundingClientRect = box
      styles.mockRestore()
    }
  })

  // Round 21 (the usage page 6px taller on some loads, rounds 19–20): fit() ran while the panel was still sliding in
  // (motion.css motion-enter, a translate easing out). Translated, a 21px figure's rect read 21.00003px and every row came
  // out 50px instead of 49. The rows take their parts' laid-out heights, which no transform changes.
  it('sizes the rows from the laid-out heights, not from rects a sliding panel has moved by a fraction', async () => {
    const box = HTMLElement.prototype.getBoundingClientRect
    // On screen (translated by 4.71px): float noise; as laid out: 34 / 21 / 18.
    const noisy = (el: Element) => (el.classList.contains('mrow__nm') ? 34.00003 : el.classList.contains('mrow__v') ? 21.00003 : el.classList.contains('mrow__pc') ? 18.00006 : 20)
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const h = noisy(this)
      return { width: 300, height: h, top: 4.71, left: 0, right: 300, bottom: 4.71 + h, x: 0, y: 4.71, toJSON: () => ({}) } as DOMRect
    }
    const styles = stubPartHeights((el) => (el.classList.contains('mrow__nm') ? 34 : el.classList.contains('mrow__v') ? 21 : el.classList.contains('mrow__pc') ? 18 : null))
    try {
      const w = mountList({ rows: rows.slice(0, 2), rowH: 40 })
      await (w.vm as unknown as { fit: () => Promise<void> }).fit()
      await vi.waitFor(() => expect(w.findComponent({ name: 'FlowRibbons' }).props('rowH')).toBe(21 + 18 + 2 + 2 * 4))
      expect((w.findAll('.mrow')[0].element as HTMLElement).style.height).toBe('49px')
    } finally {
      HTMLElement.prototype.getBoundingClientRect = box
      styles.mockRestore()
    }
  })

  it('gives a row its own second action: a focusable button at its end that emits aux, not pick', async () => {
    const withAux = rows.map((r) => (r.id === 'b' ? { ...r, aux: { label: 'users of b' } } : r))
    const w = mountList({ rows: withAux })
    expect(w.findAll('[role="listitem"]')).toHaveLength(4)
    const aux = w.findAll('.mrow__aux')
    expect(aux).toHaveLength(1)
    expect(aux[0].element.tagName).toBe('BUTTON')
    expect(aux[0].attributes('aria-label')).toBe('users of b')
    await aux[0].trigger('click')
    expect(w.emitted('aux')?.[0]?.[0]).toMatchObject({ id: 'b' })
    expect(w.emitted('pick')).toBeUndefined()
    await w.get('.mrow[data-id="b"]').trigger('click')
    expect(w.emitted('pick')).toHaveLength(1)
  })

  // Round 11 (M): the usage page hands over new row objects with the same texts on every table page; that must not
  // re-measure the block (a forced layout of the page, 220ms with 4x CPU). New texts still refit, after the patch.
  it('refits only when a row text changes, not for new row objects with the same texts', async () => {
    const w = mountList()
    await nextTick()
    // Round 19: the row text itself is measured, using the already observed container width.
    const reads = vi.spyOn(w.get('.flow__rows').element, 'getBoundingClientRect').mockReturnValue({ width: 400 } as DOMRect)
    await w.setProps({ rows: rows.map((r) => ({ ...r, share: r.share })) })
    await nextTick()
    expect(reads).not.toHaveBeenCalled()
    // a tip's figures set no size: no refit
    await w.setProps({ rows: rows.map((r, i) => (i === 0 ? { ...r, details: [['请求', '41,091']] as const } : r)) })
    await nextTick()
    expect(reads).not.toHaveBeenCalled()
    await w.setProps({ rows: rows.map((r, i) => (i === 0 ? { ...r, value: '133M' } : r)) })
    await nextTick()
    expect(reads).toHaveBeenCalled()
    // measured with the new text already in the DOM
    expect(w.text()).toContain('133M')
  })
})
