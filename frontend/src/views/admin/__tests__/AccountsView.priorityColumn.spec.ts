import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

const { listAccounts, setGroupPriority, showError } = vi.hoisted(() => ({
  listAccounts: vi.fn(),
  setGroupPriority: vi.fn(),
  showError: vi.fn()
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
      toggleSchedulable: vi.fn(),
      setGroupPriority
    },
    proxies: { getAll: vi.fn().mockResolvedValue([]) },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
  }
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError, showSuccess: vi.fn(), showInfo: vi.fn() })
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
  props: ['columns', 'data'],
  emits: ['sort'],
  template: `
    <div data-test="data-table">
      <span v-for="column in columns" :key="column.key" :data-column="column.key" :data-align="column.align">
        {{ column.sortable ? 'sortable' : 'fixed' }}
      </span>
      <button data-test="sort-priority" @click="$emit('sort', 'priority', 'desc')" />
      <button data-test="sort-group-priority" @click="$emit('sort', 'group_priority', 'asc')" />
      <div v-for="row in data ?? []" :key="row.id" :data-row="row.id">
        <slot name="cell-group_priority" :row="row" />
      </div>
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
        AccountsToolbar: true,
        AccountsToolRow: true,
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

describe('admin AccountsView priority column preferences', () => {
  beforeEach(() => {
    localStorage.clear()
    listAccounts.mockReset().mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 20,
      pages: 0
    })
  })

  it('hides priority by default: it is one of the optional columns (spec 4.1)', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('[data-column="priority"]').exists()).toBe(false)
  })

  it('sorts by priority on the server once the column is shown', async () => {
    localStorage.setItem('account-hidden-columns-v2', '[]')
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.get('[data-column="priority"]').text()).toBe('sortable')
    await wrapper.get('[data-test="sort-priority"]').trigger('click')
    await flushPromises()

    expect(listAccounts).toHaveBeenLastCalledWith(
      1,
      20,
      expect.objectContaining({ sort_by: 'priority', sort_order: 'desc' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  })
})

describe('admin AccountsView group priority column', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: 42,
    name: 'both groups',
    platform: 'anthropic',
    type: 'oauth',
    status: 'active',
    schedulable: true,
    concurrency: 1,
    priority: 3,
    group_ids: [7, 8],
    ...overrides
  })
  const page = (item: Record<string, unknown>) => ({ items: [item], total: 1, page: 1, page_size: 20, pages: 1 })
  const columnKeys = (wrapper: ReturnType<typeof mountView>) =>
    wrapper.findAll('[data-column]').map((column) => column.attributes('data-column'))
  const setGroup = async (wrapper: ReturnType<typeof mountView>, group: string) => {
    wrapper.findComponent({ name: 'AccountsToolRow' }).vm.$emit('change', { group })
    await flushPromises()
  }
  const cell = (wrapper: ReturnType<typeof mountView>) => wrapper.get('[data-row="42"] [data-testid="account-group-priority-cell"]')
  const shown = (wrapper: ReturnType<typeof mountView>) => cell(wrapper).get('[data-testid="account-priority-value"]').text()

  beforeEach(() => {
    localStorage.clear()
    showError.mockReset()
    setGroupPriority.mockReset()
    // 分组 7：继承默认值 3；分组 8：覆盖为 5
    listAccounts.mockReset().mockImplementation(async (_page: number, _size: number, filters: { group?: string }) =>
      page(
        filters.group === '7'
          ? row({ current_group_priority: 3 })
          : filters.group === '8'
            ? row({ current_group_priority: 5, current_group_priority_overridden: true })
            : row()
      )
    )
  })

  it('shows the column only with a concrete group filter, right after priority, right-aligned and sortable', async () => {
    localStorage.setItem('account-hidden-columns-v2', '[]')
    const wrapper = mountView()
    await flushPromises()
    expect(columnKeys(wrapper)).not.toContain('group_priority')

    await setGroup(wrapper, '7')
    const keys = columnKeys(wrapper)
    expect(keys[keys.indexOf('priority') + 1]).toBe('group_priority')
    const column = wrapper.get('[data-column="group_priority"]')
    expect(column.text()).toBe('sortable')
    expect(column.attributes('data-align')).toBe('right')
    expect(shown(wrapper)).toBe('3')

    await setGroup(wrapper, 'ungrouped')
    expect(columnKeys(wrapper)).not.toContain('group_priority')
    await setGroup(wrapper, '')
    expect(columnKeys(wrapper)).not.toContain('group_priority')
  })

  it('shows the column by default, while the default priority column stays hidden', async () => {
    const wrapper = mountView()
    await flushPromises()
    await setGroup(wrapper, '7')
    expect(columnKeys(wrapper)).toContain('group_priority')
    expect(columnKeys(wrapper)).not.toContain('priority')
  })

  it('writes the answer into the row while the list still shows that group', async () => {
    setGroupPriority.mockImplementation(async (id: number, groupId: number, body: { priority?: number; inherit?: boolean }) => ({
      account_id: id,
      group_id: groupId,
      priority_override: body.inherit ? null : body.priority,
      effective_priority: body.inherit ? 3 : body.priority
    }))
    const wrapper = mountView()
    await flushPromises()
    await setGroup(wrapper, '7')

    await cell(wrapper).get('[data-testid="account-priority-value"]').trigger('click')
    await cell(wrapper).get('[data-testid="account-priority-input"]').setValue('1')
    await cell(wrapper).get('[data-testid="account-priority-input"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(setGroupPriority).toHaveBeenCalledWith(42, 7, { priority: 1 })
    expect(shown(wrapper)).toBe('1')
    expect(cell(wrapper).find('[data-testid="account-group-priority-reset"]').exists()).toBe(true)

    await cell(wrapper).get('[data-testid="account-group-priority-reset"]').trigger('click')
    await flushPromises()
    expect(setGroupPriority).toHaveBeenLastCalledWith(42, 7, { inherit: true })
    expect(shown(wrapper)).toBe('3')
    expect(cell(wrapper).find('[data-testid="account-group-priority-inherited"]').exists()).toBe(true)
    expect(showError).not.toHaveBeenCalled()
  })

  it('sends a change pending when the group filter moves to its own group, not the new one', async () => {
    setGroupPriority.mockResolvedValue({ account_id: 42, group_id: 7, priority_override: 4, effective_priority: 4 })
    const wrapper = mountView()
    await flushPromises()
    await setGroup(wrapper, '7')
    await cell(wrapper).get('[data-testid="account-priority-increment"]').trigger('click')
    expect(setGroupPriority).not.toHaveBeenCalled()

    await setGroup(wrapper, '8')
    expect(setGroupPriority).toHaveBeenCalledTimes(1)
    expect(setGroupPriority).toHaveBeenCalledWith(42, 7, { priority: 4 })
    // 分组 8 的行不被分组 7 的应答改写
    expect(shown(wrapper)).toBe('5')
  })

  it('does not write a late answer into the row once the list shows another group', async () => {
    let answer!: (value: unknown) => void
    setGroupPriority.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const wrapper = mountView()
    await flushPromises()
    await setGroup(wrapper, '7')
    await cell(wrapper).get('[data-testid="account-priority-value"]').trigger('click')
    await cell(wrapper).get('[data-testid="account-priority-input"]').setValue('1')
    await cell(wrapper).get('[data-testid="account-priority-input"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(setGroupPriority).toHaveBeenCalledWith(42, 7, { priority: 1 })

    await setGroup(wrapper, '8')
    expect(shown(wrapper)).toBe('5')
    answer({ account_id: 42, group_id: 7, priority_override: 1, effective_priority: 1 })
    await flushPromises()
    expect(shown(wrapper)).toBe('5')
    expect(cell(wrapper).find('[data-testid="account-group-priority-reset"]').exists()).toBe(true)
  })

  it('shows no group priority cell until the rows of the new group land, nor after that load fails', async () => {
    const wrapper = mountView()
    await flushPromises()
    await setGroup(wrapper, '7')
    expect(shown(wrapper)).toBe('3')

    // 分组 8 的列表还在路上：行仍是分组 7 的值，新列不得用它们显示或编辑
    let land!: (value: unknown) => void
    listAccounts.mockImplementationOnce(() => new Promise((resolve) => { land = resolve }))
    await setGroup(wrapper, '8')
    expect(columnKeys(wrapper)).toContain('group_priority')
    expect(wrapper.find('[data-row="42"] [data-testid="account-group-priority-cell"]').exists()).toBe(false)
    land(page(row({ current_group_priority: 5, current_group_priority_overridden: true })))
    await flushPromises()
    expect(shown(wrapper)).toBe('5')

    // 分组 7 的列表加载失败：行仍是分组 8 的值，分组 7 的列保持空白
    listAccounts.mockImplementationOnce(async () => { throw new Error('boom') })
    await setGroup(wrapper, '7')
    expect(showError).toHaveBeenCalled()
    expect(wrapper.find('[data-row="42"] [data-testid="account-group-priority-cell"]').exists()).toBe(false)
    expect(setGroupPriority).not.toHaveBeenCalled()
  })

  it('does not restore a stored group priority sort on load', async () => {
    localStorage.setItem('account-table-sort-v2', JSON.stringify({ key: 'group_priority', order: 'asc' }))
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.get('[data-test="data-table"]').exists()).toBe(true)
    expect(listAccounts).toHaveBeenLastCalledWith(
      1,
      20,
      expect.objectContaining({ sort_by: 'last_used_at', sort_order: 'desc' }),
      expect.anything()
    )
  })

  it('goes back to the default sort when the group changes or the filter leaves the group', async () => {
    const wrapper = mountView()
    await flushPromises()
    await setGroup(wrapper, '7')
    await wrapper.get('[data-test="sort-group-priority"]').trigger('click')
    await flushPromises()
    expect(listAccounts).toHaveBeenLastCalledWith(1, 20, expect.objectContaining({ group: '7', sort_by: 'group_priority', sort_order: 'asc' }), expect.anything())

    await setGroup(wrapper, '8')
    expect(listAccounts).toHaveBeenLastCalledWith(1, 20, expect.objectContaining({ group: '8', sort_by: 'last_used_at', sort_order: 'desc' }), expect.anything())

    await wrapper.get('[data-test="sort-group-priority"]').trigger('click')
    await flushPromises()
    await setGroup(wrapper, '')
    expect(listAccounts).toHaveBeenLastCalledWith(1, 20, expect.objectContaining({ group: '', sort_by: 'last_used_at', sort_order: 'desc' }), expect.anything())
  })

  it('keeps another sort when the group changes', async () => {
    localStorage.setItem('account-hidden-columns-v2', '[]')
    const wrapper = mountView()
    await flushPromises()
    await setGroup(wrapper, '7')
    await wrapper.get('[data-test="sort-priority"]').trigger('click')
    await flushPromises()
    await setGroup(wrapper, '8')
    expect(listAccounts).toHaveBeenLastCalledWith(1, 20, expect.objectContaining({ group: '8', sort_by: 'priority', sort_order: 'desc' }), expect.anything())
  })
})
