import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, type PropType } from 'vue'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

// Flip fix, follow-up 2 (2026-12-06): the page/region rule waited for the browser's idle before leaving the page mode,
// also while the table drew no record yet (its header over the loading skeleton). The first answer landed during that
// wait, so the whole first page was drawn in the page mode and then moved to the region: 1920px with all 31 columns, 4x
// CPU, first rows 0.6-0.7 s later than before the fix. A header that alone overflows is a lasting overflow (records only
// widen columns): the region at once. With records drawn the wait stays.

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

/** The table's body: DataTable's skeleton (placeholders, no record), its empty state, or record rows (data-row-id). */
const body = ref<'skeleton' | 'empty' | 'records'>('skeleton')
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
              ? [h('tr'), h('tr'), h('tr')]
              : body.value === 'empty'
                ? [h('tr', [h('td', { colspan: props.columns.length }, 'empty')])]
                : [
                    h('tr', { 'data-row-id': '1' }, [
                      h('td', [h('div', { class: 'account-status' }, [h('span', { class: 'account-status__label' }, 'error'), h('span', { class: 'account-status__detail' }, 'a long reason')])])
                    ]),
                    h('tr', { 'data-row-id': '2' })
                  ]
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

describe('AccountsView: a header that alone overflows takes the region at once (flip fix, follow-up 2)', () => {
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
    body.value = 'records'
    let width = 1200
    const { wrapper, table, layout } = await mountSized(() => width)
    // Round 21 (F4): the status column's content, 320px with its reason line in the flow (no text boxes in jsdom: all
    // of it may fold back, more than the 300px overflow). An overflow beyond that is sure (AccountsView.headerOverflow.r20).
    const status = table.querySelector('.account-status') as HTMLElement
    Object.defineProperty(status, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, 320, 40) })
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

  it('takes the region at once for an empty result, and a later result with records stays there (no bounce)', async () => {
    body.value = 'empty'
    let width = 1200
    const { wrapper, table, box, layout } = await mountSized(() => width)
    width = 1260
    resized(table)
    await settle()
    expect(layout()).toBe('false')
    // A result with records: the table only wider; measured again in the region's frames and after the idle.
    body.value = 'records'
    width = 1275
    await nextTick()
    for (let i = 0; i < 3; i++) {
      resized(table)
      resized(box)
      await settle()
      idle()
      await settle()
      expect(layout()).toBe('false')
    }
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
