import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

// Round 20 phase 2 (track A): the desktop accounts page with Gd, against its page/box rule (measureFit).
// - Gd only with a mouse (growRows 150); the phone layout keeps its whole-page render (growRows 0).
// - Gd's growth is held while a switch from the page mode to the region is pending (track 辛 §6).
// - The flip fix's review, finding 1: a new result (another page, a filter) in the region draws its window first, so the
//   region stays; once Gd has drawn every row and they fit, the page mode comes back, though nothing outside changed
//   and no size changed (the table says it draws every row: rowsAllDrawn).
// DataTable is a stand-in here: its box, its table's width and its spacer rows are set by each test.

const { listAccounts, backendSummary, todayStats, getById } = vi.hoisted(() => ({
  getById: vi.fn(async (id: number) => ({ id, name: `acc-${id}`, platform: 'openai', type: 'oauth', group_ids: [53] })),
  listAccounts: vi.fn(),
  backendSummary: vi.fn(),
  todayStats: vi.fn()
}))

vi.mock('@/api/admin/schedQuality', () => ({ default: { accountDetail: vi.fn(() => new Promise(() => {})), groupBoard: vi.fn(), getGroupPolicy: vi.fn() }, backendSummary }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      list: listAccounts,
      getById,
      getBatchTodayStats: todayStats,
      getUpstreamBillingProbeSettings: vi.fn().mockResolvedValue({ enabled: true, interval_minutes: 30 }),
      getUpstreamBalances: vi.fn().mockResolvedValue({ balances: [] }),
      getBatchUsage: vi.fn().mockResolvedValue({ usage: {}, errors: {} })
    },
    proxies: { getAll: vi.fn().mockResolvedValue([]) },
    groups: { getAll: vi.fn().mockResolvedValue([{ id: 53, name: '晨星组', platform: 'openai', sort_order: 0 }]) }
  }
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn() }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ token: 'test-token', isSimpleMode: false, isAdmin: false }) }))
vi.mock('@/composables/useAdminPermission', async () => {
  const { computed } = await vi.importActual<typeof import('vue')>('vue')
  return { useAdminPermission: () => ({ canView: computed(() => true), canManage: computed(() => true), has: () => true, isSuperAdmin: computed(() => true) }) }
})
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key), te: () => true }) }
})

const ROWS = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, name: `acc-${i + 1}`, platform: 'openai', type: 'oauth', status: 'active', schedulable: true, group_ids: [53] }))

/** What the stand-ins were last given. */
const seen: { growRows?: number; growHold?: boolean; pageScroll?: boolean } = {}
/** The stand-in table: a box of `box` px holding a table `width` px wide, windowed (a spacer row) or every row drawn. */
const table = { box: 1200, width: 1290 }
const rowsAllDrawn = ref(true)
let boxEl: HTMLElement | null = null
const DataTableStub = defineComponent({
  name: 'DataTable',
  props: ['growRows', 'growHold', 'data', 'columns'],
  setup(props, { expose }) {
    const box = ref<HTMLElement | null>(null)
    expose({ tableWrapperEl: box, rowsAllDrawn, scrollToTop: () => {}, isAtTop: () => true, virtualizer: null, sortedData: null })
    return () => {
      seen.growRows = props.growRows
      seen.growHold = props.growHold
      return h('div', { ref: box, class: 'table-wrapper' }, [h('table', [h('thead', [h('tr', [h('th', 'Name')])]), h('tbody')])])
    }
  }
})
const TablePageLayoutStub = defineComponent({
  props: ['pageScroll', 'tableLayout'],
  setup(props, { slots }) {
    return () => {
      seen.pageScroll = props.pageScroll
      return h('div', [slots.filters?.(), slots.table?.(), slots.pagination?.()])
    }
  }
})
const ToolbarStub = defineComponent({ props: ['sortHint', 'total'], setup: () => () => h('div') })

/** The page's ResizeObservers on DataTable's box and table (measureFit's), reported by hand. */
const observers: Array<{ cb: ResizeObserverCallback; targets: Element[] }> = []
const reportSizes = () => {
  for (const { cb, targets } of observers) if (targets.some((el) => el === boxEl || el === boxEl?.querySelector('table'))) cb([], {} as ResizeObserver)
}

