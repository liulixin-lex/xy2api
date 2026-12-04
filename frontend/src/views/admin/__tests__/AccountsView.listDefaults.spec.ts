import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

const { listAccounts } = vi.hoisted(() => ({
  listAccounts: vi.fn()
}))

// AccountsView loads the quality summary on mount; a real request would fail after the test file finishes.
vi.mock('@/api/admin/schedQuality', () => ({ backendSummary: vi.fn().mockResolvedValue({ at: '', stale: false, global_enabled: true, accounts: [] }), default: {} }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      list: listAccounts,
      getBatchTodayStats: vi.fn().mockResolvedValue({ stats: {} }),
      getBatchUsage: vi.fn().mockResolvedValue({ usage: {}, errors: {} }),
      getUpstreamBillingProbeSettings: vi.fn().mockResolvedValue({ enabled: true, interval_minutes: 30 }),
      getUpstreamBalances: vi.fn().mockResolvedValue({ items: [] }),
      delete: vi.fn(),
      batchClearError: vi.fn(),
      batchRefresh: vi.fn(),
      toggleSchedulable: vi.fn()
    },
    proxies: { getAll: vi.fn().mockResolvedValue([]) },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
  }
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn() })
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ token: 'test-token', isSimpleMode: false })
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key })
  }
})

const DataTableStub = {
  props: ['columns'],
  template: '<div data-test="columns">{{ columns.map(column => column.key).join(",") }}</div>'
}

// Stands in for VueDraggable: lets a test drop the first column after the second one,
// emitting a reordered copy of the list like the real component does.
const VueDraggableStub = {
  props: ['modelValue'],
  emits: ['update:modelValue'],
  template: `
    <div>
      <slot />
      <button data-test="swap-first-two" @click="$emit('update:modelValue', [modelValue[1], modelValue[0], ...modelValue.slice(2)])">swap</button>
    </div>
  `
}

function mountView() {
  return mount(AccountsView, {
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: {
          template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>'
        },
        DataTable: DataTableStub,
        VueDraggable: VueDraggableStub,
        AccountsToolbar: { template: '<div><slot name="more-actions" /><slot name="tools" /></div>' },
        AccountsToolRow: { template: '<div><slot name="tools" /></div>' },
        AccountBulkActionsBar: true,
        Pagination: true,
        ConfirmDialog: true,
        AccountActionMenu: true,
        ImportDataModal: true,
        ReAuthAccountModal: true,
        AccountTestModal: true,
        AccountStatsModal: true,
        ScheduledTestsPanel: true,
        SyncFromCrsModal: true,
        TempUnschedStatusModal: true,
        ErrorPassthroughRulesModal: true,
        TLSFingerprintProfilesModal: true,
        CreateAccountModal: true,
        EditAccountModal: true,
        BulkEditAccountModal: true,
        PlatformTypeBadge: true,
        AccountCapacityCell: true,
        AccountStatusIndicator: true,
        AccountTodayStatsCell: true,
        AccountGroupsCell: true,
        AccountUsageCell: true,
        HelpTooltip: true,
        Icon: true,
        Teleport: true
      }
    }
  })
}

const tableColumns = (wrapper: ReturnType<typeof mountView>) =>
  wrapper.get('[data-test="columns"]').text().split(',')

