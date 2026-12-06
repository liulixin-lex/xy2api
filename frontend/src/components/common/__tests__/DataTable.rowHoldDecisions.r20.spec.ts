import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, ref, type PropType } from 'vue'

import { useRowHold } from '../dataTable/useRowHold'
import { holdScrollIdle, userScrolling } from '../dataTable/scrollIdle'

// Round 20 (decisions 2 and 3): the reading place of a document-windowed table while it renders every row (the usage
// tables before the switch, and in print). jsdom has no layout: a row is 40 px tall (a key from 100 up: 50 px, a new
// record that wraps), the list starts `listTop` px down the page, the page is scrolled by `scroll`, and the page's top
// bar covers `bar` px of the viewport.
let listTop = 0
let scroll = 0
let bar = 0
const scrollBy = vi.fn((_x: number, y: number) => {
  scroll += y
})
/**
 * Review 3, #6: the table's corrections are instant scrolls to an absolute place (the root scrolls smoothly, and the
 * numeric window.scrollBy glided the row being read). Recorded as the move they make; window.scrollBy fails the test.
 */
const instantScrollTo = (options: ScrollToOptions) => {
  if (options.behavior !== 'instant') throw new Error(`a correction scrolled with behavior ${options.behavior}`)
  scrollBy(0, (options.top ?? scroll) - scroll)
}
const smoothScrollBy = () => {
  throw new Error('a correction used window.scrollBy (smooth on the root)')
}
const heightOf = (key: string) => (Number(key) >= 100 ? 50 : 40)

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
    refresh: { type: Boolean, default: true }
  },
  setup(props) {
    const wrapper = ref<HTMLElement | null>(null)
    const body = ref<HTMLElement | null>(null)
    useRowHold({
      wrapper,
      body,
      rowKeys: computed(() => props.keys),
      active: () => true,
      decisions: true,
      isRefresh: (_current, previous) => props.refresh && previous.length > 0,
      viewOf: () => ({ parent: null, top: () => bar })
    })
    return () =>
      h('div', { ref: wrapper }, [
        h('table', { tabindex: undefined }, [
          h(
            'tbody',
            { ref: body },
            props.keys.map((key) => h('tr', { key, 'data-row-id': key }, [h('td', key), h('td', [h('button', { class: 'open' }, 'open')])]))
          )
        ])
      ])
  }
})

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i))
const topOf = (key: string) => document.querySelector<HTMLElement>(`tr[data-row-id="${key}"]`)!.getBoundingClientRect().top

