import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, type PropType } from 'vue'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

// Round 20 triage (2026-12-06): the page/region rule waited for the browser's idle before leaving the page mode, also
// while the table drew no record yet (its header over the loading skeleton). The first answer landed during that wait,
// so the whole first page was drawn in the page mode and then moved to the region: 1920px with all 31 columns, 4x CPU,
// first rows 0.6-0.7 s later than round 19, then a 0.6-1.2 s task. A header that alone overflows is a lasting overflow
// (rows only widen columns): the region at once. With records drawn the wait stays (the flip fix's rule).

vi.mock('@/api/admin/schedQuality', () => ({ backendSummary: vi.fn().mockResolvedValue({ at: '', stale: false, global_enabled: true, accounts: [] }), default: {} }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      list: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 0 }),
      getBatchTodayStats: vi.fn().mockResolvedValue({ stats: {} }),
      getBatchUsage: vi.fn().mockResolvedValue({ usage: {}, errors: {} }),
      getUpstreamBillingProbeSettings: vi.fn().mockResolvedValue({ enabled: true, interval_minutes: 30 }),
      getUpstreamBalances: vi.fn().mockResolvedValue({ items: [] })
    },
    proxies: { getAll: vi.fn().mockResolvedValue([]) },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
  }
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn() }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ token: 'test-token', isSimpleMode: false }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

/**
 * The table's body: DataTable's skeleton (placeholders, no record) or record rows (DataTable's data-row-id); `reasons`:
 * records whose status shows its reason line in the flow (AccountStatusCell, before its first report folds it).
 */
const body = ref<'skeleton' | 'records' | 'reasons'>('skeleton')
const statusCell = () =>
  h('td', [h('div', { class: 'account-status' }, [h('span', { class: 'status-dot' }), h('span', { class: 'account-status__label' }, 'error'), h('span', { class: 'account-status__detail' }, 'a long reason')])])
const DataTableStub = defineComponent({
  props: { columns: { type: Array as PropType<Array<{ key: string; label: string }>>, required: true } },
  setup(props, { expose }) {
    const box = ref<HTMLElement | null>(null)
    expose({ tableWrapperEl: box })
    return () =>
      h('div', { ref: box, class: 'table-wrapper' }, [
        h('table', [
          h('thead', [h('tr', props.columns.map((column) => h('th', { key: column.key }, column.label)))]),
          h(
            'tbody',
            body.value === 'skeleton'
              ? [h('tr', { key: 's1', 'aria-hidden': 'true' }), h('tr', { key: 's2', 'aria-hidden': 'true' })]
              : [h('tr', { key: 'r1', 'data-row-id': '1' }, body.value === 'reasons' ? [statusCell()] : []), h('tr', { key: 'r2', 'data-row-id': '2' })]
          )
        ])
      ])
  }
})

function mountView() {
  return mount(AccountsView, {
    attachTo: document.body,
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: {
          props: ['pageScroll'],
          template: '<div data-test="layout" :data-page-scroll="String(pageScroll)"><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>'
        },
        DataTable: DataTableStub,
        AccountsToolbar: { template: '<div><slot name="more-actions" /><slot name="tools" /></div>' },
        AccountsToolRow: { template: '<div><slot name="tools" /></div>' },
        AccountToolsMenu: true,
        AccountBulkActionsBar: true,
        Pagination: true,
        Icon: true,
        Teleport: true
      }
    }
  })
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
const settle = async () => {
  await nextTick()
  await frame()
  await new Promise<void>((resolve) => setTimeout(resolve, 20))
  await frame()
}

/** The page's ResizeObservers: `resized(el)` reports `el` to those observing it. */
const observing = new Map<Element, Array<() => void>>()
class ReportingResizeObserver {
  private readonly report: ResizeObserverCallback
  constructor(report: ResizeObserverCallback) {
    this.report = report
  }
  observe(el: Element) {
    observing.set(el, [...(observing.get(el) ?? []), () => this.report([{ target: el } as ResizeObserverEntry], this as unknown as ResizeObserver)])
  }
  unobserve() {}
  disconnect() {}
}
const resized = (el: Element) => observing.get(el)?.forEach((report) => report())

/** A browser that never goes idle until told to (`idle()` runs the callbacks asked for so far). */
let idleQueue: Array<() => void> = []
const idle = () => {
  const queued = idleQueue
  idleQueue = []
  queued.forEach((run) => run())
}

beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  body.value = 'skeleton'
  observing.clear()
  idleQueue = []
  vi.stubGlobal('ResizeObserver', ReportingResizeObserver)
  vi.stubGlobal('requestIdleCallback', (run: IdleRequestCallback) => {
    idleQueue.push(() => run({ didTimeout: false, timeRemaining: () => 50 }))
    return idleQueue.length
  })
  vi.stubGlobal('cancelIdleCallback', () => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mountSized(tableWidth: () => number) {
  const wrapper = mountView()
  await flushPromises()
  const box = wrapper.get('.table-wrapper').element as HTMLElement
  const table = box.querySelector('table')!
  Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 1200 })
  Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => Math.max(1200, tableWidth()) })
  Object.defineProperty(table, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, tableWidth(), 400) })
  const area = wrapper.get('.account-table').element as HTMLElement
  Object.defineProperty(area, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, 1240, 600) })
  const layout = () => wrapper.get('[data-test="layout"]').attributes('data-page-scroll')
  return { wrapper, box, table, layout }
}

describe('AccountsView: a header that alone overflows takes the region at once (round 20 triage)', () => {
  it('leaves the page mode in the next frame while no record is drawn, without waiting for the idle, and stays once the records come', async () => {
    let width = 1200
    const { wrapper, table, layout } = await mountSized(() => width)
    expect(layout()).toBe('true')

    // The loading skeleton under a header 300px wider than the box: the region, the browser never idle meanwhile.
    width = 1500
    resized(table)
    await settle()
    expect(layout()).toBe('false')

    // The first answer drawn in the region: the table only wider. It stays there (no way back: the columns overflow).
    body.value = 'records'
    width = 1560
    await nextTick()
    resized(table)
    await settle()
    idle()
    await settle()
    expect(layout()).toBe('false')
    wrapper.unmount()
  })

  it('with records drawn, an overflow their reasons could still fold back waits for the browser to be idle', async () => {
    body.value = 'reasons'
    let width = 1200
    const { wrapper, table, layout } = await mountSized(() => width)
    // The status column's content: 320px, its reason line in the flow (jsdom has no text boxes to read the word from:
    // the whole content may fold back, more than the 300px overflow below).
    const cell = table.querySelector('.account-status') as HTMLElement
    Object.defineProperty(cell, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, 320, 40) })
    expect(layout()).toBe('true')

    width = 1500
    resized(table)
    await settle()
    expect(layout()).toBe('true')
    expect(idleQueue.length).toBeGreaterThan(0)

    idle()
    await settle()
    expect(layout()).toBe('false')
    wrapper.unmount()
  })

  it('keeps the page mode for a header that fits', async () => {
    let width = 1200
    const { wrapper, table, layout } = await mountSized(() => width)
    width = 1201
    resized(table)
    await settle()
    expect(layout()).toBe('true')
    wrapper.unmount()
  })
})

// Round 21 (F4, the owner's start, 2026-12-06): with the columns overflowing, the page mode painted its first rows for
// 2-6 frames before the region (the browser's idle wait). An overflow no reason fold can take back is sure: measured as
// the records are drawn (a mutation's report, before the frame is laid out), the region with no frame and no idle.
describe('AccountsView: a sure overflow takes the region as the records are drawn (round 21, F4)', () => {
  it('records drawn into the skeleton, their columns 300px past the box: the region before any frame or idle', async () => {
    let width = 1200
    const { wrapper, layout } = await mountSized(() => width)
    expect(layout()).toBe('true')

    // The first answer: records 300px too wide, no reason line to fold. No observer report, no frame, no idle.
    body.value = 'records'
    width = 1500
    await nextTick()
    await Promise.resolve()
    await nextTick()
    expect(layout()).toBe('false')

    // It stays: the same records, every row drawn, still 300px past the page mode's box.
    resized(wrapper.get('.table-wrapper').element)
    await settle()
    idle()
    await settle()
    expect(layout()).toBe('false')
    wrapper.unmount()
  })

  it('records that fit the box keep the page mode', async () => {
    let width = 1200
    const { wrapper, layout } = await mountSized(() => width)
    body.value = 'records'
    width = 1190
    await nextTick()
    await Promise.resolve()
    await nextTick()
    expect(layout()).toBe('true')
    wrapper.unmount()
  })
})
