/**
 * Round 20 triage 2 (Gd, the desktop accounts page): while the page completes the rows it just loaded (pauseHold: the
 * recent status, groups and today's figures that other requests bring after the load), no drawn row is paused for being
 * out of view, so the rows below the fold take those values as the full page does. Once the page lets go, the rows out
 * of view pause as before. The acceptance probe saw 87 of 100 rows paused before today's figures came: they showed none
 * until scrolled to, and the today column was 4.85 px narrower than round 19's, then widened as they caught up.
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'

import DataTable from '../DataTable.vue'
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
  window.dispatchEvent(new Event('scrollend'))
  await new Promise((resolve) => setTimeout(resolve, 300))
})

async function flushRenders() {
  for (let i = 0; i < 4; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

type Rec = { id: number; name: string; today: string }
const records = (n: number): Rec[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `Row ${i + 1}`, today: '—' }))
const columns = [{ key: 'name', label: 'Name' }, { key: 'today', label: 'Today' }]

/** The desktop accounts page's settings: a page of 40 rows (drawn whole, out-of-view rows paused), growth on. */
function mountTable(data: Rec[], hold: { value: boolean }) {
  return mount(defineComponent({
    setup: () => () =>
      h(DataTable, { columns, data, rowKey: 'id', virtualizeThreshold: 50, estimateRowHeight: 50, growRows: 150, pauseHold: hold.value }, {
        'cell-today': ({ row }: { row: Rec }) => h('span', { class: 'today' }, row.today)
      })
  }), { global: { provide: { [TABLE_REGION_KEY as symbol]: ref(true) } }, attachTo: document.body })
}
const today = (id: number) => document.querySelector(`tbody tr[data-row-id="${id}"] .today`)?.textContent

describe('Gd: the rows a page is still completing are not paused (pauseHold)', () => {
  it('lets a row out of view take what the follow-up brings while held, and pauses it once released', async () => {
    vi.stubGlobal('IntersectionObserver', IO)
    const data = reactive(records(40))
    const hold = ref(true)
    const wrapper = mountTable(data, hold)
    await flushRenders()
    const rows = [...lastIO().targets]
    expect(rows).toHaveLength(40)
    // The first rows are in view, the rest below the fold (the observer's first report).
    lastIO().report(rows.slice(0, 8), true)
    lastIO().report(rows.slice(8), false)
    // Today's figures land for every row while the page still completes its rows.
    data.forEach((row, i) => (row.today = `${i + 1} req`))
    await flushRenders()
    expect(today(1)).toBe('1 req')
    expect(today(30)).toBe('30 req')
    // Released: the rows out of view pause, as before triage 2; those in view stay live.
    hold.value = false
    await flushRenders()
    data[29].today = 'later'
    data[0].today = 'now'
    await flushRenders()
    expect(today(30)).toBe('30 req')
    expect(today(1)).toBe('now')
    // A row out of view takes the change once it comes into view (with the page still).
    lastIO().report([rows[29]], true)
    await flushRenders()
    expect(today(30)).toBe('later')
    wrapper.unmount()
  })

  it('pauses at the release only the rows reported out of view: a row not reported yet stays live', async () => {
    vi.stubGlobal('IntersectionObserver', IO)
    const data = reactive(records(40))
    const hold = ref(true)
    const wrapper = mountTable(data, hold)
    await flushRenders()
    const rows = [...lastIO().targets]
    // Only the last rows have been reported (out of view) when the page lets go.
    lastIO().report(rows.slice(30), false)
    hold.value = false
    await flushRenders()
    data.forEach((row, i) => (row.today = `${i + 1} req`))
    await flushRenders()
    expect(today(5)).toBe('5 req')
    expect(today(35)).toBe('—')
    wrapper.unmount()
  })

  it('without a hold pauses the rows out of view at their first report, as before', async () => {
    vi.stubGlobal('IntersectionObserver', IO)
    const data = reactive(records(40))
    const wrapper = mountTable(data, { value: false })
    await flushRenders()
    const rows = [...lastIO().targets]
    lastIO().report(rows.slice(0, 8), true)
    lastIO().report(rows.slice(8), false)
    data.forEach((row, i) => (row.today = `${i + 1} req`))
    await flushRenders()
    expect(today(1)).toBe('1 req')
    expect(today(30)).toBe('—')
    wrapper.unmount()
  })
})
