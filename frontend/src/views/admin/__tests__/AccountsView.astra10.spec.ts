import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

// Astra round-10 review #2: in the real table, a click on the upstream balance or today's stats (a mouse at 1920, a
// tap at 980) opened the account drawer over the tip card it had just shown. A value with details shows its card
// (mouse, touch or keyboard) and the drawer stays shut; a cell's blank part, or a value with nothing more to tell,
// still opens the drawer.

const { listAccounts, todayStats, getUpstreamBalances } = vi.hoisted(() => ({
  listAccounts: vi.fn(),
  todayStats: vi.fn(),
  getUpstreamBalances: vi.fn()
}))

vi.mock('@/api/admin/schedQuality', () => ({
  default: { accountDetail: vi.fn(() => new Promise(() => {})), groupBoard: vi.fn(), getGroupPolicy: vi.fn() },
  backendSummary: vi.fn().mockResolvedValue({ at: '', stale: false, global_enabled: true, accounts: [] })
}))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      list: listAccounts,
      getById: vi.fn(async (id: number) => ({ id, name: `acc-${id}`, platform: 'openai', type: 'oauth', group_ids: [] })),
      getBatchTodayStats: todayStats,
      getUpstreamBillingProbeSettings: vi.fn().mockResolvedValue({ enabled: true, interval_minutes: 30 }),
      getUpstreamBalances,
      getBatchUsage: vi.fn().mockResolvedValue({ usage: {}, errors: {} })
    },
    proxies: { getAll: vi.fn().mockResolvedValue([]) },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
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
  { id: 1, name: 'acc-1', platform: 'openai', type: 'oauth', status: 'active', schedulable: true, group_ids: [], last_used_at: null },
  { id: 2, name: 'acc-2', platform: 'anthropic', type: 'apikey', status: 'active', schedulable: true, group_ids: [], last_used_at: null }
]
/** The owner's columns (round 10 brief): the balance, the upstream rate, today's stats and the recent status shown. */
const OWNER_HIDDEN = ['id', 'platform_type', 'usage', 'proxy', 'rate_multiplier', 'created_at', 'expires_at', 'notes']

/** The drawer's stand-in: whether the page has it open. */
const DrawerStub = defineComponent({
  name: 'AccountDrawer',
  props: ['open', 'account', 'tab'],
  setup(props) {
    return () => h('div', { 'data-test': 'drawer', 'data-open': String(!!props.open) })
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
        AccountsToolbar: true,
        AccountsToolRow: true,
        AccountBulkActionsBar: true,
        AccountDrawer: DrawerStub,
        Pagination: true,
        Icon: true
      }
    }
  })
}

function viewport(width: number, fine: boolean) {
  window.matchMedia = ((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query)
    const max = /max-width:\s*(\d+)px/.exec(query)
    const matches = query.includes('pointer: fine') ? fine : query.includes('pointer: coarse') ? !fine : min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : false
    return { matches, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() }
  }) as unknown as typeof window.matchMedia
}

const drawerOpen = () => document.querySelector('[data-test="drawer"]')?.getAttribute('data-open') === 'true'
const tipShown = () => {
  const tip = document.getElementById('sq-tip')
  return !!tip && !tip.hidden && (tip.textContent ?? '').trim() !== ''
}
const cell = (row: number, column: string) => document.querySelectorAll('tbody tr')[row]?.querySelector<HTMLElement>(`td.acol-${column}`) ?? null
/** A press: the pointer kind first (the tip reads it on the window), then the click it ends in. */
function press(el: Element, pointerType: 'mouse' | 'touch') {
  const down = new Event('pointerdown', { bubbles: true, cancelable: true })
  Object.defineProperty(down, 'pointerType', { value: pointerType })
  el.dispatchEvent(down)
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}
const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))))
/** Shuts the tip and the drawer between cases: Escape for the tip, the page's own close for the drawer. */
async function reset(wrapper: ReturnType<typeof mountView>) {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  wrapper.findComponent({ name: 'AccountDrawer' }).vm.$emit('update:open', false)
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  await flushPromises()
}

const matchMedia = window.matchMedia
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('account-hidden-columns-v2', JSON.stringify(OWNER_HIDDEN))
  document.body.innerHTML = ''
  document.documentElement.dataset.motion = 'reduce'
  listAccounts.mockReset().mockResolvedValue({ items: ROWS, total: 2, page: 1, page_size: 20, pages: 1 })
  todayStats.mockReset().mockResolvedValue({ stats: { 1: { requests: 120, tokens: 456789, cost: 12.34, standard_cost: 12.34, user_cost: 13.57 }, 2: { requests: 3, tokens: 900, cost: 0.5, standard_cost: 0.5, user_cost: 0.55 } } })
  const now = new Date().toISOString()
  getUpstreamBalances.mockReset().mockImplementation(async (ids: number[]) => ({
    server_time: now,
    items: ids.map((id) => ({ account_id: id, state: 'ok', amount_usd: 100, unlimited: false, basis: 'wallet', upstream_kind: null, reason: null, observed_at: now, last_attempt_at: now }))
  }))
})
afterEach(() => {
  vi.useRealTimers()
})
afterAll(() => {
  window.matchMedia = matchMedia
  delete document.documentElement.dataset.motion
})

