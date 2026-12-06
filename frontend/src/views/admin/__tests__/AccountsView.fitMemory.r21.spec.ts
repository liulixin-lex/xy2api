import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, type PropType } from 'vue'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

// Round 21 (F5, the owner's 1707px start, 2026-12-06): the first rows fit the page mode's box and the values a round
// trip later widen them past it, so the page mode painted 3-6 frames of rows before the region. The settled overflow is
// remembered per user and columns: the next visit starts in the region from its first measure, holds it while the
// values are still coming, and goes back to the page mode once if the data now fits.

/** Ends the page's load in flight (its list request answers). */
const load = vi.hoisted(() => ({ finish: () => {} }))
const finishLoad = () => load.finish()
vi.mock('@/api/admin/schedQuality', () => ({ backendSummary: vi.fn().mockResolvedValue({ at: '', stale: false, global_enabled: true, accounts: [] }), default: {} }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      list: vi.fn(() => new Promise((resolve) => (load.finish = () => resolve({ items: [], total: 0, page: 1, page_size: 20, pages: 0 })))),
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
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ token: 'test-token', isSimpleMode: false, user: { id: 7 } }) }))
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

const FIT_KEY = 'xy2api:accounts-fit:v1'

/** A visit whose first rows fit (1190 in a 1200 box) and whose late values widen them to 1300: it settles in the region. */
async function visitThatOverflows() {
  let width = 1200
  const { wrapper, box, table, layout } = await mountSized(() => width)
  resized(table)
  await settle()
  expect(layout()).toBe('true')
  body.value = 'records'
  width = 1190
  await nextTick()
  await settle()
  expect(layout()).toBe('true')
  finishLoad()
  await flushPromises()
  width = 1300
  resized(table)
  await settle()
  idle()
  await settle()
  resized(box)
  await settle()
  expect(layout()).toBe('false')
  wrapper.unmount()
  body.value = 'skeleton'
}

describe('AccountsView: the settled overflow is remembered for the next visit (round 21, F5)', () => {
  it('starts the next visit in the region while its first rows fit, and keeps it once the values widen them', async () => {
    await visitThatOverflows()
    expect(localStorage.getItem(FIT_KEY)).toContain('"box":1200,"by":100')

    let width = 1200
    const { wrapper, table, layout } = await mountSized(() => width)
    const seen: string[] = []
    const look = () => seen.push(layout()!)
    // The first measure, over the loading skeleton whose header fits: the region (the remembered overflow).
    resized(table)
    await settle()
    look()
    // The first rows fit the box; the values are still coming: it stays.
    body.value = 'records'
    width = 1190
    await nextTick()
    resized(table)
    await settle()
    idle()
    await settle()
    look()
    // The values land and widen them past the box: the region, as remembered.
    finishLoad()
    await flushPromises()
    width = 1300
    resized(table)
    await settle()
    idle()
    await settle()
    look()
    expect(seen).toEqual(['false', 'false', 'false'])
    wrapper.unmount()
  })

  it('data that fits now goes back to the page mode once, after the values are in, and the fit is remembered', async () => {
    await visitThatOverflows()

    let width = 1200
    const { wrapper, table, layout } = await mountSized(() => width)
    const seen: string[] = []
    const look = () => seen.push(layout()!)
    resized(table)
    await settle()
    look()
    body.value = 'records'
    width = 1150
    await nextTick()
    resized(table)
    await settle()
    idle()
    await settle()
    look()
    finishLoad()
    await flushPromises()
    await settle()
    look()
    resized(table)
    await settle()
    idle()
    await settle()
    look()
    expect(seen).toEqual(['false', 'false', 'true', 'true'])
    expect(localStorage.getItem(FIT_KEY)).toBeNull()
    wrapper.unmount()
  })

  it('remembers nothing while the page is hidden', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await visitThatOverflows()
    expect(localStorage.getItem(FIT_KEY)).toBeNull()
  })
})
