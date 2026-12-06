/**
 * Round 20, review 4 of the desktop accounts growth (Gd, dataTable/useRowGrowth): each fix with the case the review
 * gave. Rows are told in or out of view by hand (the IntersectionObserver below), a scroll is a window scroll event (the
 * shared scroll tracker), the browser's idle time and animation frames are run by hand where the order matters.
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'

import DataTable from '../DataTable.vue'
import AccountSwitch from '@/components/admin/account/table/AccountSwitch.vue'
import { TABLE_REGION_KEY } from '@/components/layout/tableRegion'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

/** An IntersectionObserver whose reports the test sends. */
class IO {
  static all: IO[] = []
  targets = new Set<Element>()
  constructor(public cb: IntersectionObserverCallback) {
    IO.all.push(this)
  }
  observe = (el: Element) => void this.targets.add(el)
  unobserve = (el: Element) => void this.targets.delete(el)
  disconnect = () => this.targets.clear()
  report(els: Iterable<Element>, isIntersecting: boolean) {
    this.cb([...els].map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry), this as unknown as IntersectionObserver)
  }
}
const lastIO = () => IO.all[IO.all.length - 1]

afterEach(async () => {
  IO.all = []
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  // A test's scroll ends here (the shared scroll tracker is the page's: the next table must not start during it).
  window.dispatchEvent(new Event('scrollend'))
  await wait(300)
})

