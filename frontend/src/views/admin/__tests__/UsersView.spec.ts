import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import type { AdminUser } from '@/types'
import UsersView from '../UsersView.vue'
import { PageBarStub } from './accountsViewStubs'

/**
 * A bulk action: from 768px in the floating bar's bulk bar, shown while rows are ticked (batch 3); on a phone in the
 * toolbar's "⋯" menu, opened first when it is closed.
 */
const bulkItem = async (wrapper: ReturnType<typeof mount>, test: string) => {
  if (!wrapper.find(`[data-test="${test}"]`).exists() && wrapper.find('[data-test="users-tools"]').exists()) await wrapper.get('[data-test="users-tools"]').trigger('click')
  return wrapper.get(`[data-test="${test}"]`)
}

const {
  listUsers,
  toggleStatus,
  deleteUser,
  batchUpdateStatus,
  showError,
  showSuccess,
  showInfo,
  getAllGroups,
  getBatchUsersUsage,
  listEnabledDefinitions,
  getBatchUserAttributes
} = vi.hoisted(() => ({
  listUsers: vi.fn(),
  toggleStatus: vi.fn(),
  deleteUser: vi.fn(),
  batchUpdateStatus: vi.fn(),
  showError: vi.fn(),
  showSuccess: vi.fn(),
  showInfo: vi.fn(),
  getAllGroups: vi.fn(),
  getBatchUsersUsage: vi.fn(),
  listEnabledDefinitions: vi.fn(),
  getBatchUserAttributes: vi.fn()
}))

vi.mock('@/api/admin', () => ({
  adminAPI: {
    users: {
      list: listUsers,
      toggleStatus,
      delete: deleteUser,
      batchUpdateStatus
    },
    groups: {
      getAll: getAllGroups,
      getAllIncludingInactive: getAllGroups
    },
    dashboard: {
      getBatchUsersUsage
    },
    userAttributes: {
      listEnabledDefinitions,
      getBatchUserAttributes
    }
  }
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({
    showError,
    showSuccess,
    showInfo
  })
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: { count?: number }) =>
        params?.count === undefined ? key : `${key}:${params.count}`
    })
  }
})

const createAdminUser = (overrides: Partial<AdminUser> = {}): AdminUser => ({
  id: 42,
  username: 'scoped-user',
  email: 'scoped@example.com',
  role: 'user',
  balance: 0,
  concurrency: 1,
  status: 'active',
  allowed_groups: [],
  balance_notify_enabled: false,
  balance_notify_threshold: null,
  balance_notify_extra_emails: [],
  created_at: '2026-04-17T00:00:00Z',
  updated_at: '2026-04-17T00:00:00Z',
  notes: '',
  last_active_at: '2026-04-16T02:00:00Z',
  last_used_at: '2026-04-17T02:00:00Z',
  current_concurrency: 0,
  ...overrides
})

const tableScrollToTop = vi.fn()
const DataTableStub = {
  props: ['columns', 'data', 'selectedKeys'],
  emits: ['sort', 'update:selectedKeys'],
  methods: { scrollToTop: tableScrollToTop },
  template: `
    <div>
      <div data-test="columns">{{ columns.map(col => col.key).join(',') }}</div>
      <div data-test="row-order">{{ data.map(row => row.email).join(',') }}</div>
      <div data-test="row-state">{{ data.map(row => [row.id, row.status, row.current_concurrency].join(':')).join(',') }}</div>
      <div data-test="selected-keys">{{ (selectedKeys || []).join(',') }}</div>
      <button data-test="sort-last-used" @click="$emit('sort', 'last_used_at', 'desc')">sort</button>
      <button
        v-for="row in data"
        :key="'select-' + row.id"
        :data-test="'select-' + row.id"
        @click="$emit('update:selectedKeys', Array.from(new Set([...(selectedKeys || []), row.id])))"
      >
        select
      </button>
      <template v-for="col in columns" :key="col.key">
        <slot :name="'header-' + col.key" :column="col" />
      </template>
      <div v-for="row in data" :key="row.id">
        <slot name="cell-email" :value="row.email" :row="row" />
        <slot name="cell-last_used_at" :value="row.last_used_at" :row="row" />
        <div :data-test="'actions-' + row.id"><slot name="cell-actions" :row="row" /></div>
      </div>
    </div>
  `
}

const PaginationStub = {
  emits: ['update:page'],
  template: '<button data-test="next-page" @click="$emit(\'update:page\', 2)">next</button>'
}

const BulkEditUserModalStub = {
  props: ['show', 'selectedIds'],
  emits: ['close', 'success'],
  template: `
    <div v-if="show" data-test="bulk-modal">
      <span data-test="bulk-modal-ids">{{ selectedIds.join(',') }}</span>
      <button data-test="bulk-success" @click="$emit('success', selectedIds.length)">success</button>
    </div>
  `
}

