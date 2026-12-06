import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import AccountsView from '../AccountsView.vue'
import AccountSwitch from '@/components/admin/account/table/AccountSwitch.vue'
import { TABLE_REGION_KEY } from '@/components/layout/tableRegion'
import { PageBarStub } from './accountsViewStubs'

// Round 20, the reviews of the phone accounts page (review 3) and of the desktop growth (review 4), on the page itself
// with its real table:
// - review 3 #4: crossing the breakpoint (150 rows drawn whole below 768px, windowed from 50 above) with the table
//   scrolled keeps the record being read and a focused control, 150 rows and 151;
// - review 3 #11: the phone layout's status cap is fixed, also on a touch tablet from 768px;
// - review 4 #1: the scheduling switch and the check boxes' Shift range act on the record and the selection as they
//   are, not as a paused row last showed them.

const { listAccounts, backendSummary, todayStats, setSchedulable } = vi.hoisted(() => ({
  listAccounts: vi.fn(),
  backendSummary: vi.fn(),
  todayStats: vi.fn(),
  setSchedulable: vi.fn(async (id: number, schedulable: boolean) => ({ id, schedulable }))
}))

vi.mock('@/api/admin/schedQuality', () => ({ default: { accountDetail: vi.fn(() => new Promise(() => {})), groupBoard: vi.fn(), getGroupPolicy: vi.fn() }, backendSummary }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      list: listAccounts,
      getById: vi.fn(),
      setSchedulable,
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

const accounts = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `acc-${i + 1}`, platform: 'openai', type: 'oauth', status: 'active', schedulable: true, group_ids: [53] }))

/** matchMedia for a window `width` wide with a mouse (`fine`) or touch; resize() tells every query's listeners. */
let vw = 740
let fine = true
const queries: Array<{ media: string; listeners: Set<(event: { matches: boolean; media: string }) => void> }> = []
const evaluate = (query: string) => {
  const min = /min-width:\s*(\d+)px/.exec(query)
  const max = /max-width:\s*(\d+)px/.exec(query)
  return query.includes('pointer: fine') ? fine : query.includes('pointer: coarse') ? !fine : min ? vw >= Number(min[1]) : max ? vw <= Number(max[1]) : false
}
const matchMedia = window.matchMedia
function viewport(width: number, mouse: boolean) {
  vw = width
  fine = mouse
  window.matchMedia = ((query: string) => {
    const entry = { media: query, listeners: new Set<(event: { matches: boolean; media: string }) => void>() }
    queries.push(entry)
    return {
      media: query,
      get matches() {
        return evaluate(query)
      },
      onchange: null,
      addListener: (fn: never) => entry.listeners.add(fn),
      removeListener: (fn: never) => entry.listeners.delete(fn),
      addEventListener: (_: string, fn: never) => entry.listeners.add(fn),
      removeEventListener: (_: string, fn: never) => entry.listeners.delete(fn),
      dispatchEvent: () => true
    }
  }) as unknown as typeof window.matchMedia
}
function resize(width: number, mouse: boolean) {
  vw = width
  fine = mouse
  for (const entry of queries) for (const fn of [...entry.listeners]) fn({ matches: evaluate(entry.media), media: entry.media })
}

const ToolbarStub = defineComponent({ props: ['sortHint', 'total'], setup: () => () => h('div') })
/** Every page a test mounts: one a failed test left mounted is unmounted after it, so it holds no shared state. */
const mounted: Array<{ unmount(): void }> = []
function mountView() {
  return track(mount(AccountsView, {
    attachTo: document.body,
    global: {
      provide: { [TABLE_REGION_KEY as symbol]: ref(true) },
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: { template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>' },
        AccountsToolbar: ToolbarStub,
        AccountsToolRow: ToolbarStub,
        AccountBulkActionsBar: true,
        Pagination: true,
        Icon: true
      }
    }
  }))
}
function track<T extends { unmount(): void }>(wrapper: T): T {
  let done = false
  const unmount = wrapper.unmount.bind(wrapper)
  wrapper.unmount = () => {
    if (done) return
    done = true
    unmount()
  }
  mounted.push(wrapper)
  return wrapper
}
const row = (id: number) => document.querySelector<HTMLElement>(`tbody tr[data-row-id="${id}"]`)
const table = (wrapper: ReturnType<typeof mountView>) => wrapper.findComponent({ name: 'DataTable' })

/*
 * The table's box laid out by hand: the box 600px tall from the top of the page, a 40px header, rows ROW_H tall, a
 * spacer as tall as its style says. Its scroll is a value the virtualizer writes with scrollTo and reads on scroll.
 */