async function flushRenders() {
  for (let i = 0; i < 4; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Rec = { id: number; name: string; on: boolean }
const records = (n: number, from = 1): Rec[] => Array.from({ length: n }, (_, i) => ({ id: from + i, name: `Row ${from + i}`, on: false }))
const columns = [{ key: 'name', label: 'Name' }, { key: 'on', label: 'On' }, { key: 'pick', label: 'Pick' }]

/** A growing table (the desktop accounts page's settings) whose rows hold the real switch and a check box. */
function mountTable(data: Rec[], props: Record<string, unknown> = {}) {
  const picked = reactive(new Set<number>())
  const toggled: Array<[number, boolean]> = []
  const rows = ref(data)
  const extra = ref<Record<string, unknown>>(props)
  const region = ref(true)
  const wrapper = mount(defineComponent({
    setup: () => () =>
      h(DataTable, { columns, data: rows.value, rowKey: 'id', virtualizeThreshold: 50, estimateRowHeight: 50, growRows: 150, ...extra.value }, {
        'cell-name': ({ row }: { row: Rec }) => h('span', { class: 'nm' }, row.name),
        'cell-on': ({ row }: { row: Rec }) => h(AccountSwitch, { checked: row.on, label: row.name, onToggle: (next: boolean) => toggled.push([row.id, next]) }),
        'cell-pick': ({ row }: { row: Rec }) => h('input', { type: 'checkbox', class: 'pick', checked: picked.has(row.id) })
      })
  }), { global: { provide: { [TABLE_REGION_KEY as symbol]: region } }, attachTo: document.body })
  return { wrapper, picked, toggled, rows, extra, region }
}
const rowEl = (id: number) => document.querySelector<HTMLElement>(`tbody tr[data-row-id="${id}"]`)
const drawn = () => document.querySelectorAll('tbody tr[data-row-id]').length

describe('Gd, review 4', () => {
  it('#1: a press, a key or focus in a paused row brings it up to date before its switch or check box acts', async () => {
    vi.stubGlobal('IntersectionObserver', IO)
    const data = reactive(records(60))
    const { wrapper, picked, toggled } = mountTable(data)
    await flushRenders()
    // The rows in view, then a scroll: they pause (the shared tracker sees a window scroll).
    lastIO().report(lastIO().targets, true)
    window.dispatchEvent(new Event('scroll'))
    // Scheduling turns on for rows 1 and 2, and the page is selected, while they are paused (a live refresh at scroll end).
    data[0].on = true
    data[1].on = true
    picked.add(1)
    picked.add(2)
    picked.add(3)
    await nextTick()
    const sw = (id: number) => rowEl(id)!.querySelector<HTMLButtonElement>('button[role="switch"]')!
    const box = (id: number) => rowEl(id)!.querySelector<HTMLInputElement>('input.pick')!
    expect(sw(1).getAttribute('aria-checked')).toBe('false')
    expect(box(1).checked).toBe(false)
    // A press on row 1's switch: the row shows the record now, in the same task, so the click turns it off.
    sw(1).dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(sw(1).getAttribute('aria-checked')).toBe('true')
    expect(box(1).checked).toBe(true)
    sw(1).click()
    expect(toggled).toEqual([[1, false]])
    // Focus (a Tab) into row 2's check box: the same.
    box(2).dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(box(2).checked).toBe(true)
    expect(sw(2).getAttribute('aria-checked')).toBe('true')
    // Row 3, not touched, waits for the page to be still.
    expect(box(3).checked).toBe(false)
    wrapper.unmount()
  })

  it('#2: a page longer than the cap does not grow at all and pauses nothing (as before round 20); up to the cap it grows', async () => {
    vi.stubGlobal('IntersectionObserver', IO)
    const long = mountTable(records(200))
    await flushRenders()
    const window = drawn()
    expect(window).toBeLessThan(40)
    await wait(300)
    await flushRenders()
    expect(drawn()).toBe(window)
    expect(IO.all).toHaveLength(0)
    long.wrapper.unmount()
    const full = mountTable(records(150))
    await vi.waitFor(() => expect(drawn()).toBe(150), { timeout: 6000, interval: 20 })
    expect(IO.all.length).toBeGreaterThan(0)
    full.wrapper.unmount()
  })

  it('#3: cancels its idle request with cancelIdleCallback only, never an unrelated timer with the same number', async () => {
    const fired = vi.fn()
    const timer = setTimeout(fired, 60) as unknown as number
    const requestIdle = vi.fn(() => timer)
    const cancelIdle = vi.fn()
    vi.stubGlobal('requestIdleCallback', requestIdle)
    vi.stubGlobal('cancelIdleCallback', cancelIdle)
    const { wrapper } = mountTable(records(100))
    await flushRenders()
    expect(requestIdle).toHaveBeenCalled()
    wrapper.unmount()
    expect(cancelIdle).toHaveBeenCalledWith(timer)
    await wait(100)
    expect(fired).toHaveBeenCalledTimes(1)
  })

  it('#4: the browser find mounts the whole page at once while it is still growing, then rows pause as before', async () => {
    vi.stubGlobal('IntersectionObserver', IO)
    // No idle time: the page stays at its first window.
    vi.stubGlobal('requestIdleCallback', vi.fn(() => 1))
    vi.stubGlobal('cancelIdleCallback', vi.fn())
    const { wrapper } = mountTable(records(100))
    await flushRenders()
    expect(drawn()).toBeLessThan(40)
    expect(rowEl(90)).toBeNull()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }))
    await nextTick()
    expect(drawn()).toBe(100)
    expect(rowEl(90)).not.toBeNull()
    // The rows out of view then pause as any drawn row: the observer has them.
    expect(lastIO().targets.has(rowEl(90)!)).toBe(true)
    wrapper.unmount()
  })

  // The scroll tracker listens while a table is mounted (review 3, #16): the scroll starts with the table there, and the
  // page switches the table between its box and the page while the reader is still scrolling.
  it('#7: an observer made during a scroll starts frozen, and rows that mount during it pause until the page is still', async () => {
    vi.stubGlobal('IntersectionObserver', IO)
    const data = reactive(records(60))
    const { wrapper, region } = mountTable(data)
    await flushRenders()
    lastIO().report(lastIO().targets, true)
    window.dispatchEvent(new Event('scroll'))
    // The region gives way to the page during the scroll: a new observer (against the page), and every row drawn.
    region.value = false
    await flushRenders()
    expect(rowEl(50)).not.toBeNull()
    lastIO().report(lastIO().targets, true)
    data[0].name = 'Row 1 changed'
    data[49].name = 'Row 50 changed'
    await nextTick()
    // Still scrolling: a row already in view and a row mounted by the switch both keep what they showed.
    expect(rowEl(1)!.querySelector('.nm')!.textContent).toBe('Row 1')
    expect(rowEl(50)!.querySelector('.nm')!.textContent).toBe('Row 50')
    // The scroll ends; once the page has been still a moment, the rows in view take what changed.
    window.dispatchEvent(new Event('scrollend'))
    await vi.waitFor(() => expect(rowEl(50)!.querySelector('.nm')!.textContent).toBe('Row 50 changed'), { timeout: 2000, interval: 20 })
    expect(rowEl(1)!.querySelector('.nm')!.textContent).toBe('Row 1 changed')
    wrapper.unmount()
  })

  it('#9: growth off (the phone layout) lets every row go, and a report the old observer had queued pauses nothing', async () => {
    vi.stubGlobal('IntersectionObserver', IO)
    const data = reactive(records(60))
    const { wrapper, extra } = mountTable(data)
    await flushRenders()
    const old = lastIO()
    old.report(old.targets, true)
    extra.value = { growRows: 0 }
    await flushRenders()
    // A report the retired observer had queued: row 1 out of view. It must not pause the live row.
    old.report([rowEl(1)!], false)
    data[0].name = 'Row 1 changed'
    await nextTick()
    expect(rowEl(1)!.querySelector('.nm')!.textContent).toBe('Row 1 changed')
    wrapper.unmount()
  })

  it('#11: one slice at a time until its timing is in; a hold cancels the drawn slice\'s frame', async () => {
    const idle: Array<() => void> = []
    vi.stubGlobal('requestIdleCallback', vi.fn((run: () => void) => idle.push(run)))
    vi.stubGlobal('cancelIdleCallback', vi.fn((id: number) => (idle[id - 1] = () => {})))
    const frames = new Map<number, FrameRequestCallback>()
    let frameId = 0
    vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => (frames.set(++frameId, cb), frameId)))
    const cancelFrame = vi.fn((id: number) => frames.delete(id))
    vi.stubGlobal('cancelAnimationFrame', cancelFrame)
    const { wrapper, extra } = mountTable(records(100))
    await flushRenders()
    const window = drawn()
    expect(idle).toHaveLength(1)
    // The slice: two more rows, then its timing waits for its frame.
    const before = frameId
    idle[0]()
    await flushRenders()
    expect(drawn()).toBe(window + 2)
    // The render after it asks for no second slice before the first is timed.
    expect(idle).toHaveLength(1)
    const sliceFrames = [...frames.keys()].filter((id) => id > before)
    expect(sliceFrames.length).toBeGreaterThan(0)
    // A hold (a page/box switch pending): the slice's frame is cancelled.
    extra.value = { growHold: true }
    await flushRenders()
    expect(sliceFrames.some((id) => cancelFrame.mock.calls.some(([called]) => called === id))).toBe(true)
    wrapper.unmount()
  })
})