const mountBulkDeleteView = () => mount(UsersView, {
  global: {
    stubs: {
      PageBar: PageBarStub,
      AppLayout: { template: '<div><slot /></div>' },
      TablePageLayout: {
        template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>'
      },
      DataTable: DataTableStub,
      Pagination: PaginationStub,
      ConfirmDialog: {
        props: ['show', 'message'],
        emits: ['confirm', 'cancel'],
        template: `<div v-if="show" data-test="delete-dialog">
          <span>{{ message }}</span>
          <button data-test="confirm-delete" @click="$emit('confirm')">confirm</button>
          <button data-test="cancel-delete" @click="$emit('cancel')">cancel</button>
        </div>`
      },
      EmptyState: true,
      GroupBadge: true,
      Select: true,
      UserAttributesConfigModal: true,
      UserConcurrencyCell: true,
      UserCreateModal: true,
      UserEditModal: true,
      BulkEditUserModal: true,
      UserPlatformQuotaModal: true,
      UserApiKeysModal: true,
      UserAllowedGroupsModal: true,
      UserBalanceModal: true,
      UserBalanceHistoryModal: true,
      GroupReplaceModal: true,
      Icon: true,
      Teleport: true
    }
  }
})

/** The row's enable / disable: the first item of its "⋯" menu (batch 3), opened first when it is closed. */
const getToggleStatusButton = async (wrapper: ReturnType<typeof mountBulkDeleteView>, id: number) => {
  if (!wrapper.find('[data-test="menu-toggle-status"]').exists()) await wrapper.get(`[data-test="actions-${id}"] [data-test="row-more"]`).trigger('click')
  return wrapper.get('[data-test="menu-toggle-status"]')
}

