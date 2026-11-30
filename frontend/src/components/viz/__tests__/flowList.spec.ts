import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import FlowList, { type FlowRow } from '../FlowList.vue'
import { metaAlternatives } from '../core/flowFit'

const rows: FlowRow[] = [
  { id: 'a', name: 'claude-sonnet-5', value: '132M', meta: '请求 41,090 · 实收 $1.25K', share: 0.6, color: 'var(--rank-1)', act: 'open' },
  { id: 'b', name: 'gpt-6-astra', value: '111M', meta: '请求 34,669 · 实收 $1.06K', share: 0.3, color: 'var(--rank-2)', act: 'filter' },
  { id: '__other', name: '其他 3 个', value: '20.6M', meta: 'gpt-6-mini、grok-4、gemini 等', share: 0.1, color: 'var(--rank-other)', act: 'more' },
  { id: 'c', name: 'unknown', value: '1.2M', meta: '请求 12', share: 0, color: 'var(--rank-other)', act: 'none' }
]

const wrappers: VueWrapper[] = []
function mountList(props: Record<string, unknown> = {}) {
  const w = mount(FlowList, { props: { rows, ribbonWidth: 92, ...props }, attachTo: document.body })
  wrappers.push(w)
  return w
}
afterEach(() => wrappers.splice(0).forEach((w) => w.unmount()))

describe('metaAlternatives', () => {
  it('folds " · " segments whole from the end, down to nothing', () => {
    expect(metaAlternatives({ meta: '请求 1 · Token 2 · 实收 3' })).toEqual(['请求 1 · Token 2 · 实收 3', '请求 1 · Token 2', '请求 1', ''])
  })
  it('folds the names of an "other" row at "、" and keeps "等"', () => {
    expect(metaAlternatives({ meta: 'a、b、c 等' })).toEqual(['a、b、c 等', 'a、b 等', 'a 等', ''])
  })
  it('uses explicit steps when given', () => {
    expect(metaAlternatives({ meta: 'x', metaAlts: ['long', 'short'] })).toEqual(['long', 'short', ''])
  })
})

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

  it('folds the small line whole when it does not fit, and puts the full line in the tip', async () => {
    // jsdom has no layout: give the small line 60px and make text 8px per character.
    const rect = Range.prototype.getBoundingClientRect
    const box = HTMLElement.prototype.getBoundingClientRect
    Range.prototype.getBoundingClientRect = function (this: Range) {
      const n = (this.startContainer as Element).textContent?.length ?? 0
      return { width: n * 8, height: 16, top: 0, left: 0, right: n * 8, bottom: 16, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    }
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const w = this.classList.contains('mrow__name') ? 400 : this.classList.contains('mrow__mt') ? 100 : 300
      return { width: w, height: 20, top: 0, left: 0, right: w, bottom: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    }
    try {
      const w = mountList({ rows: rows.slice(0, 2) })
      await (w.vm as unknown as { fit: () => Promise<void> }).fit()
      await vi.waitFor(() => expect(w.findAll('.mrow')[0].find('.mrow__mt').text()).toBe('请求 41,090'))
      expect(w.findAll('.mrow')[1].find('.mrow__mt').text()).toBe('请求 34,669')
      expect(w.findAll('.mrow')[0].classes()).toContain('is-cut')
    } finally {
      Range.prototype.getBoundingClientRect = rect
      HTMLElement.prototype.getBoundingClientRect = box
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
    const host = w.element.parentElement as HTMLElement
    const reads = vi.fn(() => 400)
    Object.defineProperty(host, 'clientWidth', { configurable: true, get: reads })
    await w.setProps({ rows: rows.map((r) => ({ ...r, share: r.share })) })
    await nextTick()
    expect(reads).not.toHaveBeenCalled()
    await w.setProps({ rows: rows.map((r, i) => (i === 0 ? { ...r, meta: '请求 41,091 · 实收 $1.25K' } : r)) })
    await nextTick()
    expect(reads).toHaveBeenCalled()
    // measured with the new text already in the DOM
    expect(w.text()).toContain('41,091')
  })
})