function setTable(next: { box?: number; width?: number; windowed?: boolean }) {
  Object.assign(table, next)
  const el = boxEl!
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => table.box })
  const tableEl = el.querySelector('table')!
  tableEl.getBoundingClientRect = () => new DOMRect(0, 0, Math.max(table.box, table.width), 600)
  if (next.windowed !== undefined) {
    const body = tableEl.tBodies[0]
    // A record row (DataTable's data-row-id): a header with no record under it is a lasting overflow (triage).
    const row = document.createElement('tr')
    row.setAttribute('data-row-id', '1')
    // Round 21 (F4): its status shows a reason line in the flow (AccountStatusCell before its first report folds it), the
    // one thing that can make a drawn table wider for a moment: these overflows are within what it may fold back, so
    // they wait (an overflow beyond it is sure, the region at once: AccountsView.headerOverflow.r20.spec).
    row.innerHTML = '<td><div class="account-status"><span class="status-dot"></span><span class="account-status__label">error</span><span class="account-status__detail">a long reason</span></div></td>'
    const status = row.querySelector('.account-status') as HTMLElement
    status.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 40)
    body.replaceChildren(row)
    if (next.windowed) {
      const spacer = document.createElement('tr')
      spacer.setAttribute('aria-hidden', 'true')
      body.append(spacer)
    }
  }
}

function mountView() {
  return mount(AccountsView, {
    attachTo: document.body,
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: TablePageLayoutStub,
        DataTable: DataTableStub,
        AccountsToolbar: ToolbarStub,
        AccountsToolRow: ToolbarStub,
        AccountBulkActionsBar: true,
        Pagination: true,
        Icon: true
      }
    }
  })
}

/** matchMedia for a window `width` wide, with a mouse (`fine`) or a touch screen. */
function viewport(width: number, fine: boolean) {
  window.matchMedia = ((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query)
    const max = /max-width:\s*(\d+)px/.exec(query)
    const matches = query.includes('pointer: fine') ? fine : query.includes('pointer: coarse') ? !fine : min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : false
    return { matches, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() }
  }) as unknown as typeof window.matchMedia
}
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
/** The page mode acts on an overflow once the browser is idle (the test setup's idle callback: 1 ms), a frame later. */
const settle = async () => {
  await new Promise<void>((resolve) => setTimeout(resolve, 30))
  await frame()
  await flushPromises()
}

const matchMedia = window.matchMedia
beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  document.documentElement.dataset.motion = 'reduce'
  observers.length = 0
  rowsAllDrawn.value = true
  Object.assign(table, { box: 1200, width: 1290 })
  vi.stubGlobal('ResizeObserver', class {
    entry: (typeof observers)[number]
    constructor(cb: ResizeObserverCallback) {
      this.entry = { cb, targets: [] }
      observers.push(this.entry)
    }
    observe = (el: Element) => this.entry.targets.push(el)
    unobserve = vi.fn()
    disconnect = vi.fn()
  })
  listAccounts.mockReset().mockResolvedValue({ items: ROWS, total: 100, page: 1, page_size: 100, pages: 1 })
  backendSummary.mockReset().mockResolvedValue({ at: '', stale: false, global_enabled: true, accounts: [] })
  todayStats.mockReset().mockResolvedValue({ stats: {} })
})
afterEach(() => {
  vi.unstubAllGlobals()
})
afterAll(() => {
  window.matchMedia = matchMedia
  delete document.documentElement.dataset.motion
})

