/**
 * Round 19 fix pass (A1): the group catalogue (the filter's group names, the groups cell's pills) is read on entry and
 * again by the manual refresh. The latest read wins: an older answer that comes back later is ignored, so the names do
 * not revert to the catalogue as it was before the refresh.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

const { listAccounts, getAllGroups } = vi.hoisted(() => ({ listAccounts: vi.fn(), getAllGroups: vi.fn() }))

vi.mock('@/api/admin/schedQuality', () => ({ backendSummary: vi.fn().mockResolvedValue({ at: '', stale: false, global_enabled: true, accounts: [] }), default: {} }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      list: listAccounts,
      getById: vi.fn(),
      update: vi.fn(),
      getBatchTodayStats: vi.fn(async () => ({ stats: {} })),
      getBatchUsage: vi.fn().mockResolvedValue({ usage: {}, errors: {} }),
      getUpstreamBillingProbeSettings: vi.fn(async () => ({ enabled: true })),
      getUpstreamBalances: vi.fn().mockResolvedValue({ items: [] }),
      countAccounts: vi.fn(async () => 1)
    },
    proxies: { getAll: vi.fn(async () => []) },
    groups: { getAll: getAllGroups }
  }
}))
vi.mock('@/api/admin/groupCategories', () => ({ default: { list: vi.fn(async () => []), save: vi.fn(), setGroupCategories: vi.fn() } }))
vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() })
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ token: 'test-token', isSimpleMode: false }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const catalogue = (name: string) => [{ id: 7, name, platform: 'anthropic', status: 'active' }]
const listRow = {
  id: 1, name: 'acc-1', platform: 'anthropic', type: 'oauth', status: 'active', schedulable: true, concurrency: 1,
  priority: 1, group_ids: [7], extra: {}, credentials: {}
}

const DataTableStub = defineComponent({
  props: { data: { type: Array, default: () => [] }, rowClass: { type: Function, default: undefined } },
  template: `
    <div>
      <div v-for="row in data" :key="row.id" :data-account-name="row.name" :class="rowClass?.(row)">
        <slot name="cell-select" :row="row" />
        <slot name="cell-groups" :row="row" />
      </div>
    </div>
  `
})

const AccountsToolbarStub = defineComponent({
  props: ['filters'],
  emits: ['change'],
  template: `<button data-test="pick-category" @click="$emit('change', { ...filters, group_category: '3' })">pick</button>`
})

const AccountBulkActionsBarStub = defineComponent({
  emits: ['select-all-results'],
  template: '<button data-test="select-all-results" @click="$emit(\'select-all-results\')">select all</button>'
})

function mountView() {
  return mount(AccountsView, {
    attachTo: document.body,
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: { template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>' },
        DataTable: DataTableStub,
        AccountsToolbar: AccountsToolbarStub,
        AccountsToolRow: AccountsToolbarStub,
        AccountBulkActionsBar: AccountBulkActionsBarStub,
        BaseDialog: { props: ['show', 'title'], emits: ['close'], template: '<div v-if="show" data-test="base-dialog"><h3>{{ title }}</h3><slot /><slot name="footer" /></div>' },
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
        AccountUsageCell: true,
        UpstreamBillingRateCell: true,
        GroupBadge: { props: ['name'], template: '<span class="group-badge">{{ name }}</span>' },
        HelpTooltip: true,
        Icon: true
      }
    }
  })
}


function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => (resolve = res))
  return { promise, resolve }
}
const pillTexts = (wrapper: ReturnType<typeof mountView>) =>
  wrapper.findAll('[data-account-name="acc-1"] [data-test="group-pill-text"]').map((pill) => pill.text())

describe('AccountsView group catalogue', () => {
  beforeEach(() => {
    localStorage.clear()
    listAccounts.mockReset().mockResolvedValue({ items: [listRow], total: 1, page: 1, page_size: 20, pages: 1 })
    getAllGroups.mockReset()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('keeps the refreshed catalogue when the entry read answers after it', async () => {
    const entry = deferred<ReturnType<typeof catalogue>>()
    getAllGroups.mockReturnValueOnce(entry.promise).mockResolvedValueOnce(catalogue('new'))
    const wrapper = mountView()
    await flushPromises()
    expect(getAllGroups).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-test="bar-refresh"]').trigger('click')
    await flushPromises()
    expect(getAllGroups).toHaveBeenCalledTimes(2)
    expect(pillTexts(wrapper)).toEqual(['new'])

    entry.resolve(catalogue('old')) // the older read comes back last
    await flushPromises()
    expect(pillTexts(wrapper)).toEqual(['new'])
    wrapper.unmount()
  })

  it('takes the entry read when it is the latest one', async () => {
    getAllGroups.mockResolvedValueOnce(catalogue('first'))
    const wrapper = mountView()
    await flushPromises()
    expect(pillTexts(wrapper)).toEqual(['first'])
    wrapper.unmount()
  })
})
