import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

// Round 10 (T2): the accounts table's rows. A value shows in one place per row (the priority under the switch only
// while the priority column is hidden); the rows read a minute clock, not the page's one-second clock; a touch screen
// below 1024px (a phone showing the desktop site at 980px) has only "⋯" in the row, as a phone.

const { listAccounts, backendSummary, todayStats, getById } = vi.hoisted(() => ({
  getById: vi.fn(async (id: number) => ({ id, name: `acc-${id}`, platform: 'openai', type: 'oauth', group_ids: [53] })),
  listAccounts: vi.fn(),
  backendSummary: vi.fn(),
  todayStats: vi.fn()
}))
const perms = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return reactive({ manage: true })
})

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
  return { useAdminPermission: () => ({ canView: computed(() => true), canManage: computed(() => perms.manage), has: () => true, isSuperAdmin: computed(() => true) }) }
})
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key), te: () => true }) }
})

const ROWS = [
  ...[1, 2].map((id) => ({ id, name: `acc-${id}`, platform: 'openai', type: 'oauth', status: 'active', schedulable: true, group_ids: [53] })),
  { id: 3, name: 'acc-3', platform: 'anthropic', type: 'apikey', status: 'active', schedulable: true, group_ids: [] }
]

/** The toolbar's stand-in: its props, and the phone's "Columns" button. */
const toolbarProps: Record<string, unknown> = {}
const ToolbarStub = defineComponent({
  props: ['sortHint', 'total'],
  emits: ['columns'],
  setup(props, { emit }) {
    return () => {
      Object.assign(toolbarProps, { sortHint: props.sortHint, total: props.total })
      return h('button', { 'data-test': 'columns-button', onClick: () => emit('columns') })
    }
  }
})

function mountView() {
  return mount(AccountsView, {
    attachTo: document.body,
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: { template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>' },
        AccountsToolbar: ToolbarStub,
        AccountsToolRow: ToolbarStub,
        AccountBulkActionsBar: true,
        Pagination: true,
        Icon: true,
        UpstreamBillingRateCell: RateCellStub
      }
    }
  })
}

/** The rate cell's stand-in: the clock it is given and how many times it rendered. */
const rateRenders: number[] = []
const RateCellStub = defineComponent({
  props: ['now', 'account'],
  setup(props) {
    return () => {
      rateRenders.push(props.now)
      return h('span', { 'data-test': 'rate-cell' })
    }
  }
})

/** matchMedia for a window `width` wide, with a mouse (`fine`) or a touch screen. */
function viewport(width: number, fine: boolean) {
  window.matchMedia = ((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query)
    const max = /max-width:\s*(\d+)px/.exec(query)
    const matches = query.includes('pointer: fine') ? fine : query.includes('pointer: coarse') ? !fine : min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : false
    return { matches, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() }
  }) as unknown as typeof window.matchMedia
}

const matchMedia = window.matchMedia
beforeEach(() => {
  perms.manage = true
  localStorage.clear()
  document.body.innerHTML = ''
  document.documentElement.dataset.motion = 'reduce'
  rateRenders.length = 0
  listAccounts.mockReset().mockResolvedValue({ items: ROWS, total: 3, page: 1, page_size: 20, pages: 1 })
  backendSummary.mockReset().mockResolvedValue({ at: '', stale: false, global_enabled: true, accounts: [] })
  todayStats.mockReset().mockResolvedValue({ stats: {} })
})
afterEach(() => {
  vi.useRealTimers()
})
afterAll(() => {
  window.matchMedia = matchMedia
  delete document.documentElement.dataset.motion
})