describe('AccountsView with Gd and the page/box rule (round 20 phase 2)', () => {
  it('grows the rows with a mouse only: the phone layout keeps its whole-page render', async () => {
    viewport(1440, true)
    const desk = mountView()
    await flushPromises()
    expect(seen.growRows).toBe(150)
    desk.unmount()
    viewport(390, false)
    const phone = mountView()
    await flushPromises()
    expect(seen.growRows).toBe(0)
    phone.unmount()
  })

  it("holds Gd's growth while a switch to the region is pending, and lets it go once the switch is made", async () => {
    viewport(1440, true)
    const wrapper = mountView()
    await flushPromises()
    boxEl = document.querySelector<HTMLElement>('.table-wrapper')
    // The page mode draws every row; its table overflows its 1200px box for real (its columns need 1290px). Round 21
    // (F4): the rows drawn first (measured as they are drawn), then the overflow.
    setTable({ box: 1200, width: 1200, windowed: false })
    await flushPromises()
    setTable({ width: 1290 })
    expect(seen.pageScroll).toBe(true)
    expect(seen.growHold).toBe(false)
    reportSizes()
    await frame()
    await flushPromises()
    // Seen, not yet acted on (the browser not yet idle): pending, growth held.
    expect(seen.pageScroll).toBe(true)
    expect(seen.growHold).toBe(true)
    await settle()
    expect(seen.pageScroll).toBe(false)
    expect(seen.growHold).toBe(false)
    wrapper.unmount()
  })

  it('drops the hold when the table turns out to fit after all (a moment-wide table)', async () => {
    viewport(1440, true)
    const wrapper = mountView()
    await flushPromises()
    boxEl = document.querySelector<HTMLElement>('.table-wrapper')
    setTable({ box: 1200, width: 1200, windowed: false })
    await flushPromises()
    setTable({ width: 1290 })
    reportSizes()
    await frame()
    await flushPromises()
    expect(seen.growHold).toBe(true)
    setTable({ width: 1200 })
    reportSizes()
    await frame()
    await flushPromises()
    expect(seen.growHold).toBe(false)
    await settle()
    expect(seen.pageScroll).toBe(true)
    wrapper.unmount()
  })

  it('goes back to the page mode once Gd has drawn every row of a new result and they fit, with no size changing', async () => {
    viewport(1440, true)
    const wrapper = mountView()
    await flushPromises()
    boxEl = document.querySelector<HTMLElement>('.table-wrapper')
    setTable({ box: 1200, width: 1290, windowed: false })
    reportSizes()
    await frame()
    await settle()
    expect(seen.pageScroll).toBe(false)

    // The region: its box 12px narrower (its own gutter). A new result (another page, a filter) whose widest row needs
    // only 1050px: its window first (DataTable windows it, a spacer row), its table stretched to the box. It fits, but
    // the region's first rows fitting is no proof: the region stays.
    rowsAllDrawn.value = false
    setTable({ box: 1188, width: 1050, windowed: true })
    reportSizes()
    await frame()
    await flushPromises()
    expect(seen.pageScroll).toBe(false)
    // Gd draws the rest: the spacer goes, and the table keeps its height and width to the pixel (rows of the estimated
    // height), so no ResizeObserver reports anything. Not told: the region stays.
    setTable({ windowed: false })
    await frame()
    await frame()
    await flushPromises()
    expect(seen.pageScroll).toBe(false)
    // The table says every row is drawn: the rule looks again, every row fits a box no wider than the page mode's, and
    // the page mode comes back.
    rowsAllDrawn.value = true
    await flushPromises()
    await frame()
    await flushPromises()
    expect(seen.pageScroll).toBe(true)
    // And it stays: the same table fits the page mode.
    setTable({ box: 1200 })
    reportSizes()
    await settle()
    expect(seen.pageScroll).toBe(true)
    wrapper.unmount()
  })

  // Review 4 (#5): a region that draws every row gets a new result whose columns fit the page mode. The table keeps its
  // height and its width (stretched to the box), its columns the same: no observer reports anything, and rowsAllDrawn
  // stays true. The page looks again after the new result's render.
  it('looks again after a result is replaced in a region that draws every row, and goes back once it fits', async () => {
    viewport(1440, true)
    const wrapper = mountView()
    await flushPromises()
    boxEl = document.querySelector<HTMLElement>('.table-wrapper')
    setTable({ box: 1200, width: 1290, windowed: false })
    reportSizes()
    await frame()
    await settle()
    expect(seen.pageScroll).toBe(false)
    // In the region, every row drawn; another result (a refresh) whose columns need 1050px: nothing is reported.
    setTable({ box: 1188, width: 1050, windowed: false })
    listAccounts.mockResolvedValue({ items: ROWS.map((row) => ({ ...row, id: row.id + 1000, name: `n-${row.id}` })), total: 100, page: 1, page_size: 100, pages: 1 })
    document.querySelector<HTMLElement>('[data-test="bar-refresh"]')!.click()
    await flushPromises()
    await frame()
    await flushPromises()
    expect(seen.pageScroll).toBe(true)
    wrapper.unmount()
  })

  it('stays in the region when every row of the new result is drawn but they do not fit', async () => {
    viewport(1440, true)
    const wrapper = mountView()
    await flushPromises()
    boxEl = document.querySelector<HTMLElement>('.table-wrapper')
    setTable({ box: 1200, width: 1290, windowed: false })
    reportSizes()
    await frame()
    await settle()
    expect(seen.pageScroll).toBe(false)
    rowsAllDrawn.value = false
    setTable({ box: 1188, width: 1188, windowed: true })
    reportSizes()
    await frame()
    await flushPromises()
    // Every row drawn: one of them makes the table 1260px, more than the region's box (and the page mode's).
    setTable({ width: 1260, windowed: false })
    rowsAllDrawn.value = true
    await flushPromises()
    await frame()
    await flushPromises()
    expect(seen.pageScroll).toBe(false)
    wrapper.unmount()
  })
})
