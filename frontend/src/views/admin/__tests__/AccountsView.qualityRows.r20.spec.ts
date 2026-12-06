import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'
import type { BackendAccountSummary } from '@/api/admin/schedQualityTypes'

// Round 20: a new quality summary (every refresh, every 5 s beat) is the groups' dots and the recent readings. The table
// runs each cell slot in its row's render, so a slot that read the summary rendered every row again, all its cells
// with it: with a phone drawing the whole page (up to 150 rows) that was most of a refresh's script. The two cells now
// take a getter and read the summary in their own render: only they render again, the rows do not.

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

const ROWS = [
  ...[1, 2, 3].map((id) => ({ id, name: `acc-${id}`, platform: 'openai', type: 'oauth', status: 'active', schedulable: true, group_ids: [53], concurrency: 10, current_concurrency: 2 })),
  { id: 4, name: 'acc-4', platform: 'anthropic', type: 'apikey', status: 'active', schedulable: true, group_ids: [53], concurrency: 3 }
]
const summaryOf = (id: number, state: string, p50: number): BackendAccountSummary => ({
  account_id: id,
  group_status: { 53: state },
  reset_at: null,
  stop: null,
  first_output: { n: 30, timeouts: 0, p50_ms: p50 },
  slow_10s: { n: 30, slow: 0, timeouts: 0 },
  error: { n: 100, short: false, red: false, rate: 0, failed: 0 },
  cache: { ratio: 0.9, turns: 40 },
  recent_since: null,
  rear: [],
  trial: [],
  exemptions: []
}) as unknown as BackendAccountSummary
const answer = (state: string, p50: number) => ({ at: '', stale: false, global_enabled: true, accounts: [1, 2, 3].map((id) => summaryOf(id, state, p50)) })

const ToolbarStub = defineComponent({ props: ['sortHint', 'total'], emits: ['columns'], setup: () => () => h('div') })
const mountView = () =>
  mount(AccountsView, {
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
        Icon: true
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

type Inst = { type: { name?: string; __name?: string }; subTree: Node2; render: (...args: unknown[]) => unknown }
type Node2 = { component?: Inst | null; children?: unknown } | null
/** Every component instance of the page whose name is one of `names`. */
function instances(root: Element, names: string[]): Inst[] {
  const found: Inst[] = []
  const visit = (vnode: Node2) => {
    if (!vnode) return
    if (vnode.component) {
      const name = vnode.component.type.name || vnode.component.type.__name || ''
      if (names.includes(name)) found.push(vnode.component)
      visit(vnode.component.subTree)
      return
    }
    if (Array.isArray(vnode.children)) for (const child of vnode.children) if (child && typeof child === 'object') visit(child as Node2)
  }
  visit((root as unknown as { _vnode: Node2 })._vnode)
  return found
}
/** Counts each instance's renders from now on, by component name. */
function countRenders(list: Inst[]) {
  const counts: Record<string, number> = {}
  for (const inst of list) {
    const name = inst.type.name || inst.type.__name || ''
    counts[name] ??= 0
    const render = inst.render
    inst.render = function (this: unknown, ...args: unknown[]) {
      counts[name]++
      return render.apply(this, args)
    }
  }
  return counts
}

const matchMedia = window.matchMedia
beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  document.documentElement.dataset.motion = 'reduce'
  listAccounts.mockReset().mockResolvedValue({ items: ROWS, total: ROWS.length, page: 1, page_size: 20, pages: 1 })
  backendSummary.mockReset().mockResolvedValue(answer('pass', 2800))
  todayStats.mockReset().mockResolvedValue({ stats: {} })
})
afterAll(() => {
  window.matchMedia = matchMedia
  delete document.documentElement.dataset.motion
})

describe('AccountsView · a new quality summary renders its two cells, not the rows (round 20)', () => {
  for (const [label, width, fine] of [['a phone (touch)', 412, false], ['a desktop (mouse)', 1440, true]] as const) {
    it(`on ${label}`, async () => {
      viewport(width, fine)
      const wrapper = mountView()
      await flushPromises()
      const root = wrapper.element.parentElement!
      expect(document.querySelectorAll('tbody tr[data-row-id]')).toHaveLength(ROWS.length)
      expect(document.querySelectorAll('[data-test="account-recent"]')).toHaveLength(3)
      const dots = () => [...document.querySelectorAll('[data-groups-cell] .status-dot')].map((dot) => dot.className)
      expect(dots().every((name) => name.includes('status-dot--ok'))).toBe(true)

      const counts = countRenders(instances(root, ['DataTableRow', 'AccountGroupPills', 'AccountRecentCell']))
      expect(Object.keys(counts).sort()).toEqual(['AccountGroupPills', 'AccountRecentCell', 'DataTableRow'])
      backendSummary.mockResolvedValue(answer('rear', 9100))
      await wrapper.get('[data-test="bar-refresh"]').trigger('click')
      await flushPromises()

      // The new summary is shown: the dots are at the back, the first token reads the new figure
      expect(dots()).toHaveLength(3)
      expect(dots().every((name) => name.includes('status-dot--back'))).toBe(true)
      expect(document.querySelector('[data-test="account-recent"] [data-dim="ttfo"]')!.textContent).toContain('9.1')
      // …by the cells of the three OpenAI rows alone: no row ran its cell slots again
      expect(counts.DataTableRow).toBe(0)
      expect(counts.AccountGroupPills).toBe(3)
      expect(counts.AccountRecentCell).toBe(3)
      wrapper.unmount()
    })
  }
})
