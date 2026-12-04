import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

/**
 * Measured after T9 (the owner's columns, jsdom, Icon stubbed): 81–87 elements and 15–16 components a row (before: 3–4
 * StatusDot instances and an AccountStreamOnlyBadge more in every row). Kept with a little room, so a new wrapper shows up.
 */
// Round 18 (G2): 91 — every table row has the table's blank cell before its actions (one element). Round 18 (G1, owner
// decision 2): 102 (measured 97–100) — the platform and the type are cells of their own (a saved set from before shows
// them: 4 elements), the concurrency's capsule writes its digits and slashes apart, the name goes through BreakText.
const ELEMENT_BUDGET = 102
// Round 18: 17 — the name is written by BreakText (breaks only at its natural points, G4).
const COMPONENT_BUDGET = 17

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

// Round 10 (T9): what a row of the accounts table costs. The virtual scroll brings rows in a few at a time; each row's
// elements and component instances are what a batch costs (style, layout, paint and script), so they are held to what
// the row shows. Measured on the production build (980px touch, 4× CPU): see the T9 report.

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
  ...[1, 2].map((id) => ({ id, name: `acc-${id}`, platform: 'openai', type: 'oauth', status: 'active', schedulable: true, group_ids: [53], concurrency: 10, current_concurrency: 2, priority: 5 })),
  { id: 3, name: 'acc-3', platform: 'anthropic', type: 'apikey', status: 'error', error_message: 'Token expired', schedulable: true, group_ids: [], concurrency: 3 },
  { id: 4, name: 'acc-4', platform: 'openai', type: 'oauth', status: 'active', schedulable: true, group_ids: [53], capability_learned: [{ mode: 'stream_only', protocol: 'responses', expires_at: '2099-01-01T00:00:00Z' }] }
]
/** The owner's thirteen columns (the T2 brief). */
const OWNER_HIDDEN = ['id', 'platform_type', 'usage', 'proxy', 'rate_multiplier', 'created_at', 'expires_at', 'notes']
const OWNER_ORDER = ['capacity', 'status', 'upstream_balance', 'upstream_billing_rate', 'priority', 'today_stats', 'schedulable', 'groups', 'sq_recent', 'iq_check', 'last_used_at']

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

const matchMedia = window.matchMedia
beforeEach(() => {
  perms.manage = true
  localStorage.clear()
  document.body.innerHTML = ''
  document.documentElement.dataset.motion = 'reduce'
  listAccounts.mockReset().mockResolvedValue({ items: ROWS, total: ROWS.length, page: 1, page_size: 20, pages: 1 })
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


type Inst = { type: { name?: string; __name?: string }; subTree: VNodeLike }
type VNodeLike = { component?: Inst | null; children?: unknown; el?: Node | null } | null
/** The component instances under a row (its DataTableRow excluded), by name. */
function componentsOf(tr: Element): string[] {
  const names: string[] = []
  const visit = (vnode: VNodeLike, inRow: boolean) => {
    if (!vnode) return
    if (vnode.component) {
      const name = vnode.component.type.name || vnode.component.type.__name || '?'
      const el = vnode.component.subTree?.el ?? null
      const here = inRow || el === tr
      if (here && name !== 'DataTableRow') names.push(name)
      visit(vnode.component.subTree, here)
      return
    }
    if (Array.isArray(vnode.children)) for (const child of vnode.children) if (child && typeof child === 'object') visit(child as VNodeLike, inRow)
  }
  visit((document.querySelector('[data-v-app]') as unknown as { _vnode: VNodeLike } | null)?._vnode ?? (wrapperRoot as unknown as { _vnode: VNodeLike })._vnode, false)
  return names
}
let wrapperRoot: Element

describe('AccountsView · what a row costs (round 10, T9)', () => {
  it('keeps each row of the owner\'s thirteen columns to its elements and components', async () => {
    viewport(980, false)
    localStorage.setItem('account-hidden-columns-v2', JSON.stringify(OWNER_HIDDEN))
    localStorage.setItem('account-column-order-v2', JSON.stringify(OWNER_ORDER))
    const wrapper = mountView()
    wrapperRoot = wrapper.element.parentElement!
    await flushPromises()
    const rows = [...document.querySelectorAll('tbody tr[data-row-id]')]
    expect(rows).toHaveLength(ROWS.length)
    for (const tr of rows) {
      const elements = tr.querySelectorAll('*').length + 1
      expect(elements, `elements of row ${tr.getAttribute('data-row-id')}`).toBeLessThanOrEqual(ELEMENT_BUDGET)
      const names = componentsOf(tr)
      // A status dot is a span written in place, never a component of its own (3-4 per row before).
      expect(names).not.toContain('StatusDot')
      expect(names.length, `components of row ${tr.getAttribute('data-row-id')}: ${names.join(', ')}`).toBeLessThanOrEqual(COMPONENT_BUDGET)
    }
    // The stream-only badge: an instance only where something is learned, and only in its own optional column (round 18;
    // a set saved before keeps it hidden), so none of these rows has one (AccountsView.streamOnly.spec has the column).
    const badgeRows = rows.filter((tr) => componentsOf(tr).includes('AccountStreamOnlyBadge')).map((tr) => tr.getAttribute('data-row-id'))
    expect(badgeRows).toEqual([])
    wrapper.unmount()
  })

  it('watches the status cells with a detail line through one shared ResizeObserver', async () => {
    const observed = new Map<Element, object[]>()
    vi.stubGlobal('ResizeObserver', class {
      observe(el: Element) { observed.set(el, [...(observed.get(el) ?? []), this]) }
      unobserve() {}
      disconnect() {}
    })
    try {
      viewport(1440, true)
      listAccounts.mockResolvedValue({ items: [1, 2, 3, 4, 5].map((id) => ({ id, name: `err-${id}`, platform: 'openai', type: 'oauth', status: 'error', error_message: `Broken ${id}`, schedulable: true, group_ids: [] })), total: 5, page: 1, page_size: 20, pages: 1 })
      const wrapper = mountView()
      await flushPromises()
      const statusRoots = [...document.querySelectorAll('[data-test="account-status"]')]
      expect(statusRoots).toHaveLength(5)
      // every status cell is watched, all five by one and the same observer
      const by = new Set(statusRoots.flatMap((el) => observed.get(el) ?? []))
      expect(statusRoots.every((el) => observed.has(el))).toBe(true)
      expect(by.size).toBe(1)
      const { watchedCount } = await import('@/components/admin/account/table/sharedResize')
      expect(watchedCount()).toBe(5)
      wrapper.unmount()
      expect(watchedCount()).toBe(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
