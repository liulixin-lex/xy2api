/**
 * Round 20 phase 2 (track A, the desktop accounts page).
 * - Gd: a table that windows its rows in its box draws its window first, then grows to the whole page in idle slices,
 *   and pauses the rows nobody is looking at (dataTable/useRowGrowth, DataTableRow's setRowPaused).
 * - The guard on Vue's internal `instance.scope`: without a pausable scope the table draws as it did before Gd.
 * - The flip rule's input: the fit's own column need, asked by the table's box (useColumnFit's columnNeedOf), read by
 *   usePaperList's tableNeed (and through it AccountsView's measureFit).
 * - The scroll tracker's start-of-scroll hook that Gd's pausing uses (dataTable/scrollIdle).
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, getCurrentInstance, h, nextTick, ref, type ComponentInternalInstance } from 'vue'

import DataTable from '../DataTable.vue'
import { rowsPausable, setRowPaused } from '../DataTableRow'
import { growRange, useRowGrowth } from '../dataTable/useRowGrowth'
import { columnNeedOf } from '../dataTable/useColumnFit'
import { createScrollIdle } from '../dataTable/scrollIdle'
import { tableNeed } from '@/components/desk/list/usePaperList'
import { TABLE_REGION_KEY } from '@/components/layout/tableRegion'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

async function flushRenders() {
  for (let i = 0; i < 4; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('growRange (Gd: the drawn run of rows)', () => {
  const range = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)

  it('is the window alone with nothing grown, and the window plus the grown rows after', () => {
    const first = growRange(range(0, 13), 100, null, 150, [])
    expect(first.drawn).toEqual({ lo: 0, hi: 13 })
    expect(first.indexes).toEqual(range(0, 13))
    // Grown down to 40: the window still at the top, the run 0–40.
    const grown = growRange(range(0, 13), 100, { lo: 0, hi: 40 }, 150, first.indexes)
    expect(grown.drawn).toEqual({ lo: 0, hi: 40 })
    expect(grown.indexes).toEqual(range(0, 40))
  })

  it('returns the same array while the run is the same, so a scroll inside the drawn rows creates nothing', () => {
    const all = growRange(range(0, 13), 100, { lo: 0, hi: 99 }, 150, [])
    const scrolled = growRange(range(50, 63), 100, all.drawn, 150, all.indexes)
    expect(scrolled.indexes).toBe(all.indexes)
    expect(scrolled.drawn).toEqual({ lo: 0, hi: 99 })
  })

  it('draws the window alone again after a jump past the drawn rows, and drops the farthest rows over the cap', () => {
    const jumped = growRange(range(80, 93), 100, { lo: 0, hi: 30 }, 150, range(0, 30))
    expect(jumped.drawn).toEqual({ lo: 80, hi: 93 })
    // A cap of 20 with 30 drawn below the window: the rows farthest from it go first.
    const capped = growRange(range(0, 9), 100, { lo: 0, hi: 29 }, 20, [])
    expect(capped.drawn).toEqual({ lo: 0, hi: 19 })
    // A run that reaches past a page that got shorter ends at its last row.
    expect(growRange(range(0, 9), 60, { lo: 0, hi: 99 }, 150, []).drawn).toEqual({ lo: 0, hi: 59 })
    // No window (no rows): nothing drawn.
    expect(growRange([], 0, { lo: 0, hi: 9 }, 150, []).drawn).toBeNull()
  })
})

describe("the guard on Vue's internal component scope", () => {
  const Leaf = defineComponent({
    props: { source: { type: Object, required: true } },
    setup(props) {
      return () => h('span', { class: 'leaf' }, String((props.source as { n: number }).n))
    }
  })
  const Row = defineComponent({
    props: { source: { type: Object, required: true } },
    setup(props) {
      return () => h('div', { class: 'row' }, [h('b', String((props.source as { n: number }).n)), h(Leaf, { source: props.source })])
    }
  })
  const host = () => {
    const source = ref({ n: 1 })
    const row = ref<InstanceType<typeof Row> | null>(null)
    const wrapper = mount(defineComponent({ setup: () => () => h(Row, { ref: row, source: source.value }) }))
    return { wrapper, source, row }
  }

  it('tells a Vue that keeps a pausable scope on each component from one that does not', () => {
    let instance: ComponentInternalInstance | null = null
    mount(defineComponent({
      setup() {
        instance = getCurrentInstance()
        return () => h('i')
      }
    }))
    expect(rowsPausable(instance)).toBe(true)
    expect(rowsPausable(null)).toBe(false)
    expect(rowsPausable({} as ComponentInternalInstance)).toBe(false)
    // Something with pause/resume that is not Vue's EffectScope: not trusted.
    expect(rowsPausable({ scope: { pause() {}, resume() {} } } as unknown as ComponentInternalInstance)).toBe(false)
  })

  it('pauses a row and the components inside it: a change in place renders on resume', async () => {
    const shared = ref({ n: 1 })
    const Live = defineComponent({ setup: () => () => h('span', { class: 'live' }, String(shared.value.n)) })
    const LiveRow = defineComponent({ setup: () => () => h('div', [h('b', String(shared.value.n)), h(Live)]) })
    const row = ref<InstanceType<typeof LiveRow> | null>(null)
    const wrapper = mount(defineComponent({ setup: () => () => h(LiveRow, { ref: row }) }))
    setRowPaused(row.value as never, true)
    shared.value = { n: 2 }
    await nextTick()
    expect(wrapper.get('b').text()).toBe('1')
    expect(wrapper.get('.live').text()).toBe('1')
    setRowPaused(row.value as never, false)
    await nextTick()
    expect(wrapper.get('b').text()).toBe('2')
    expect(wrapper.get('.live').text()).toBe('2')
    wrapper.unmount()
  })

  // Review 4 (#12): all or nothing. A row with any component it cannot pause is not paused at all (its text and a
  // control in it never update on different schedules); until then the others in it were paused.
  it('pauses nothing in a row with a component without a pausable scope (a Vue that changed it)', async () => {
    const { wrapper, row } = host()
    const real = (row.value as unknown as { $: ComponentInternalInstance }).$
    const leaf = (real.subTree.children as Array<{ component?: ComponentInternalInstance }>).find((child) => child.component)!.component!
    // The row as a Vue without `instance.scope` would hand it over: no scope on the row, its children as they are.
    const reshaped = { $: { subTree: real.subTree } as unknown as ComponentInternalInstance }
    expect(setRowPaused(reshaped, true)).toBe(false)
    expect((leaf.scope as unknown as { _isPaused: boolean })._isPaused).toBe(false)
    expect((real.scope as unknown as { _isPaused: boolean })._isPaused).toBe(false)
    // A child without one: the row is not paused either.
    const leafless = { $: { ...real, subTree: { ...real.subTree, children: (real.subTree.children as unknown[]).map((child) => ((child as { component?: unknown }).component ? { ...(child as object), component: { subTree: null } } : child)) } } as unknown as ComponentInternalInstance }
    expect(setRowPaused(leafless, true)).toBe(false)
    expect((real.scope as unknown as { _isPaused: boolean })._isPaused).toBe(false)
    // A whole row: paused, and resumed.
    expect(setRowPaused(row.value as never, true)).toBe(true)
    expect((leaf.scope as unknown as { _isPaused: boolean })._isPaused).toBe(true)
    setRowPaused(row.value as never, false)
    expect((leaf.scope as unknown as { _isPaused: boolean })._isPaused).toBe(false)
    // Nothing at all: nothing done.
    expect(() => setRowPaused({ $: { subTree: null } as unknown as ComponentInternalInstance }, true)).not.toThrow()
    expect(() => setRowPaused(null, true)).not.toThrow()
    wrapper.unmount()
  })

  it('turns Gd off when the rows cannot be paused: the table windows its rows as before', () => {
    const mounted: Array<{ unmount(): void }> = []
    const make = (pausable: boolean, docWindow = false) => {
      let growth!: ReturnType<typeof useRowGrowth>
      mounted.push(mount(defineComponent({
        setup() {
          growth = useRowGrowth({
            growRows: () => 150,
            hold: () => false,
            threshold: () => 50,
            pausable,
            docWindow,
            shouldVirtualize: ref(true) as never,
            sortedData: ref([]) as never,
            body: ref(null),
            wrapper: ref(null)
          })
          return () => h('i')
        }
      })))
      return growth
    }
    const on = make(true)
    expect(on.growCap.value).toBe(150)
    expect(on.pauseRows.value).toBe(true)
    expect(typeof on.extractor.value).toBe('function')
    const off = make(false)
    expect(off.growCap.value).toBe(0)
    expect(off.pauseRows.value).toBe(false)
    // TanStack's own range: the window only.
    expect(off.extractor.value).toBeUndefined()
    // Never for a table windowed against the document (the usage tables keep their own window).
    expect(make(true, true).growCap.value).toBe(0)
    mounted.forEach((wrapper) => wrapper.unmount())
  })
})

describe('DataTable grows its box window to the whole page (Gd)', () => {
  const columns = [{ key: 'name', label: 'Name' }]
  const page = (from: number) => Array.from({ length: 100 }, (_, i) => ({ id: from + i, name: `Row ${from + i}` }))
  const mountGrowing = (props: Record<string, unknown> = {}) =>
    mount(DataTable, {
      props: { columns, data: page(1), rowKey: 'id', virtualizeThreshold: 50, estimateRowHeight: 50, growRows: 150, ...props },
      global: { provide: { [TABLE_REGION_KEY as symbol]: ref(true) } },
      attachTo: document.body
    })
  const drawn = (wrapper: ReturnType<typeof mountGrowing>) => wrapper.findAll('tbody tr[data-row-id]').length
  const spacers = (wrapper: ReturnType<typeof mountGrowing>) => wrapper.findAll('tbody tr[aria-hidden="true"]').length
  const allDrawn = (wrapper: ReturnType<typeof mountGrowing>) => ((wrapper.vm as unknown as { $: { exposed: { rowsAllDrawn: { value: boolean } } } }).$.exposed.rowsAllDrawn.value)

  it('draws its window first, then every row; a new page draws its window alone again and grows (rowsAllDrawn follows)', async () => {
    const wrapper = mountGrowing()
    // The first render: the window (the growth's idle slices come after it).
    await nextTick()
    expect((wrapper.vm as unknown as { shouldVirtualize: boolean }).shouldVirtualize).toBe(true)
    expect(drawn(wrapper)).toBeLessThan(40)
    expect(spacers(wrapper)).toBeGreaterThan(0)
    expect(allDrawn(wrapper)).toBe(false)
    await vi.waitFor(() => expect(drawn(wrapper)).toBe(100), { timeout: 4000, interval: 20 })
    await flushRenders()
    expect(spacers(wrapper)).toBe(0)
    expect(allDrawn(wrapper)).toBe(true)

    // Another page (every key new): its window alone, then grown. The page that left the region for this table's
    // overflow is told when every row is drawn again (AccountsView's way back, the flip review's finding 1).
    await wrapper.setProps({ data: page(1001) })
    expect(drawn(wrapper)).toBeLessThan(40)
    expect(allDrawn(wrapper)).toBe(false)
    await vi.waitFor(() => expect(allDrawn(wrapper)).toBe(true), { timeout: 4000, interval: 20 })
    expect(drawn(wrapper)).toBe(100)
    expect(spacers(wrapper)).toBe(0)
    expect(wrapper.find('tbody tr[data-row-id="1050"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('holds its growth while the page asks it to (a page/box switch pending), and goes on once released', async () => {
    const wrapper = mountGrowing({ growHold: true })
    await flushRenders()
    const window = drawn(wrapper)
    expect(window).toBeLessThan(40)
    await new Promise((resolve) => setTimeout(resolve, 300))
    await flushRenders()
    expect(drawn(wrapper)).toBe(window)
    await wrapper.setProps({ growHold: false })
    await vi.waitFor(() => expect(drawn(wrapper)).toBe(100), { timeout: 4000, interval: 20 })
    wrapper.unmount()
  })

  it('keeps a refresh of the same rows drawn: only a new result (more than 20 new records) starts from its window', async () => {
    const wrapper = mountGrowing()
    await vi.waitFor(() => expect(drawn(wrapper)).toBe(100), { timeout: 4000, interval: 20 })
    // A live refresh: new objects, the same records, two new at the top and two gone from the end.
    const rows = page(1).map((row) => ({ ...row, name: `${row.name}*` }))
    await wrapper.setProps({ data: [{ id: 501, name: 'new 1' }, { id: 502, name: 'new 2' }, ...rows.slice(0, 98)] })
    await flushRenders()
    expect(drawn(wrapper)).toBe(100)
    expect(spacers(wrapper)).toBe(0)
    wrapper.unmount()
  })

  it('leaves a phone layout (growRows 0) and a short page as they were', async () => {
    const off = mountGrowing({ growRows: 0 })
    await flushRenders()
    await new Promise((resolve) => setTimeout(resolve, 200))
    await flushRenders()
    expect(drawn(off)).toBeLessThan(40)
    expect(allDrawn(off)).toBe(false)
    off.unmount()
    const short = mountGrowing({ data: page(1).slice(0, 30) })
    await flushRenders()
    expect(drawn(short)).toBe(30)
    expect(allDrawn(short)).toBe(true)
    short.unmount()
  })
})

describe("the flip rule reads the fit's own column need (columnNeedOf, tableNeed)", () => {
  it('is the table less its blank, the extra gaps and the one-line room: the same before and after the fit', async () => {
    const callbacks: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    })
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width: 768px'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const wrapper = mount(DataTable, {
      attachTo: document.body,
      props: {
        rowKey: 'id',
        data: [{ id: 1, name: 'Claude Code - MacBook Pro', notes: 'a long note that wraps', amount: 3 }],
        columns: [
          { key: 'name', label: 'Name', wrap: 130 },
          { key: 'notes', label: 'Notes', wrap: 200 },
          { key: 'amount', label: 'Amount', align: 'right' },
          { key: 'actions', label: 'Actions' }
        ]
      }
    })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const tableEl = box.querySelector('table')!
    const blank = box.querySelector<HTMLElement>('thead th.dt-filler')!
    // One line: the name 180px (50 over its 130 cap), the notes 290px (90 over its 200), read from the fit's probe.
    // Review 4 (#6): a boosted column is as wide as its boosted content (180, 290) while its header's own line is
    // narrower (60); a copy of the header in the probe tells that line.
    const head = { 0: 60, 1: 60 } as Record<string, number>
    const real = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.tagName === 'TH' && this.closest('.dt-probe')) return { width: head[this.dataset.col!] ?? 0 } as DOMRect
      if (this.closest('.dt-probe')) return { width: this.dataset.wcol === '0' ? 180 : 290 } as DOMRect
      if (this.tagName === 'TH' && this.dataset.col !== undefined) {
        const style = getComputedStyle(this)
        const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
        return { width: Math.max(head[this.dataset.col] ?? 0, (this.dataset.col === '0' ? 180 : 290) + pad) } as DOMRect
      }
      return real.call(this)
    })
    let tableWidth = 1000
    let blankWidth = 300
    Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 1000 })
    tableEl.getBoundingClientRect = () => ({ width: tableWidth }) as DOMRect
    blank.getBoundingClientRect = () => ({ width: blankWidth }) as DOMRect
    const report = () => callbacks.forEach((cb) => cb([{ target: box } as ResizeObserverEntry], {} as ResizeObserver))

    // Before any fit: the table less its blank.
    expect(columnNeedOf(box)).toBe(700)
    // The fit gives 50 + 90 of one-line room and two gaps of 40 (300 − 140 = 160 → the 40 cap each).
    report()
    expect(getComputedStyle(box.querySelector('th.dt-col')!).getPropertyValue('--dt-gap-half')).toBe('20px')
    // Laid out with them, the blank is what is left: the need reads the same.
    blankWidth = 300 - 50 - 90 - 2 * 40
    expect(columnNeedOf(box)).toBe(700)
    // Review 4 (#6): the name's header is 210px on its one line: the name column is that wide with or without its 50px
    // boost, so the boost is not taken off (taken off, a real overflow of the columns could read as a fit).
    head[0] = 210
    expect(columnNeedOf(box)).toBe(750)
    // 160px on its line (its padding on top, as the cells'): the boost widens the column by 20 only.
    const nameHead = getComputedStyle(box.querySelector<HTMLElement>('th[data-col="0"]')!)
    head[0] = 160 + (parseFloat(nameHead.paddingLeft) || 0) + (parseFloat(nameHead.paddingRight) || 0)
    expect(columnNeedOf(box)).toBe(730)
    head[0] = 60
    // A wider value (+120) arrives into the gaps and room fitted to the one before: the table is 1040 in its 1000 box
    // for a moment, but its columns need 820, and the flip rule's tableNeed says so (no switch, DataTable refits).
    tableWidth = 1040
    blankWidth = 0
    expect(columnNeedOf(box)).toBe(820)
    // usePaperList's (and AccountsView's) tableNeed takes the fit's answer, not the wrapper's inline properties.
    box.style.setProperty('--dt-gap-half', '30px')
    expect(tableNeed(box, tableEl)).toBe(820)
    // Unmounted: no fit for the box, and tableNeed falls back to its own read (the table less its blank here).
    box.style.removeProperty('--dt-gap-half')
    wrapper.unmount()
    expect(columnNeedOf(box)).toBeNull()
    expect(tableNeed(box, tableEl)).toBe(1040)
  })
})

describe('the visible width (--dt-view-w) is a rule on its readers, not a property every row inherits', () => {
  it('reaches a frozen identity and nothing else; the wrapper carries no inline value', async () => {
    const callbacks: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    })
    const wrapper = mount(DataTable, {
      attachTo: document.body,
      props: {
        rowKey: 'id',
        stickyFirstColumn: true,
        data: [{ id: 1, name: 'alpha', notes: 'n' }],
        columns: [{ key: 'name', label: 'Name' }, { key: 'notes', label: 'Notes' }]
      },
      slots: { 'cell-name': '<span class="table-identity">{{ params.row.name }}</span>', 'cell-notes': '<span class="note">{{ params.row.notes }}</span>' }
    })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    let view = 994
    Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => view })
    const report = () => callbacks.forEach((cb) => cb([{ target: box } as ResizeObserverEntry], {} as ResizeObserver))
    report()
    const identity = box.querySelector<HTMLElement>('td.sticky-col .table-identity')!
    expect(getComputedStyle(identity).getPropertyValue('--dt-view-w')).toBe('994px')
    expect(getComputedStyle(box.querySelector('.note')!).getPropertyValue('--dt-view-w')).toBe('')
    expect(box.style.getPropertyValue('--dt-view-w')).toBe('')
    // The region's gutter (12px) narrows it: the rule follows.
    view = 982
    report()
    expect(getComputedStyle(identity).getPropertyValue('--dt-view-w')).toBe('982px')
    // Review 4 (#13): the document window's copies of its rows (measureClones: .dt-probe > .dt-sandbox > table) read it
    // as the live cells do.
    const probe = box.querySelector<HTMLElement>(':scope > .dt-probe')!
    probe.innerHTML = '<div class="dt-sandbox is-max"><table class="dt-sb-table"><tbody><tr><td class="sticky-col"><span class="table-identity">alpha</span></td></tr></tbody></table></div>'
    expect(getComputedStyle(probe.querySelector('.table-identity')!).getPropertyValue('--dt-view-w')).toBe('982px')
    probe.replaceChildren()
    wrapper.unmount()
  })
})

describe('scrollIdle: the start of a scroll (Gd pauses the rows in view then)', () => {
  const fakeWindow = (scrollEnd: boolean) => {
    const win = new EventTarget() as EventTarget & { document: object; scrollY: number; onscrollend?: null }
    win.document = { documentElement: {} }
    win.scrollY = 0
    if (scrollEnd) win.onscrollend = null
    return win as unknown as Window
  }

  it('tells each start once, until scrollend', () => {
    let now = 1000
    const win = fakeWindow(true)
    const idle = createScrollIdle(win, () => now)
    const start = vi.fn()
    const stop = idle.onScrollStart(start)
    expect(idle.sinceScroll()).toBe(Infinity)
    win.dispatchEvent(new Event('scroll'))
    now += 30
    win.dispatchEvent(new Event('scroll'))
    expect(start).toHaveBeenCalledTimes(1)
    expect(idle.sinceScroll()).toBe(0)
    now += 50
    expect(idle.sinceScroll()).toBe(50)
    win.dispatchEvent(new Event('scrollend'))
    win.dispatchEvent(new Event('scroll'))
    expect(start).toHaveBeenCalledTimes(2)
    stop()
    win.dispatchEvent(new Event('scrollend'))
    win.dispatchEvent(new Event('scroll'))
    expect(start).toHaveBeenCalledTimes(2)
    idle.dispose()
  })

  it('without scrollend, a scroll starts again after SCROLL_IDLE_MS without an event', () => {
    let now = 1000
    const win = fakeWindow(false)
    const idle = createScrollIdle(win, () => now)
    const start = vi.fn()
    idle.onScrollStart(start)
    win.dispatchEvent(new Event('scroll'))
    now += 150
    win.dispatchEvent(new Event('scroll'))
    expect(start).toHaveBeenCalledTimes(1)
    now += 250
    win.dispatchEvent(new Event('scroll'))
    expect(start).toHaveBeenCalledTimes(2)
    idle.dispose()
  })
})
