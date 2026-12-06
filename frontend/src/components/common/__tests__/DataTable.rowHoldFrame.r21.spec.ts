import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, ref, type PropType } from 'vue'

import { useRowHold } from '../dataTable/useRowHold'

// Round 21 (F3): the row being read is put back in the first frame after the patch, before that frame paints, also when
// the body's ResizeObserver report comes a frame late (the patch inside another observer's delivery). The answer that
// brings a refresh is patched in its own task; the hold writes nothing there (no forced layout) and corrects in the next
// frame's animation callbacks, which run before that frame's layout and paint. Round 20's anchor probe sometimes read
// the rows between that task and the frame ("post" sample after the answer's task) and counted 65 px that no frame
// painted; the browsers' own frames show 0 px (r21-F3 report). jsdom has no layout: a row is 40 px tall (a key from 100
// up: 65 px, a new record that wraps), the list starts `listTop` px down the page, the page is scrolled by `scroll`.
let listTop = 0
let scroll = 0
const scrollBy = vi.fn((_x: number, y: number) => {
  scroll += y
})
const instantScrollTo = (options: ScrollToOptions) => {
  if (options.behavior !== 'instant') throw new Error(`a correction scrolled with behavior ${options.behavior}`)
  scrollBy(0, (options.top ?? scroll) - scroll)
}
const heightOf = (key: string) => (Number(key) >= 100 ? 65 : 40)

/** The page's animation-frame callbacks: run one frame's worth with `runFrame` (its callbacks come before its paint). */
let frames = new Map<number, FrameRequestCallback>()
let frameId = 0
const runFrame = () => {
  const due = frames
  frames = new Map()
  for (const cb of due.values()) cb(performance.now())
}

class FakeResizeObserver {
  static all: FakeResizeObserver[] = []
  targets = new Set<Element>()
  constructor(public callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this)
  }
  observe(target: Element) {
    this.targets.add(target)
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
  }
}
const reportBody = () => {
  const body = document.querySelector('tbody')!
  const holder = FakeResizeObserver.all.find((o) => o.targets.has(body))
  holder?.callback([], holder as unknown as ResizeObserver)
  return !!holder
}

const Harness = defineComponent({
  props: {
    keys: { type: Array as PropType<string[]>, required: true },
    decisions: { type: Boolean, default: true }
  },
  setup(props) {
    const wrapper = ref<HTMLElement | null>(null)
    const body = ref<HTMLElement | null>(null)
    useRowHold({
      wrapper,
      body,
      rowKeys: computed(() => props.keys),
      active: () => true,
      decisions: props.decisions,
      isRefresh: (_current, previous) => previous.length > 0,
      viewOf: () => ({ parent: null, top: () => 0 })
    })
    return () =>
      h('div', { ref: wrapper }, [
        h('table', [h('tbody', { ref: body }, props.keys.map((key) => h('tr', { key, 'data-row-id': key }, [h('td', key)])))])
      ])
  }
})

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i))
const topOf = (key: string) => document.querySelector<HTMLElement>(`tr[data-row-id="${key}"]`)!.getBoundingClientRect().top

beforeEach(() => {
  listTop = 0
  scroll = 0
  scrollBy.mockClear()
  frames = new Map()
  FakeResizeObserver.all = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++frameId, cb)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll)
  vi.stubGlobal('scrollTo', instantScrollTo)
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const rect = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 800, width: 800, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    if (this.tagName === 'TR' && this.parentElement) {
      let top = listTop - scroll
      for (const tr of Array.from(this.parentElement.children) as HTMLElement[]) {
        if (tr === this) break
        top += heightOf(tr.dataset.rowId!)
      }
      return rect(top, heightOf(this.dataset.rowId!))
    }
    if (this.tagName === 'TBODY') {
      const total = (Array.from(this.children) as HTMLElement[]).reduce((sum, tr) => sum + heightOf(tr.dataset.rowId!), 0)
      return rect(listTop - scroll, total)
    }
    return rect(0, 0)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('useRowHold puts the row being read back before the first frame after the patch paints', () => {
  // The failing cell of round 20's probe: a 20-row usage page at a phone's width, the reader mid-page, one new record.
  it('in that frame’s animation callbacks when the body’s report comes a frame late (usage table, decision 2)', async () => {
    const w = mount(Harness, { props: { keys: range(1, 20) }, attachTo: document.body })
    scroll = 400 // row 11 at the viewport's top
    await w.setProps({ keys: ['100', ...range(1, 19)] })
    await nextTick()
    // The patch's own task: the row has moved in the DOM, nothing is written yet (no layout forced there).
    expect(topOf('11')).toBe(65)
    expect(scrollBy).not.toHaveBeenCalled()
    // The next frame: its animation callbacks run before its layout and paint, the report is not there yet.
    runFrame()
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy).toHaveBeenCalledWith(0, 65)
    expect(topOf('11')).toBe(0)
    // The report that follows finds the row in place and writes nothing.
    reportBody()
    expect(scrollBy).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('in that frame’s animation callbacks for any table rendering every row (round 19’s hold)', async () => {
    const w = mount(Harness, { props: { keys: range(1, 20), decisions: false }, attachTo: document.body })
    scroll = 400
    await w.setProps({ keys: ['101', '100', ...range(1, 18)] })
    await nextTick()
    expect(scrollBy).not.toHaveBeenCalled()
    runFrame()
    expect(scrollBy).toHaveBeenCalledWith(0, 130)
    expect(topOf('11')).toBe(0)
    w.unmount()
  })

  it('once: a frame whose report came first finds nothing left to do', async () => {
    const w = mount(Harness, { props: { keys: range(1, 20) }, attachTo: document.body })
    scroll = 400
    await w.setProps({ keys: ['100', ...range(1, 19)] })
    await nextTick()
    expect(scrollBy).not.toHaveBeenCalled()
    // Review RF #5: the report makes the correction itself (with body observation off, nothing would be written here).
    expect(reportBody()).toBe(true)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy).toHaveBeenCalledWith(0, 65)
    expect(topOf('11')).toBe(0)
    // The frame that follows finds the row in place and adds no second correction.
    runFrame()
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(topOf('11')).toBe(0)
    w.unmount()
  })
})