describe('AccountsView: a value with details is not a row click (Astra round-10 #2)', () => {
  for (const [label, width, fine, pointer] of [['a mouse at 1920', 1920, true, 'mouse'], ['a tap at 980', 980, false, 'touch']] as const) {
    it(`shows the balance's and today's cards on ${label} and keeps the drawer shut`, async () => {
      viewport(width, fine)
      const wrapper = mountView()
      await flushPromises()
      await flushPromises()
      const balance = cell(0, 'upstream_balance')?.querySelector('[data-testid="upstream-balance-value"]')
      const today = cell(0, 'today_stats')?.querySelector('[data-test="account-today"]')
      const rate = cell(1, 'upstream_billing_rate')?.querySelector('[data-testid="upstream-billing-rate"]')
      const reason = cell(1, 'sq_recent')?.querySelector('.cell-empty--why')
      expect(balance?.textContent).toBe('$100.00')
      expect(today?.getAttribute('tabindex')).toBe('0')
      expect(rate).toBeTruthy()
      expect(reason).toBeTruthy()
      for (const trigger of [balance!, today!, rate!, reason!]) {
        press(trigger, pointer)
        await flushPromises()
        expect({ trigger: trigger.className, tip: tipShown(), drawer: drawerOpen() }).toEqual({ trigger: trigger.className, tip: true, drawer: false })
        await reset(wrapper)
      }
      // A cell's blank part is still the row's: the last-used cell ("—", nothing more to tell) opens the drawer.
      press(cell(0, 'last_used_at')!, pointer)
      await flushPromises()
      expect(drawerOpen()).toBe(true)
      wrapper.unmount()
    })
  }

  // The name is the row's own: a tap on it opens the drawer, and the name's tip the tap brought up goes with it rather
  // than staying on top of the drawer (found by the same scan at 980t).
  it('opens the drawer from a tap on the name without leaving its tip over the drawer', async () => {
    viewport(980, false)
    const wrapper = mountView()
    await flushPromises()
    await flushPromises()
    press(cell(0, 'name')!.querySelector('.account-name')!, 'touch')
    await flushPromises()
    expect({ tip: tipShown(), drawer: drawerOpen() }).toEqual({ tip: false, drawer: true })
    wrapper.unmount()
  })

  it('shows them on keyboard focus too, Enter and Space included, with the drawer shut', async () => {
    viewport(1440, true)
    const wrapper = mountView()
    await flushPromises()
    await flushPromises()
    for (const trigger of [cell(0, 'upstream_balance')!.querySelector<HTMLElement>('[tabindex="0"]')!, cell(0, 'today_stats')!.querySelector<HTMLElement>('[tabindex="0"]')!]) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
      trigger.focus()
      await frames()
      for (const key of ['Enter', ' ']) trigger.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await flushPromises()
      expect({ tip: tipShown(), drawer: drawerOpen() }).toEqual({ tip: true, drawer: false })
      trigger.blur()
      await reset(wrapper)
    }
    wrapper.unmount()
  })

  it('opens the drawer from a value with nothing more to tell: today before the stats are in, the recent status without data', async () => {
    viewport(1920, true)
    todayStats.mockReset().mockImplementation(() => new Promise(() => {}))
    const wrapper = mountView()
    await flushPromises()
    await flushPromises()
    const today = cell(0, 'today_stats')!.querySelector('[data-test="account-today"]')!
    expect(today.getAttribute('tabindex')).toBeNull()
    press(today, 'mouse')
    await flushPromises()
    expect(drawerOpen()).toBe(true)
    await reset(wrapper)
    expect(drawerOpen()).toBe(false)
    // Round 12: an OpenAI account without recent data shows the empty cell's one "—"; a press on it opens the drawer.
    press(cell(0, 'sq_recent')!.querySelector('[data-test="cell-empty"]')!, 'mouse')
    await flushPromises()
    expect(drawerOpen()).toBe(true)
    wrapper.unmount()
  })
})

// Astra round-10 review #6: "Upstream Balance" (107px in English) ran 13px past its 84px column at 1920, 1440 and 980t:
// the shared header keeps a label on one line. The balance's header uses the rate column's two-line label.
describe('AccountsView: the upstream balance header (Astra round-10 #6)', () => {
  it('writes its name in the two-line header label, as the upstream rate does', async () => {
    viewport(1440, true)
    const wrapper = mountView()
    await flushPromises()
    const head = document.querySelector('thead th.acol-upstream_balance [data-test="upstream-balance-head"]')
    expect(head?.classList.contains('acol-head')).toBe(true)
    expect(head?.textContent).toBe('admin.accounts.columns.upstreamBalance')
    expect(document.querySelector('thead th.acol-upstream_billing_rate .acol-head')).toBeTruthy()
    wrapper.unmount()
  })

  // The same check over every column (all shown) found "Account ID" 1.7px past the 72px id column with its sort arrow.
  // Round 18 (G2): the column is as wide as its header, so the label stays on one line (no two-line label).
  it('writes the id column\'s name on one line: its column is as wide as it', async () => {
    viewport(1440, true)
    localStorage.setItem('account-hidden-columns-v2', JSON.stringify([]))
    const wrapper = mountView()
    await flushPromises()
    const head = document.querySelector('thead th.acol-id [data-test="id-head"]')
    expect(head?.classList.contains('acol-head')).toBe(false)
    expect(head?.textContent).toBe('admin.accounts.columns.id')
    wrapper.unmount()
  })
})