describe('admin AccountsView list defaults and column order', () => {
  beforeEach(() => {
    localStorage.clear()
    listAccounts.mockReset().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 0 })
  })

  it('lists accounts by last use, newest first, unless a sort was chosen after the change', async () => {
    // A sort saved under the old key predates the new default and no longer applies.
    localStorage.setItem('account-table-sort', JSON.stringify({ key: 'name', order: 'asc' }))
    mountView()
    await flushPromises()
    expect(listAccounts.mock.calls[0][2]).toEqual(expect.objectContaining({ sort_by: 'last_used_at', sort_order: 'desc' }))

    listAccounts.mockClear()
    localStorage.setItem('account-table-sort-v2', JSON.stringify({ key: 'priority', order: 'asc' }))
    mountView()
    await flushPromises()
    expect(listAccounts.mock.calls[0][2]).toEqual(expect.objectContaining({ sort_by: 'priority', sort_order: 'asc' }))
  })

  // Today's figures moved to the account drawer's overview; the column stays in the column settings (2C). Round 18 (G1):
  // the platform and the type are default columns (until round 18 the name's second line).
  it('shows the prototype\'s columns by default with the platform and the type, today\'s stats in the column settings (2C)', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(tableColumns(wrapper)).toEqual([
      'select', 'name', 'platform', 'type', 'status', 'schedulable', 'groups', 'sq_recent', 'iq_check', 'capacity', 'upstream_billing_rate', 'actions'
    ])
    expect(localStorage.getItem('account-hidden-columns-v2')).toBeNull()
  })

  // Round 18 (G2): no preset widths and no fixed layout — every column is as wide as its content (DataTable); the
  // measured table at 1536 has no sideways scroll with the default columns (harness tableaudit).
  it('sets no preset column widths and no fixed table layout', async () => {
    const wrapper = mountView()
    await flushPromises()
    const style = wrapper.get<HTMLElement>('.account-table').element.style
    expect(style.getPropertyValue('--acc-min')).toBe('')
    expect(style.getPropertyValue('--acc-w-actions')).toBe('')
    const source = readFileSync(resolve(__dirname, '../AccountsView.vue'), 'utf8')
    expect(source).not.toMatch(/table-layout: fixed/)
    expect(source).not.toMatch(/accountColumnLayout/)
  })

  // Round 18: a set saved before the split keeps the user's choices; the platform and the type show (they were always on
  // screen), the new optional columns stay hidden, and the order puts the two where "platform / type" stood.
  it('migrates columns saved before round 18 without resetting them', async () => {
    // A shown "platform / type" column (not in the hidden set), placed after the status.
    localStorage.setItem('account-hidden-columns-v2', JSON.stringify(['today_stats', 'iq_check', 'usage', 'proxy', 'notes']))
    localStorage.setItem('account-column-order-v2', JSON.stringify(['status', 'platform_type', 'schedulable']))
    const wrapper = mountView()
    await flushPromises()
    const columns = tableColumns(wrapper)
    expect(columns).toEqual(expect.arrayContaining(['platform', 'type', 'capacity', 'groups']))
    expect(columns).not.toContain('iq_check')
    expect(columns).not.toContain('today_stats')
    for (const key of ['plan', 'privacy', 'plan_expires', 'compact', 'capability', 'proxy_expires', 'auto_pause_on_expired']) expect(columns).not.toContain(key)
    expect(columns.indexOf('platform')).toBe(columns.indexOf('status') + 1)
    expect(localStorage.getItem('account-column-settings-version')).toBe('19')
  })

  it('starts over from the defaults when only the old column settings are saved', async () => {
    localStorage.setItem('account-hidden-columns', JSON.stringify(['today_stats', 'status']))
    localStorage.setItem('account-column-order', JSON.stringify(['notes', 'status']))
    const wrapper = mountView()
    await flushPromises()
    expect(tableColumns(wrapper).slice(0, 4)).toEqual(['select', 'name', 'platform', 'type'])
    expect(tableColumns(wrapper)).not.toContain('today_stats')
  })

  it('applies the saved column settings between the pinned columns', async () => {
    localStorage.setItem('account-hidden-columns-v2', JSON.stringify(['notes', 'proxy']))
    localStorage.setItem('account-column-order-v2', JSON.stringify([
      'last_used_at', 'status', 'schedulable', 'groups', 'sq_recent', 'iq_check', 'capacity', 'upstream_billing_rate', 'today_stats',
      'id', 'platform_type', 'priority', 'usage', 'proxy', 'rate_multiplier', 'upstream_balance', 'created_at', 'expires_at', 'notes'
    ]))
    const wrapper = mountView()
    await flushPromises()
    const columns = tableColumns(wrapper)
    expect(columns.slice(0, 4)).toEqual(['select', 'name', 'last_used_at', 'status'])
    expect(columns).toEqual(expect.arrayContaining(['id', 'created_at', 'expires_at', 'today_stats', 'rate_multiplier']))
    expect(columns).not.toContain('notes')
    expect(columns.at(-1)).toBe('actions')
  })

  it('reorders the table and saves the order when a column is dragged in the column settings', async () => {
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-test="account-tools"]').trigger('click')
    await wrapper.get('[data-test="swap-first-two"]').trigger('click')

    expect(tableColumns(wrapper).slice(0, 4)).toEqual(['select', 'name', 'type', 'platform'])
    expect(JSON.parse(localStorage.getItem('account-column-order-v2') || '[]').slice(0, 2)).toEqual(['type', 'platform'])
  })

  // Mobile list plan: "restore default columns" restores this width's shown columns only; the order, shared by both
  // widths, has its own "restore default order".
  it('restores the shown columns and the order apart, each offered only when it differs', async () => {
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-test="account-tools"]').trigger('click')
    expect(wrapper.find('[data-test="reset-columns"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="reset-column-order"]').exists()).toBe(false)

    await wrapper.get('[data-test="swap-first-two"]').trigger('click')
    expect(wrapper.find('[data-test="reset-columns"]').exists()).toBe(false)
    await wrapper.findAll('[data-test="column-setting"] button')[0].trigger('click')
    expect(localStorage.getItem('account-hidden-columns-v2')).not.toBeNull()

    await wrapper.get('[data-test="reset-columns"]').trigger('click')
    expect(localStorage.getItem('account-hidden-columns-v2')).toBeNull()
    expect(tableColumns(wrapper).slice(0, 4)).toEqual(['select', 'name', 'type', 'platform'])
    expect(wrapper.find('[data-test="reset-columns"]').exists()).toBe(false)

    await wrapper.get('[data-test="reset-column-order"]').trigger('click')
    expect(tableColumns(wrapper).slice(0, 4)).toEqual(['select', 'name', 'platform', 'type'])
    expect(localStorage.getItem('account-column-order-v2')).toBeNull()
    expect(wrapper.find('[data-test="reset-column-order"]').exists()).toBe(false)
  })
})