describe('AccountsView rows (round 10)', () => {
  // Round 18 (G1): the priority never moves into the scheduling cell; it is its own optional column (until round 18 it
  // sat under the switch while that column was hidden).
  it('never writes the priority under the switch; the priority column shows it when chosen', async () => {
    viewport(1440, true)
    const wrapper = mountView()
    await flushPromises()
    expect(document.querySelectorAll('[data-test="sched-priority"]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-testid="account-priority-cell"]')).toHaveLength(0)
    wrapper.unmount()

    localStorage.setItem('account-hidden-columns-v2', JSON.stringify(['today_stats', 'id', 'usage', 'proxy', 'rate_multiplier', 'upstream_balance', 'last_used_at', 'created_at', 'expires_at', 'notes']))
    const shown = mountView()
    await flushPromises()
    expect(document.querySelectorAll('[data-testid="account-priority-cell"]')).toHaveLength(3)
    expect(document.querySelectorAll('[data-test="sched-priority"]')).toHaveLength(0)
    shown.unmount()
  })

  it('gives the rows a clock in whole minutes: a second passing renders no row again', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-11-29T12:00:20Z'), toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] })
    viewport(1440, true)
    const wrapper = mountView()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(50)
    expect(rateRenders.length).toBeGreaterThan(0)
    expect(rateRenders.every((now) => now % 60_000 === 0)).toBe(true)
    const before = rateRenders.length
    await vi.advanceTimersByTimeAsync(3_000)
    expect(rateRenders.length).toBe(before)
    // The next minute renders them with it.
    await vi.advanceTimersByTimeAsync(40_000)
    expect(rateRenders.length).toBeGreaterThan(before)
    expect(rateRenders.at(-1)).toBe(Date.parse('2026-11-29T12:01:00Z'))
    wrapper.unmount()
  })

  it('on a touch screen below 1024px has only "⋯" in the row, editing first in its menu, as a phone', async () => {
    viewport(980, false)
    const wrapper = mountView()
    await flushPromises()
    expect(document.querySelectorAll('[data-test="row-more"]')).toHaveLength(3)
    expect(document.querySelectorAll('[data-test="row-edit"]')).toHaveLength(0)
    expect(document.querySelector('.account-table')!.classList.contains('is-menu-only')).toBe(true)
    wrapper.unmount()

    // A mouse at the same width keeps the pencil beside it.
    viewport(980, true)
    const mouse = mountView()
    await flushPromises()
    expect(document.querySelectorAll('[data-test="row-edit"]')).toHaveLength(3)
    expect(document.querySelector('.account-table')!.classList.contains('is-menu-only')).toBe(false)
    mouse.unmount()
  })

  // The header sticks under the bar while the page scrolls: an IntersectionObserver on a 1px sentinel at the table's
  // top tells when it is stuck, instead of a scroll listener reading the table's box on every scroll event.
  it('tells the stuck header from an IntersectionObserver, without a scroll listener', async () => {
    const observers: { callback: IntersectionObserverCallback; options?: IntersectionObserverInit; targets: Element[] }[] = []
    vi.stubGlobal('IntersectionObserver', class {
      targets: Element[] = []
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) { observers.push({ callback, options, targets: this.targets }) }
      observe(el: Element) { this.targets.push(el) }
      disconnect() {}
      unobserve() {}
      takeRecords() { return [] }
    })
    const scrollListeners = vi.spyOn(window, 'addEventListener')
    try {
      viewport(1440, true)
      const wrapper = mountView()
      await flushPromises()
      const stuck = observers.find((o) => o.targets.some((el) => el.classList.contains('acc-stuck-sentinel')))!
      expect(stuck).toBeDefined()
      expect(stuck.options?.rootMargin).toMatch(/^-\d+px 0px 0px 0px$/)
      // The state is the header's own class (T9): the layout's class list never changes with it.
      const layout = () => document.querySelector('.accounts-layout thead')!
      const layoutClass = document.querySelector('.accounts-layout')!.className
      expect(layout().classList.contains('is-head-stuck')).toBe(false)
      const entry = (isIntersecting: boolean, top: number) => ({ isIntersecting, boundingClientRect: { top }, rootBounds: { top: 68 } }) as unknown as IntersectionObserverEntry
      stuck.callback([entry(false, -40)], {} as IntersectionObserver)
      await flushPromises()
      expect(layout().classList.contains('is-head-stuck')).toBe(true)
      expect(document.querySelector('.accounts-layout')!.className).toBe(layoutClass)
      stuck.callback([entry(true, 120)], {} as IntersectionObserver)
      await flushPromises()
      expect(layout().classList.contains('is-head-stuck')).toBe(false)
      // Below the screen is not stuck either.
      stuck.callback([entry(false, 2000)], {} as IntersectionObserver)
      await flushPromises()
      expect(layout().classList.contains('is-head-stuck')).toBe(false)
      // The page adds no passive scroll listener on the window for it (the row menu's capture listener is another).
      expect(scrollListeners.mock.calls.filter(([name, , options]) => name === 'scroll' && typeof options === 'object' && options && 'passive' in options && !('capture' in options))).toHaveLength(0)
      wrapper.unmount()
    } finally {
      scrollListeners.mockRestore()
      vi.unstubAllGlobals()
    }
  })
})