let ROW_H = 60
function layOut(box: HTMLElement) {
  let top = 0
  Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => (top = Math.max(0, value)) })
  Object.defineProperty(box, 'clientHeight', { configurable: true, get: () => 600 })
  box.scrollTo = ((options: ScrollToOptions) => {
    if (typeof options.top === 'number') top = Math.max(0, options.top)
  }) as typeof box.scrollTo
  const heightOf = (el: Element) => (el.classList.contains('dt-spacer') ? parseFloat((el as HTMLElement).style.height) || 0 : ROW_H)
  const real = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === box) return new DOMRect(0, 0, 800, 600)
    const body = box.querySelector(':scope > table > tbody')
    if (this.tagName === 'THEAD' && this.parentElement?.parentElement === box) return new DOMRect(0, 0, 800, 40)
    if (this === body) return new DOMRect(0, 40 - top, 800, 0)
    if (this.tagName === 'TR' && this.parentElement === body) {
      let y = 40 - top
      for (let el = body!.firstElementChild; el && el !== this; el = el.nextElementSibling) y += heightOf(el)
      return new DOMRect(0, y, 800, heightOf(this))
    }
    return real.call(this)
  })
  return {
    scrollTo(y: number) {
      top = y
      box.dispatchEvent(new Event('scroll'))
    },
    top: () => top
  }
}
/** The first row whose top is at or below the header: the one being read. */
const firstRead = () => [...document.querySelectorAll<HTMLElement>('tbody tr[data-row-id]')].find((tr) => tr.getBoundingClientRect().top >= 40)!