beforeEach(() => {
  listTop = 0
  scroll = 0
  bar = 0
  scrollBy.mockClear()
  FakeResizeObserver.all = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll)
  vi.stubGlobal('scrollTo', instantScrollTo)
  vi.stubGlobal('scrollBy', smoothScrollBy)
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

describe('useRowHold, decision 2: a refresh while rows of the list are read', () => {
  it('holds the round-19 row (the first whose top is in view) when it is still on the page', async () => {
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 400 // row 11 at the viewport's top
    await w.setProps({ keys: [...range(100, 104), ...range(1, 25)] })
    await nextTick()
    expect(scrollBy).not.toHaveBeenCalled()
    reportBody()
    expect(scrollBy).toHaveBeenCalledWith(0, 250)
    expect(topOf('11')).toBe(0)
    w.unmount()
  })

  it('holds the nearest other row in view when that row left', async () => {
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 400
    // Rows 11 and 12 were deleted; row 13 (80 px down) is the nearest row in view still on the page.
    await w.setProps({ keys: [...range(1, 10), ...range(13, 30), '31', '32'] })
    await nextTick()
    reportBody()
    expect(scrollBy).toHaveBeenCalledWith(0, -80)
    expect(topOf('13')).toBe(80)
    w.unmount()
  })

  // Every row in view left the page (the same query's new page: thirty new records, each 50 px, so the list grew by
  // 300 px above the reader). The reader stays at the list's end: its new last rows show, no jump to the top.
  it('keeps the list’s bottom edge where it was when every row in view left the page and that edge was in view', async () => {
    vi.stubGlobal('innerHeight', 768)
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 500 // the list's bottom at 700, in view
    await w.setProps({ keys: range(100, 129) })
    await nextTick()
    reportBody()
    expect(scrollBy).toHaveBeenCalledWith(0, 300)
    expect(document.querySelector('tbody')!.getBoundingClientRect().bottom).toBe(700)
    w.unmount()
  })

  it('brings the list’s end to the view’s bottom when every row in view left the page and that end was below it', async () => {
    // Round 20 (operations probe, "pushed"): kept 32 px below the view, the rows on screen were records from higher up
    // the page, not its new last rows.
    vi.stubGlobal('innerHeight', 768)
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 400 // the list's bottom at 800, below the view
    await w.setProps({ keys: range(100, 129) })
    await nextTick()
    reportBody()
    expect(scrollBy).toHaveBeenCalledWith(0, 332)
    expect(document.querySelector('tbody')!.getBoundingClientRect().bottom).toBe(768)
    w.unmount()
  })

  it('moves focus from a row that left to the same control on the last row', async () => {
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 400
    document.querySelector<HTMLElement>('tr[data-row-id="15"] button')!.focus()
    await w.setProps({ keys: range(100, 129) })
    await nextTick()
    expect(document.activeElement).toBe(document.querySelector('tr[data-row-id="129"] button'))
    w.unmount()
  })

  it('leaves focus alone when its row stays', async () => {
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 400
    const button = document.querySelector<HTMLElement>('tr[data-row-id="15"] button')!
    button.focus()
    await w.setProps({ keys: [...range(100, 104), ...range(1, 25)] })
    await nextTick()
    expect(document.activeElement).toBe(button)
    w.unmount()
  })

  it('holds nothing for rows that are not a refresh (another query)', async () => {
    const w = mount(Harness, { props: { keys: range(1, 30), refresh: false }, attachTo: document.body })
    scroll = 400
    await w.setProps({ keys: [...range(100, 104), ...range(1, 25)] })
    await nextTick()
    expect(reportBody()).toBe(false)
    expect(scrollBy).not.toHaveBeenCalled()
    w.unmount()
  })
})

describe('useRowHold, decision 3: new records at the top of the list', () => {
  it('keeps the page where it was when the first row is in view half under the top bar, also against the browser', async () => {
    bar = 40
    listTop = 100
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 90 // row 1 at 10..50: its top under the 40 px bar
    await w.setProps({ keys: [...range(100, 105), ...range(1, 24)] })
    await nextTick()
    // The browser's scroll anchoring keeps the half-hidden row 1 in place (+300 px)…
    scroll += 300
    reportBody()
    // …and the table puts the page back: the new records show at the top.
    expect(scrollBy).toHaveBeenCalledWith(0, -300)
    expect(scroll).toBe(90)
    expect(topOf('100')).toBe(10)
    w.unmount()
  })

  // Round 20 triage 2 (operations probe "band", WebKit, a 20-row page): WebKit's anchoring sends a scroll event for its
  // move before the table corrects it, the shared tracker reads it as the reader's scroll, and the hold used to end
  // there: the page stayed 189 px down and the new records were above the view. The page moved while row 1 kept its
  // place on screen: that is the anchoring, and the page goes back.
  it('puts the page back after the browser’s anchoring also when its scroll event came first', async () => {
    const release = holdScrollIdle()
    bar = 40
    listTop = 100
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 90
    await w.setProps({ keys: [...range(100, 105), ...range(1, 24)] })
    await nextTick()
    scroll += 300
    window.dispatchEvent(new Event('scroll'))
    expect(userScrolling()).toBe(true)
    reportBody()
    expect(scrollBy).toHaveBeenCalledWith(0, -300)
    expect(scroll).toBe(90)
    expect(topOf('100')).toBe(10)
    w.unmount()
    window.dispatchEvent(new Event('scrollend'))
    release()
  })

  it('leaves a real scroll of the reader alone (the first row moved with the page)', async () => {
    const release = holdScrollIdle()
    bar = 40
    listTop = 100
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 90
    await w.setProps({ keys: [...range(100, 105), ...range(1, 24)] })
    await nextTick()
    // The reader scrolled 120 px down as the records came: row 1 moved on screen with the page.
    scroll += 120
    window.dispatchEvent(new Event('scroll'))
    reportBody()
    expect(scrollBy).not.toHaveBeenCalled()
    w.unmount()
    window.dispatchEvent(new Event('scrollend'))
    release()
  })

  it('writes nothing where the browser left the page alone', async () => {
    bar = 40
    listTop = 100
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    scroll = 90
    await w.setProps({ keys: [...range(100, 105), ...range(1, 24)] })
    await nextTick()
    reportBody()
    expect(scrollBy).not.toHaveBeenCalled()
    w.unmount()
  })

  it('holds nothing at the page’s very top (y = 0): the new records show there by themselves', async () => {
    const w = mount(Harness, { props: { keys: range(1, 30) }, attachTo: document.body })
    await w.setProps({ keys: [...range(100, 105), ...range(1, 24)] })
    await nextTick()
    expect(reportBody()).toBe(false)
    w.unmount()
  })
})