describe('admin UsersView', () => {
  beforeEach(() => {
    vi.useRealTimers()
    localStorage.clear()

    listUsers.mockReset()
    toggleStatus.mockReset()
    deleteUser.mockReset()
    batchUpdateStatus.mockReset()
    showError.mockReset()
    showSuccess.mockReset()
    showInfo.mockReset()
    getAllGroups.mockReset()
    getBatchUsersUsage.mockReset()
    listEnabledDefinitions.mockReset()
    getBatchUserAttributes.mockReset()

    listUsers.mockResolvedValue({
      items: [createAdminUser()],
      total: 1,
      page: 1,
      page_size: 20,
      pages: 1
    })
    getAllGroups.mockResolvedValue([])
    getBatchUsersUsage.mockResolvedValue({ stats: {} })
    listEnabledDefinitions.mockResolvedValue([])
    getBatchUserAttributes.mockResolvedValue({ values: {} })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('cancels bulk deletion without deleting or clearing selected users', async () => {
    const wrapper = mountBulkDeleteView()
    await flushPromises()

    // The bulk menu's button is disabled until a row is ticked (12.9-5).
    expect(wrapper.find('[data-test="bulk-bar"]').exists()).toBe(false)
    await wrapper.get('[data-test="select-42"]').trigger('click')
    expect((await bulkItem(wrapper, 'bulk-delete-users')).attributes('disabled')).toBeUndefined()
    await (await bulkItem(wrapper, 'bulk-delete-users')).trigger('click')
    expect(wrapper.get('[data-test="delete-dialog"]').text()).toContain('admin.users.bulkDelete.confirm:1')
    expect(deleteUser).not.toHaveBeenCalled()

    await wrapper.get('[data-test="cancel-delete"]').trigger('click')
    expect(wrapper.find('[data-test="delete-dialog"]').exists()).toBe(false)
    expect(deleteUser).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe('42')
    wrapper.unmount()
  })

  it.each([
    { failedIds: [], remaining: '', deleted: 2 },
    { failedIds: [43], remaining: '43', deleted: 1 },
    { failedIds: [42, 43], remaining: '42,43', deleted: 0 }
  ])('deletes across pages and retains failures: $remaining', async ({ failedIds, remaining, deleted }) => {
    listUsers.mockImplementation(async (page: number) => ({
      items: [createAdminUser({ id: page === 2 ? 43 : 42 })],
      total: 2, page, page_size: 20, pages: 2
    }))
    deleteUser.mockImplementation(async (id: number) => {
      if (failedIds.includes(id)) throw new Error('Cannot delete user')
    })
    const wrapper = mountBulkDeleteView()
    await flushPromises()
    await wrapper.get('[data-test="select-42"]').trigger('click')
    await wrapper.get('[data-test="next-page"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="select-43"]').trigger('click')
    await (await bulkItem(wrapper, 'bulk-delete-users')).trigger('click')
    expect(deleteUser).not.toHaveBeenCalled()

    await wrapper.get('[data-test="confirm-delete"]').trigger('click')
    await flushPromises()

    expect(deleteUser.mock.calls).toEqual([[42], [43]])
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe(remaining)
    expect(wrapper.find('[data-test="delete-dialog"]').exists()).toBe(false)
    if (deleted) {
      expect(showSuccess).toHaveBeenCalledWith(`admin.users.bulkDelete.success:${deleted}`)
      expect(listUsers.mock.lastCall?.[0]).toBe(1)
    } else {
      expect(showSuccess).not.toHaveBeenCalled()
    }
    if (failedIds.length) expect(showError).toHaveBeenCalledWith(`admin.users.bulkDelete.failed:${failedIds.length}`)
    else expect(showError).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('takes deleted users off the page at once, before the reload answers (8.5a)', async () => {
    listUsers.mockResolvedValue({
      items: [createAdminUser({ id: 42, email: 'a@example.com' }), createAdminUser({ id: 43, email: 'b@example.com' })],
      total: 2, page: 1, page_size: 20, pages: 1
    })
    deleteUser.mockResolvedValue(undefined)
    const wrapper = mountBulkDeleteView()
    await flushPromises()
    await wrapper.get('[data-test="select-42"]').trigger('click')
    await (await bulkItem(wrapper, 'bulk-delete-users')).trigger('click')
    listUsers.mockReturnValue(new Promise(() => {})) // the reload after the delete never answers here
    await wrapper.get('[data-test="confirm-delete"]').trigger('click')
    await flushPromises()

    expect(deleteUser.mock.calls).toEqual([[42]])
    expect(wrapper.get('[data-test="row-order"]').text()).toBe('b@example.com')
    wrapper.unmount()
  })

  it('deletes the confirmed selection while preserving users selected during deletion', async () => {
    listUsers.mockResolvedValue({
      items: [createAdminUser({ id: 42 }), createAdminUser({ id: 43 })],
      total: 2, page: 1, page_size: 20, pages: 1
    })
    let finishDelete!: () => void
    deleteUser.mockImplementation(() => new Promise<void>(resolve => { finishDelete = resolve }))
    const wrapper = mountBulkDeleteView()
    await flushPromises()
    await wrapper.get('[data-test="select-42"]').trigger('click')
    await (await bulkItem(wrapper, 'bulk-delete-users')).trigger('click')
    await wrapper.get('[data-test="confirm-delete"]').trigger('click')
    expect((await bulkItem(wrapper, 'bulk-delete-users')).attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="select-43"]').trigger('click')
    finishDelete()
    await flushPromises()

    expect(deleteUser.mock.calls).toEqual([[42]])
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe('43')
    wrapper.unmount()
  })

  it('shows the live indicator and, after the 10 s check finds a new user, the changes notice that takes it in', async () => {
    vi.useFakeTimers()
    const wrapper = mountBulkDeleteView()
    await flushPromises()
    expect(wrapper.getComponent({ name: 'PageBar' }).props('autoRefresh')).toBe(true)
    expect(wrapper.find('[data-test="pending-changes"]').exists()).toBe(false)

    listUsers.mockResolvedValue({
      items: [createAdminUser({ id: 43, email: 'new@example.com' }), createAdminUser()],
      total: 2, page: 1, page_size: 20, pages: 1
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(wrapper.get('[data-test="row-order"]').text()).toBe('scoped@example.com') // counted, not shown yet
    const notice = wrapper.get('[data-test="pending-changes"]')
    expect(notice.text()).toContain('common.pendingChanges.changes')

    await notice.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="row-order"]').text()).toBe('new@example.com,scoped@example.com')
    wrapper.unmount()
  })

  it('disables users selected across pages in one request, then clears the selection and reloads', async () => {
    listUsers.mockImplementation(async (page: number) => ({
      items: [createAdminUser({ id: page === 2 ? 43 : 42 })],
      total: 2, page, page_size: 20, pages: 2
    }))
    batchUpdateStatus.mockResolvedValue({ affected: 1, skipped: 1 })
    const wrapper = mountBulkDeleteView()
    await flushPromises()

    expect(wrapper.find('[data-test="bulk-bar"]').exists()).toBe(false)
    await wrapper.get('[data-test="select-42"]').trigger('click')
    await wrapper.get('[data-test="next-page"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="select-43"]').trigger('click')
    await (await bulkItem(wrapper, 'bulk-disable-users')).trigger('click')
    expect(wrapper.get('[data-test="delete-dialog"]').text()).toContain('admin.users.bulkStatus.disableConfirm:2')
    expect(batchUpdateStatus).not.toHaveBeenCalled()

    const listCallsBeforeConfirm = listUsers.mock.calls.length
    await wrapper.get('[data-test="confirm-delete"]').trigger('click')
    await flushPromises()

    expect(batchUpdateStatus.mock.calls).toEqual([[{ user_ids: [42, 43], status: 'disabled' }]])
    expect(showSuccess).toHaveBeenCalledWith('admin.users.bulkStatus.disableSuccess:1')
    expect(showInfo).toHaveBeenCalledWith('admin.users.bulkStatus.skipped:1')
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe('')
    expect(listUsers.mock.calls.length).toBe(listCallsBeforeConfirm + 1)
    expect(deleteUser).not.toHaveBeenCalled()
    expect(toggleStatus).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('puts create in the floating bar, and the bulk actions in its bulk bar while rows are ticked (batch 3)', async () => {
    listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42 })], total: 1, page: 1, page_size: 20, pages: 1 })
    const wrapper = mountBulkDeleteView()
    await flushPromises()
    const bar = wrapper.getComponent({ name: 'PageBar' })
    expect(wrapper.get('[data-test="users-create"]').text()).toBe('admin.users.createUser')
    expect(bar.props('bulk')).toBe(false)
    expect(wrapper.find('[data-test="bulk-bar"]').exists()).toBe(false)

    await wrapper.get('[data-test="select-42"]').trigger('click')
    expect(bar.props('bulk')).toBe(true)
    expect(wrapper.findAll('[data-test="bulk-actions"] button').map((item) => item.attributes('data-test')))
      .toEqual(['bulk-enable-users', 'bulk-disable-users', 'bulk-edit-limits', 'bulk-delete-users'])

    // The bar's Esc or the bulk bar's ✕: the selection goes, and the bar's own content comes back.
    bar.vm.$emit('clear-bulk')
    await flushPromises()
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe('')
    expect(wrapper.find('[data-test="bulk-bar"]').exists()).toBe(false)
    wrapper.unmount()
  })

  // Batch 3, two-line cells: from 768px the address, then the user name and the id, no avatar; their own columns start
  // hidden. On a phone the frozen identity is the address with the user name under it; a cut line shows whole in the
  // tip a tap opens (7o-5).
  it('shows the address, then the user name and the id from 768px; their own columns start hidden', async () => {
    listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42, email: 'acceptance@example.test', username: 'acceptance' })], total: 1, page: 1, page_size: 20, pages: 1 })
    const wrapper = mountBulkDeleteView()
    await flushPromises()
    const cell = wrapper.get('[data-test="user-email"]')
    expect(cell.get('.ld-c__p').text()).toBe('acceptance@example.test')
    expect(cell.get('.ld-c__s').text().replace(/\s+/g, '')).toBe('acceptance·#42')
    expect(wrapper.find('.table-identity').exists()).toBe(false)
    const columns = wrapper.get('[data-test="columns"]').text().split(',')
    expect(columns).not.toContain('username')
    expect(columns).not.toContain('id')
    wrapper.unmount()
  })

  it('shows the address and the user name in the identity on a phone; a user name that does not fit folds into the tip a tap shows (7o-5, T1)', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: !query.includes('min-width'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {}
    })) as unknown as typeof window.matchMedia
    try {
      const email = 'a-very-long-address-for-acceptance@example.test'
      listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42, email, username: 'acceptance' })], total: 1, page: 1, page_size: 20, pages: 1 })
      const wrapper = mountBulkDeleteView()
      await flushPromises()
      document.body.appendChild(wrapper.element)
      const cell = wrapper.get('[data-test="user-email"]')
      const primary = cell.get('.table-identity__primary')
      expect(primary.text()).toBe(email)
      expect(cell.get('.table-identity__secondary').text()).toBe('acceptance')
      expect(wrapper.get('[data-test="columns"]').text().split(',')).not.toContain('username')
      const secondary = cell.get('.table-identity__secondary')
      Object.defineProperty(secondary.element, 'scrollWidth', { configurable: true, value: 400 })
      Object.defineProperty(secondary.element, 'clientWidth', { configurable: true, value: 160 })
      await cell.trigger('click')
      expect(document.getElementById('sq-tip')!.textContent).toBe(`${email}\nacceptance`)
      wrapper.unmount()
    } finally {
      window.matchMedia = matchMedia
    }
  })

  it('keeps the selection when bulk enabling is cancelled or fails', async () => {
    batchUpdateStatus.mockRejectedValue({ status: 500, message: 'database unavailable' })
    const wrapper = mountBulkDeleteView()
    await flushPromises()
    await wrapper.get('[data-test="select-42"]').trigger('click')

    await (await bulkItem(wrapper, 'bulk-enable-users')).trigger('click')
    expect(wrapper.get('[data-test="delete-dialog"]').text()).toContain('admin.users.bulkStatus.enableConfirm:1')
    await wrapper.get('[data-test="cancel-delete"]').trigger('click')
    expect(wrapper.find('[data-test="delete-dialog"]').exists()).toBe(false)
    expect(batchUpdateStatus).not.toHaveBeenCalled()

    await (await bulkItem(wrapper, 'bulk-enable-users')).trigger('click')
    await wrapper.get('[data-test="confirm-delete"]').trigger('click')
    await flushPromises()

    expect(batchUpdateStatus.mock.calls).toEqual([[{ user_ids: [42], status: 'active' }]])
    expect(showError).toHaveBeenCalledWith('database unavailable')
    expect(showSuccess).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe('42')
    expect((await bulkItem(wrapper, 'bulk-enable-users')).attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('updates only the toggled row in place without reloading the list', async () => {
    listUsers.mockResolvedValue({
      items: [createAdminUser({ id: 42, current_concurrency: 3 }), createAdminUser({ id: 43 })],
      total: 2, page: 1, page_size: 20, pages: 1
    })
    toggleStatus.mockResolvedValue(
      createAdminUser({ id: 42, status: 'disabled', current_concurrency: undefined })
    )
    const wrapper = mountBulkDeleteView()
    await flushPromises()
    expect(wrapper.get('[data-test="row-state"]').text()).toBe('42:active:3,43:active:0')

    await (await getToggleStatusButton(wrapper, 42)).trigger('click')
    await flushPromises()

    expect(toggleStatus.mock.calls).toEqual([[42, 'disabled']])
    expect(listUsers).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="row-state"]').text()).toBe('42:disabled:3,43:active:0')
    expect((await getToggleStatusButton(wrapper, 42)).text()).toBe('admin.users.enable')
    expect(showSuccess).toHaveBeenCalledWith('admin.users.userDisabled')
    wrapper.unmount()
  })

  it('keeps the row untouched when toggling status fails', async () => {
    toggleStatus.mockRejectedValue(new Error('boom'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const wrapper = mountBulkDeleteView()
    await flushPromises()

    await (await getToggleStatusButton(wrapper, 42)).trigger('click')
    await flushPromises()

    expect(listUsers).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-test="row-state"]').text()).toBe('42:active:0')
    expect(showError).toHaveBeenCalledWith('admin.users.failedToToggle')
    expect(showSuccess).not.toHaveBeenCalled()
    errorSpy.mockRestore()
    wrapper.unmount()
  })

  it('keeps the toggled status when a list answer asked for before the toggle settled arrives, without reloading', async () => {
    let finishToggle!: (user: AdminUser) => void
    toggleStatus.mockImplementation(() => new Promise<AdminUser>(resolve => { finishToggle = resolve }))
    const wrapper = mountBulkDeleteView()
    await flushPromises()

    await (await getToggleStatusButton(wrapper, 42)).trigger('click')
    expect(wrapper.get('[data-test="row-state"]').text()).toBe('42:disabled:0') // at once
    await wrapper.get('[data-test="sort-last-used"]').trigger('click') // a reload that still reads the old status
    await flushPromises()
    expect(listUsers).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-test="row-state"]').text()).toBe('42:disabled:0') // the locked field keeps the new status

    finishToggle(createAdminUser({ status: 'disabled' }))
    await flushPromises()
    expect(listUsers).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-test="row-state"]').text()).toBe('42:disabled:0')
    wrapper.unmount()
  })

  it('shows active, used, and created activity columns in order and requests last_used_at sort', async () => {
    const wrapper = mount(UsersView, {
      global: {
        stubs: {
          PageBar: PageBarStub,
          AppLayout: { template: '<div><slot /></div>' },
          TablePageLayout: {
            template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>'
          },
          DataTable: DataTableStub,
          Pagination: true,
          ConfirmDialog: true,
          EmptyState: true,
          GroupBadge: true,
          Select: true,
          UserAttributesConfigModal: true,
          UserConcurrencyCell: true,
          UserCreateModal: true,
          UserEditModal: true,
          BulkEditUserModal: BulkEditUserModalStub,
          UserPlatformQuotaModal: true,
          UserApiKeysModal: true,
          UserAllowedGroupsModal: true,
          UserBalanceModal: true,
          UserBalanceHistoryModal: true,
          GroupReplaceModal: true,
          Icon: true,
          Teleport: true
        }
      }
    })

    await flushPromises()

    const columns = wrapper.get('[data-test="columns"]').text()
    const visibleColumns = columns.split(',')
    expect(visibleColumns.slice(-4, -1)).toEqual(['last_active_at', 'last_used_at', 'created_at'])
    expect(visibleColumns).not.toContain('last_login_at')

    await wrapper.get('[data-test="sort-last-used"]').trigger('click')
    await flushPromises()

    expect(listUsers).toHaveBeenLastCalledWith(
      1,
      20,
      expect.objectContaining({
        sort_by: 'last_used_at',
        sort_order: 'desc'
      }),
      expect.any(Object)
    )
  })

  it('clears usage current-page sort when switching to last_used_at server sort', async () => {
    vi.useFakeTimers()
    localStorage.setItem('user-column-settings-version', '3')
    localStorage.setItem(
      'user-hidden-columns',
      JSON.stringify([
        'notes',
        'groups',
        'subscriptions',
        'concurrency',
        'usage_anthropic',
        'usage_openai',
        'usage_gemini',
        'usage_antigravity',
        'balance_platform_quota'
      ])
    )

    listUsers.mockResolvedValue({
      items: [
        createAdminUser({ id: 1, email: 'last-used-first@example.com' }),
        createAdminUser({ id: 2, email: 'usage-first@example.com' })
      ],
      total: 2,
      page: 1,
      page_size: 20,
      pages: 1
    })
    getBatchUsersUsage.mockResolvedValue({
      stats: {
        1: { user_id: 1, today_actual_cost: 1, total_actual_cost: 1, by_platform: [] },
        2: { user_id: 2, today_actual_cost: 9, total_actual_cost: 9, by_platform: [] }
      }
    })

    const wrapper = mount(UsersView, {
      global: {
        stubs: {
          PageBar: PageBarStub,
          AppLayout: { template: '<div><slot /></div>' },
          TablePageLayout: {
            template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>'
          },
          DataTable: DataTableStub,
          Pagination: true,
          ConfirmDialog: true,
          EmptyState: true,
          GroupBadge: true,
          Select: true,
          UserAttributesConfigModal: true,
          UserConcurrencyCell: true,
          UserCreateModal: true,
          UserEditModal: true,
          BulkEditUserModal: BulkEditUserModalStub,
          UserPlatformQuotaModal: true,
          UserApiKeysModal: true,
          UserAllowedGroupsModal: true,
          UserBalanceModal: true,
          UserBalanceHistoryModal: true,
          GroupReplaceModal: true,
          Icon: true,
          Teleport: true
        }
      }
    })

    await flushPromises()
    await vi.advanceTimersByTimeAsync(50)
    await flushPromises()

    expect(wrapper.get('[data-test="row-order"]').text()).toBe('last-used-first@example.com,usage-first@example.com')

    // From 1024px the page scrolls (the table fits its paper): a usage sort brings the list's head back under the bar.
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -300, 800, 600))
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    await wrapper.get('[data-test="usage-sort-trigger-usage"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="usage-sort-usage-today"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="row-order"]').text()).toBe('usage-first@example.com,last-used-first@example.com')
    // A usage sort starts from the first row (8.4a): the bar's 12px + 48px and 8px of air above the list's head.
    expect(scrollBy).toHaveBeenCalledWith({ top: -368, behavior: 'auto' })
    rect.mockRestore()
    scrollBy.mockRestore()
    expect(localStorage.getItem('admin-users-usage-sort')).toContain('"key":"usage"')

    await wrapper.get('[data-test="sort-last-used"]').trigger('click')
    await flushPromises()

    expect(localStorage.getItem('admin-users-usage-sort')).toBeNull()
    expect(wrapper.get('[data-test="row-order"]').text()).toBe('last-used-first@example.com,usage-first@example.com')
    expect(listUsers).toHaveBeenLastCalledWith(
      1,
      20,
      expect.objectContaining({
        sort_by: 'last_used_at',
        sort_order: 'desc'
      }),
      expect.any(Object)
    )
  })

  it('keeps selected user IDs across pages and clears them after a successful bulk update', async () => {
    let refreshed = false
    listUsers.mockImplementation(async (page: number) => {
      const user = page === 2
        ? createAdminUser({
            id: 43,
            email: refreshed ? 'refreshed-page-two@example.com' : 'page-two@example.com'
          })
        : createAdminUser({ id: 42, email: 'page-one@example.com' })
      return {
        items: [user],
        total: 2,
        page,
        page_size: 20,
        pages: 2
      }
    })

    const wrapper = mount(UsersView, {
      global: {
        stubs: {
          PageBar: PageBarStub,
          AppLayout: { template: '<div><slot /></div>' },
          TablePageLayout: {
            template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>'
          },
          DataTable: DataTableStub,
          Pagination: PaginationStub,
          ConfirmDialog: true,
          EmptyState: true,
          GroupBadge: true,
          Select: true,
          UserAttributesConfigModal: true,
          UserConcurrencyCell: true,
          UserCreateModal: true,
          UserEditModal: true,
          BulkEditUserModal: BulkEditUserModalStub,
          UserPlatformQuotaModal: true,
          UserApiKeysModal: true,
          UserAllowedGroupsModal: true,
          UserBalanceModal: true,
          UserBalanceHistoryModal: true,
          GroupReplaceModal: true,
          Icon: true,
          Teleport: true
        }
      }
    })

    await flushPromises()

    expect(wrapper.find('[data-test="bulk-bar"]').exists()).toBe(false)
    await wrapper.get('[data-test="select-42"]').trigger('click')
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe('42')
    expect((await bulkItem(wrapper, 'bulk-edit-limits')).attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-test="next-page"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe('42')

    await wrapper.get('[data-test="select-43"]').trigger('click')
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe('42,43')

    await (await bulkItem(wrapper, 'bulk-edit-limits')).trigger('click')
    expect(wrapper.get('[data-test="bulk-modal-ids"]').text()).toBe('42,43')

    const callsBeforeSuccess = listUsers.mock.calls.length
    refreshed = true
    await wrapper.get('[data-test="bulk-success"]').trigger('click')
    await flushPromises()

    expect(listUsers.mock.calls.length).toBeGreaterThan(callsBeforeSuccess)
    expect(wrapper.get('[data-test="row-order"]').text()).toBe('refreshed-page-two@example.com')
    expect(wrapper.find('[data-test="bulk-bar"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="selected-keys"]').text()).toBe('')
  })

  // Mobile list plan: below 768px a memory of its own, showing balance, status and last use until changed; the
  // wide memory (the page's old key) is neither read for it nor written.
  it('shows the phone defaults below 768px, its own memory, and the column sheet', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query !== '(min-width: 768px)' && query !== '(min-width: 1024px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {}
    })) as unknown as typeof window.matchMedia
    localStorage.setItem('user-hidden-columns', JSON.stringify(['notes']))
    try {
      listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42 })], total: 1, page: 1, page_size: 20, pages: 1 })
      const wrapper = mountBulkDeleteView()
      await flushPromises()
      expect(wrapper.get('[data-test="columns"]').text()).toBe('email,balance,status,last_used_at,actions')
      await wrapper.get('[data-test="users-columns"]').trigger('click')
      await flushPromises()
      const role = wrapper.findAll('[data-test="column-sheet"] [data-test="column-setting"]').find((el) => el.text().includes('admin.users.columns.role'))
      await role!.trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-test="columns"]').text()).toBe('email,role,balance,status,last_used_at,actions')
      expect(JSON.parse(localStorage.getItem('user-hidden-columns-phone-v1')!)).not.toContain('role')
      expect(JSON.parse(localStorage.getItem('user-hidden-columns')!)).toEqual(['notes'])
      await wrapper.get('[data-test="column-sheet"] [data-test="reset-columns"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-test="columns"]').text()).toBe('email,balance,status,last_used_at,actions')
      expect(localStorage.getItem('user-hidden-columns-phone-v1')).toBeNull()
      wrapper.unmount()
    } finally {
      window.matchMedia = matchMedia
      localStorage.removeItem('user-hidden-columns')
    }
  })

  it('filters from the phone sheet and shows the choice as a removable tag', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query !== '(min-width: 768px)' && query !== '(min-width: 1024px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {}
    })) as unknown as typeof window.matchMedia
    try {
      listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42 })], total: 1, page: 1, page_size: 20, pages: 1 })
      const wrapper = mountBulkDeleteView()
      await flushPromises()
      expect(wrapper.get('[data-test="users-count"]').text()).toBe('common.table.count')
      await wrapper.get('[data-test="toolbar-filter-button"]').trigger('click')
      await flushPromises()
      const role = wrapper.get('[data-test="filter-sheet"] [data-filter="role"]').findComponent({ name: 'Select' })
      role.vm.$emit('update:modelValue', 'operator')
      await flushPromises()
      expect(listUsers).toHaveBeenLastCalledWith(1, 20, expect.objectContaining({ role: 'operator' }), expect.any(Object))
      expect(wrapper.get('[data-test="toolbar-filter-count"]').text()).toBe('1')
      const tag = wrapper.get('[data-key="role"]')
      expect(tag.text()).toContain('admin.users.operator')
      await tag.get('button').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-key="role"]').exists()).toBe(false)
      expect(listUsers).toHaveBeenLastCalledWith(1, 20, expect.not.objectContaining({ role: 'operator' }), expect.any(Object))
      wrapper.unmount()
    } finally {
      window.matchMedia = matchMedia
      localStorage.removeItem('user-filter-values')
    }
  })

  it('keeps only "⋯" in a phone row, editing and enabling leading its menu', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query !== '(min-width: 768px)' && query !== '(min-width: 1024px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {}
    })) as unknown as typeof window.matchMedia
    try {
      listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42, email: 'phone@example.test' })], total: 1, page: 1, page_size: 20, pages: 1 })
      const wrapper = mountBulkDeleteView()
      await flushPromises()
      const actions = wrapper.get('[data-test="actions-42"]')
      expect(actions.findAll('button')).toHaveLength(1)
      const more = actions.get('[data-test="row-more"]')
      expect(more.attributes('aria-label')).toBe('common.more phone@example.test')
      await more.trigger('click')
      await flushPromises()
      const items = wrapper.findAll('.action-menu-content button').map((el) => el.attributes('data-test') ?? '')
      expect(items.slice(0, 2)).toEqual(['menu-edit', 'menu-toggle-status'])
      await wrapper.get('[data-test="menu-toggle-status"]').trigger('click')
      await flushPromises()
      expect(toggleStatus).toHaveBeenCalled()
      wrapper.unmount()
    } finally {
      window.matchMedia = matchMedia
    }
  })

  // Follow-ups after #96: the full hint did not fit the field at any width; the short one shows, the full text names it.
  it('shows the short search hint at every width, the full text as the field\'s name', async () => {
    listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42 })], total: 1, page: 1, page_size: 20, pages: 1 })
    const wrapper = mountBulkDeleteView()
    await flushPromises()
    const box = wrapper.get('.ld-search')
    expect(box.get('input').attributes('placeholder')).toBe('admin.users.searchUsersShort')
    expect(box.get('.sr-only').text()).toBe('admin.users.searchUsers')
    wrapper.unmount()
  })

  // Follow-ups after #96 (package A): the phone info row is "N 条 · ● 实时 [刷新][列][⋯]"; "⋯" holds the attributes
  // config and the bulk actions with their text, and the search shows a short hint.
  it('puts the attributes config and the bulk actions behind the phone toolbar\'s "⋯", with a short search hint', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query !== '(min-width: 768px)' && query !== '(min-width: 1024px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {}
    })) as unknown as typeof window.matchMedia
    try {
      listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42 })], total: 1, page: 1, page_size: 20, pages: 1 })
      const wrapper = mountBulkDeleteView()
      await flushPromises()
      expect(wrapper.get('.table-toolbar__input').attributes('placeholder')).toBe('admin.users.searchUsersShort')
      expect(wrapper.find('[data-test="bulk-actions"]').exists()).toBe(false)
      expect(wrapper.find('button[aria-label="admin.users.attributes.configButton"]').exists()).toBe(false)

      // Nothing ticked: "⋯" opens anyway; the attributes config works, the bulk items are there but disabled.
      const tools = wrapper.get('[data-test="users-tools"]')
      expect(tools.attributes('aria-label')).toBe('admin.users.moreActions')
      expect(tools.attributes('disabled')).toBeUndefined()
      await tools.trigger('click')
      const items = () => wrapper.findAll('[data-test="bulk-menu"] [role="menuitem"]')
      expect(items().map((item) => item.attributes('data-test')))
        .toEqual(['tools-attributes', 'bulk-edit-limits', 'bulk-enable-users', 'bulk-disable-users', 'bulk-delete-users'])
      expect(items().map((item) => item.attributes('disabled') !== undefined)).toEqual([false, true, true, true, true])
      expect(wrapper.get('[data-test="tools-bulk-caption"]').text()).toBe('admin.users.bulkNoneSelected')
      await wrapper.get('[data-test="tools-attributes"]').trigger('click')
      expect(wrapper.find('[data-test="bulk-menu"]').exists()).toBe(false)
      expect(wrapper.get('user-attributes-config-modal-stub').attributes('show')).toBe('true')

      // A row ticked: the count in the menu, the bulk items enabled.
      await wrapper.get('[data-test="select-42"]').trigger('click')
      await tools.trigger('click')
      expect(items().map((item) => item.attributes('disabled') !== undefined)).toEqual([false, false, false, false, false])
      expect(wrapper.get('[data-test="tools-bulk-caption"]').text()).toBe('admin.users.bulkSelected:1')
      wrapper.unmount()
    } finally {
      window.matchMedia = matchMedia
    }
  })

  // Follow-ups review (Astra): "⋯" opened at 390 with nothing ticked, then the window widened to 834 — the wide bulk
  // button is disabled there, so the menu has to close itself.
  it('closes the phone "⋯" menu on leaving the phone layout with nothing ticked', async () => {
    const matchMedia = window.matchMedia
    let wide = false
    const listeners = new Set<(event: { matches: boolean }) => void>()
    window.matchMedia = ((query: string) => {
      const tablet = query === '(min-width: 768px)'
      return {
        get matches() { return tablet ? wide : query !== '(min-width: 1024px)' },
        media: query,
        addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => { if (tablet) listeners.add(listener) },
        removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) => { listeners.delete(listener) },
        addListener: () => {},
        removeListener: () => {}
      }
    }) as unknown as typeof window.matchMedia
    try {
      listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42 })], total: 1, page: 1, page_size: 20, pages: 1 })
      const wrapper = mountBulkDeleteView()
      await flushPromises()
      await wrapper.get('[data-test="users-tools"]').trigger('click')
      expect(wrapper.find('[data-test="bulk-menu"]').exists()).toBe(true)

      wide = true
      for (const listener of listeners) listener({ matches: true })
      await flushPromises()
      expect(wrapper.find('[data-test="bulk-bar"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="bulk-menu"]').exists()).toBe(false)
      wrapper.unmount()
    } finally {
      window.matchMedia = matchMedia
    }
  })

  // Astra review: the page's own usage sort, on while its column is hidden (a phone), still fetches and orders.
  it('fetches usage and orders by it while the usage sort is on and its column hidden', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query !== '(min-width: 768px)' && query !== '(min-width: 1024px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {}
    })) as unknown as typeof window.matchMedia
    localStorage.setItem('admin-users-usage-sort', JSON.stringify({ key: 'usage', metric: 'today', order: 'desc' }))
    try {
      listUsers.mockResolvedValue({
        items: [1, 2, 3].map((id) => createAdminUser({ id, email: `u${id}@example.test` })),
        total: 3,
        page: 1,
        page_size: 20,
        pages: 1
      })
      getBatchUsersUsage.mockResolvedValue({
        stats: Object.fromEntries([1, 2, 3].map((id) => [id, { user_id: id, today_actual_cost: id, total_actual_cost: id, by_platform: [] }]))
      })
      const wrapper = mountBulkDeleteView()
      await flushPromises()
      expect(wrapper.get('[data-test="columns"]').text()).not.toContain('usage')
      expect(getBatchUsersUsage).toHaveBeenCalled()
      expect(wrapper.get('[data-test="row-order"]').text()).toBe('u3@example.test,u2@example.test,u1@example.test')
      wrapper.unmount()
    } finally {
      window.matchMedia = matchMedia
      localStorage.removeItem('admin-users-usage-sort')
    }
  })

  // Astra review: a super admin's menu (nine items, 395px) ran past a 320px-high screen; it is placed by its real
  // height and scrolls inside itself when taller than the room.
  it('places the row menu by its real height, scrolling inside when the screen is shorter', async () => {
    const proto = HTMLElement.prototype
    const scrollHeight = Object.getOwnPropertyDescriptor(proto, 'scrollHeight')
    const offsetWidth = Object.getOwnPropertyDescriptor(proto, 'offsetWidth')
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get() { return (this as HTMLElement).classList.contains('action-menu-content') ? 395 : 0 } })
    Object.defineProperty(proto, 'offsetWidth', { configurable: true, get() { return (this as HTMLElement).classList.contains('action-menu-content') ? 192 : 0 } })
    const height = window.innerHeight
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 320 })
    try {
      listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42 })], total: 1, page: 1, page_size: 20, pages: 1 })
      const wrapper = mountBulkDeleteView()
      await flushPromises()
      await wrapper.get('[data-test="actions-42"] .action-menu-trigger').trigger('click')
      await flushPromises()
      const menu = wrapper.get('.action-menu-content').element as HTMLElement
      expect(menu.style.maxHeight).toBe('304px')
      expect(menu.style.overflowY).toBe('auto')
      expect(menu.style.top).toBe('8px')
      wrapper.unmount()
    } finally {
      if (scrollHeight) Object.defineProperty(proto, 'scrollHeight', scrollHeight)
      else delete (proto as { scrollHeight?: number }).scrollHeight
      if (offsetWidth) Object.defineProperty(proto, 'offsetWidth', offsetWidth)
      else delete (proto as { offsetWidth?: number }).offsetWidth
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
    }
  })

  // Astra review: text typed in a phone's attribute field went with the sheet when the width crossed 768px.
  it('keeps text typed in a sheet attribute and applies it shortly after', async () => {
    vi.useFakeTimers()
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query !== '(min-width: 768px)' && query !== '(min-width: 1024px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {}
    })) as unknown as typeof window.matchMedia
    try {
      listEnabledDefinitions.mockResolvedValue([{ id: 7, key: 'code', name: 'Code', type: 'text', enabled: true }])
      listUsers.mockResolvedValue({ items: [createAdminUser({ id: 42 })], total: 1, page: 1, page_size: 20, pages: 1 })
      const wrapper = mountBulkDeleteView()
      await flushPromises()
      await wrapper.get('[data-test="toolbar-filter-button"]').trigger('click')
      await flushPromises()
      const input = wrapper.get('[data-test="filter-sheet"] [data-filter="attr_7"] input')
      await input.setValue('xyz')
      expect(JSON.parse(localStorage.getItem('user-filter-values')!).attributes).toEqual({ 7: 'xyz' })
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      expect(listUsers).toHaveBeenLastCalledWith(1, 20, expect.objectContaining({ attributes: { 7: 'xyz' } }), expect.any(Object))
      wrapper.unmount()
    } finally {
      window.matchMedia = matchMedia
      vi.useRealTimers()
      localStorage.removeItem('user-filter-values')
    }
  })
})