beforeEach(() => {
  ROW_H = 60
  localStorage.clear()
  document.body.innerHTML = ''
  document.documentElement.dataset.motion = 'reduce'
  queries.length = 0
  // No idle time: Gd's growth stays at the window (its rows are not what these tests read).
  vi.stubGlobal('requestIdleCallback', vi.fn(() => 1))
  vi.stubGlobal('cancelIdleCallback', vi.fn())
  backendSummary.mockReset().mockResolvedValue({ at: '', stale: false, global_enabled: true, accounts: [] })
  todayStats.mockReset().mockResolvedValue({ stats: {} })
  setSchedulable.mockClear()
})
afterEach(() => {
  // A page a failed test left mounted would keep the shared pointer query and the scroll tracker of its time.
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
afterAll(() => {
  window.matchMedia = matchMedia
  delete document.documentElement.dataset.motion
})

describe('AccountsView across its breakpoint with the table scrolled (review 3, #4)', () => {
  const load = (n: number) => listAccounts.mockReset().mockResolvedValue({ items: accounts(n), total: n, page: 1, page_size: n, pages: 1 })

  it('150 rows, 740 → 800 with a mouse: the window comes on where the box is, the focused control stays', async () => {
    load(150)
    viewport(740, true)
    const wrapper = mountView()
    await flushPromises()
    expect(table(wrapper).props('virtualizeThreshold')).toBe(150)
    expect(document.querySelectorAll('tbody tr[data-row-id]')).toHaveLength(150)
    const box = document.querySelector<HTMLElement>('.table-wrapper')!
    const lay = layOut(box)
    lay.scrollTo(70 * ROW_H)
    expect(firstRead().dataset.rowId).toBe('71')
    const check = row(71)!.querySelector<HTMLInputElement>('input.acc-check')!
    check.focus()
    resize(800, true)
    await flushPromises()
    expect(table(wrapper).props('virtualizeThreshold')).toBe(50)
    expect((table(wrapper).vm as unknown as { shouldVirtualize: boolean }).shouldVirtualize).toBe(true)
    // Not back at row one: the box starts at the record being read, which stays mounted with its focus.
    expect(lay.top()).toBeGreaterThan(60 * ROW_H)
    expect(row(71)).not.toBeNull()
    expect(document.activeElement).toBe(check)
    wrapper.unmount()
  })

  it('keeps the record the reader left in view, though the new width has laid the rows out anew before the switch', async () => {
    load(150)
    viewport(740, true)
    const wrapper = mountView()
    await flushPromises()
    const box = document.querySelector<HTMLElement>('.table-wrapper')!
    const lay = layOut(box)
    lay.scrollTo(70 * ROW_H)
    // The box's scroll ends (its own scrollend: the tracker ends each scrolling element on its own): row 71 is the one
    // being read, at the header's bottom.
    box.dispatchEvent(new Event('scrollend'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(firstRead().dataset.rowId).toBe('71')
    // The resize: the browser lays the rows out at the new width (the rules from 768px: shorter rows) before any script
    // runs; at the same scroll, row 85 is now in view. The window starts at row 71 all the same (its estimated start).
    ROW_H = 50
    expect(firstRead().dataset.rowId).toBe('85')
    resize(800, true)
    await flushPromises()
    expect(lay.top()).toBe(70 * 68)
    wrapper.unmount()
  })

  it('151 rows (windowed on both sides): the place and the focus stay', async () => {
    load(151)
    viewport(740, true)
    const wrapper = mountView()
    await flushPromises()
    const box = document.querySelector<HTMLElement>('.table-wrapper')!
    const lay = layOut(box)
    expect(document.querySelector('tbody tr.dt-spacer')).not.toBeNull()
    lay.scrollTo(4200)
    await flushPromises()
    const read = firstRead()
    const check = read.querySelector<HTMLInputElement>('input.acc-check')!
    check.focus()
    resize(800, true)
    await flushPromises()
    expect(lay.top()).toBe(4200)
    expect(row(Number(read.dataset.rowId))).toBe(read)
    expect(document.activeElement).toBe(check)
    wrapper.unmount()
  })

  it('150 rows, 800 → 740: the window goes off and the record being read stays where it was', async () => {
    load(150)
    viewport(800, true)
    const wrapper = mountView()
    await flushPromises()
    const box = document.querySelector<HTMLElement>('.table-wrapper')!
    const lay = layOut(box)
    lay.scrollTo(4200)
    await flushPromises()
    const read = firstRead()
    const id = read.dataset.rowId!
    const at = read.getBoundingClientRect().top
    resize(740, true)
    await flushPromises()
    expect(table(wrapper).props('virtualizeThreshold')).toBe(150)
    expect(document.querySelectorAll('tbody tr[data-row-id]')).toHaveLength(150)
    expect(row(Number(id))!.getBoundingClientRect().top).toBeCloseTo(at, 0)
    wrapper.unmount()
  })
})

describe('AccountsView: the status cap in the phone layout is fixed (review 3, #11)', () => {
  it('on a touch tablet at 900px as on a phone; not with a mouse', async () => {
    listAccounts.mockReset().mockResolvedValue({ items: accounts(3), total: 3, page: 1, page_size: 20, pages: 1 })
    const statusOf = (wrapper: ReturnType<typeof mountView>) => (table(wrapper).props('columns') as Array<{ key: string; wrap?: number; wrapFixed?: boolean }>).find((column) => column.key === 'status')!
    viewport(900, false)
    const tablet = mountView()
    await flushPromises()
    expect(statusOf(tablet)).toMatchObject({ wrap: 150, wrapFixed: true })
    tablet.unmount()
    viewport(900, true)
    const mouse = mountView()
    await flushPromises()
    expect(statusOf(mouse).wrap).toBe(150)
    expect(statusOf(mouse).wrapFixed).toBeUndefined()
    mouse.unmount()
  })
})

describe('AccountsView: row controls act on the record and the selection as they are (review 4, #1)', () => {
  beforeEach(() => {
    listAccounts.mockReset().mockResolvedValue({ items: accounts(6), total: 6, page: 1, page_size: 20, pages: 1 })
    viewport(1440, true)
  })

  it('the scheduling switch turns scheduling to the opposite of the record, whatever the switch last showed', async () => {
    const wrapper = mountView()
    await flushPromises()
    // Account 2 is schedulable; its switch, as a row paused during a scroll would, still asks to turn it on.
    const switches = wrapper.findAllComponents(AccountSwitch).filter((sw) => sw.props('tone') === 'sched')
    switches[1].vm.$emit('toggle', true)
    await flushPromises()
    expect(setSchedulable).toHaveBeenCalledWith(2, false)
    wrapper.unmount()
  })

  it('a Shift range takes the clicked row\'s new state from the selection, not from a box showing an old one', async () => {
    const wrapper = mountView()
    await flushPromises()
    const box = (id: number) => row(id)!.querySelector<HTMLInputElement>('input.acc-check')!
    box(1).click()
    await flushPromises()
    // The page selected (the header's box) while row 4 was paused: its box still shows it unselected.
    document.querySelector<HTMLInputElement>('thead input[type="checkbox"]')!.click()
    await flushPromises()
    expect(box(5).checked).toBe(true)
    box(4).checked = false
    // Shift+click on row 4: the browser ticks its box; the selection says row 4 goes, and rows 1–4 with it.
    box(4).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    await flushPromises()
    expect([1, 2, 3, 4, 5, 6].map((id) => box(id).checked)).toEqual([false, false, false, false, true, true])
    wrapper.unmount()
  })
})
