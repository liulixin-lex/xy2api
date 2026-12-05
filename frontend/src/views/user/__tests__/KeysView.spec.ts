import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, type PropType, type Slots } from 'vue'

import type { ApiKey, Group } from '@/types'
import { keysAPI } from '@/api'
import CcSwitchImportDialog from '@/components/keys/CcSwitchImportDialog.vue'
import type { CcSwitchImportOptions } from '@/utils/ccswitchImport'
import KeysView from '../KeysView.vue'
import { keyMask } from '@/components/user/keys/keyRows'

const routeState = vi.hoisted(() => ({ query: {} as Record<string, string>, replace: vi.fn() }))
vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ replace: routeState.replace, push: vi.fn() }),
}))

const {
  listKeys,
  updateKey,
  getPublicSettings,
  getDashboardApiKeysUsage,
  getAvailableGroups,
  getUserGroupRates,
  showError,
  showSuccess,
  copyToClipboard,
  isCurrentStep,
  nextStep,
} = vi.hoisted(() => ({
  listKeys: vi.fn(),
  updateKey: vi.fn(),
  getPublicSettings: vi.fn(),
  getDashboardApiKeysUsage: vi.fn(),
  getAvailableGroups: vi.fn(),
  getUserGroupRates: vi.fn(),
  showError: vi.fn(),
  showSuccess: vi.fn(),
  copyToClipboard: vi.fn(),
  isCurrentStep: vi.fn(),
  nextStep: vi.fn(),
}))

const messages: Record<string, string> = {
  'common.actions': 'Actions',
  'common.name': 'Name',
  'common.refresh': 'Refresh',
  'common.status': 'Status',
  'keys.apiKey': 'API Key',
  'keys.cacheTTL.inherit': 'Follow global default',
  'keys.cacheTTL.off': 'Do not override TTL',
  'keys.cacheTTL.5m': '5 minutes',
  'keys.cacheTTL.1h': '1 hour',
  'keys.allGroups': 'All Groups',
  'keys.allStatus': 'All Status',
  'keys.columnSettings': 'Column Settings',
  'keys.createKey': 'Create API Key',
  'keys.created': 'Created',
  'keys.expiresAt': 'Expires',
  'keys.group': 'Group',
  'keys.id': 'ID',
  'keys.currentConcurrency': 'Current Concurrency',
  'keys.lastUsedAt': 'Last Used',
  'keys.lastUsedIP': 'Last Used IP',
  'keys.rateLimitColumn': 'Rate Limit',
  'keys.searchPlaceholder': 'Search name or key...',
  'keys.status.active': 'Active',
  'keys.status.expired': 'Expired',
  'keys.status.inactive': 'Inactive',
  'keys.status.quota_exhausted': 'Quota exhausted',
  'keys.usage': 'Usage',
}

vi.mock('@/api', () => ({
  keysAPI: {
    list: listKeys,
    create: vi.fn(),
    update: updateKey,
    delete: vi.fn(),
    toggleStatus: vi.fn(),
  },
  authAPI: {
    getPublicSettings,
  },
  usageAPI: {
    getDashboardApiKeysUsage,
  },
  userGroupsAPI: {
    getAvailable: getAvailableGroups,
    getUserGroupRates,
  },
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({
    showError,
    showSuccess,
  }),
}))

vi.mock('@/stores/onboarding', () => ({
  useOnboardingStore: () => ({
    isCurrentStep,
    nextStep,
  }),
}))

vi.mock('@/composables/useClipboard', () => ({
  useClipboard: () => ({
    copyToClipboard,
  }),
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, string>) => Object.entries(params ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, value), messages[key] ?? key),
    }),
  }
})

const createApiKey = (): ApiKey => ({
  id: 1,
  user_id: 1,
  key: 'sk-test-key',
  name: 'test-key',
  group_id: null,
  status: 'active',
  ip_whitelist: [],
  ip_blacklist: [],
  last_used_at: null,
  last_used_ip: null,
  quota: 0,
  quota_used: 0,
  expires_at: null,
  created_at: '2026-06-27T00:00:00Z',
  updated_at: '2026-06-27T00:00:00Z',
  current_concurrency: 3,
  rate_limit_5h: 0,
  rate_limit_1d: 0,
  rate_limit_7d: 0,
  usage_5h: 0,
  usage_1d: 0,
  usage_7d: 0,
  window_5h_start: null,
  window_1d_start: null,
  window_7d_start: null,
  reset_5h_at: null,
  reset_1d_at: null,
  reset_7d_at: null,
})

const AppLayoutStub = {
  template: '<div><slot /></div>',
}

const TablePageLayoutStub = {
  template: `
    <div>
      <slot name="filters" />
      <slot name="actions" />
      <slot name="table" />
      <slot name="pagination" />
    </div>
  `,
}

/**
 * A row's usage cell as the table's row renders it: its own component, which renders again only when what its cell read
 * changed (its props, the row and the table's slots object, stay the same objects). Counts its renders per key.
 */
const usageRenders = new Map<number, number>()
const UsageCellProbe = defineComponent({
  props: { row: { type: Object as PropType<ApiKey>, required: true }, slots: { type: Object as PropType<Slots>, required: true } },
  setup(props) {
    return () => {
      usageRenders.set(props.row.id, (usageRenders.get(props.row.id) ?? 0) + 1)
      return h('div', props.slots['cell-usage']?.({ value: undefined, row: props.row }))
    }
  },
})

const DataTableStub = {
  name: 'DataTable',
  components: { UsageCellProbe },
  props: { columns: Array, data: Array, selectedKeys: Array, selectable: Boolean, sort: Object },
  emits: ['sort', 'update:selectedKeys'],
  template: `
    <div>
      <div data-test="columns">{{ columns.map((col) => col.key).join(',') }}</div>
      <div data-test="columns-meta">{{ JSON.stringify(columns.map((col) => ({ key: col.key, sortable: !!col.sortable, align: col.align, flex: col.flex, wrap: col.wrap }))) }}</div>
      <button data-test="sort-current-concurrency" @click="$emit('sort', 'current_concurrency', 'asc')">
        Sort Current Concurrency
      </button>
      <div v-for="row in data" :key="row.id">
        <div
          v-if="columns.some((col) => col.key === 'id')"
          data-test="key-id"
        >
          <slot name="cell-id" :value="row.id" :row="row" />
        </div>
        <slot name="cell-name" :value="row.name" :row="row" />
        <div
          v-if="columns.some((col) => col.key === 'key')"
          data-test="key-cell"
        >
          <slot name="cell-key" :value="row.key" :row="row" />
        </div>
        <div data-test="key-group-cell">
          <slot name="cell-group" :value="row.group" :row="row" />
        </div>
        <slot name="cell-actions" :row="row" />
        <div data-test="key-usage">
          <UsageCellProbe :row="row" :slots="$slots" />
        </div>
        <div data-test="current-concurrency">
          <slot name="cell-current_concurrency" :value="row.current_concurrency" :row="row" />
        </div>
        <div
          v-if="columns.some((col) => col.key === 'last_used_ip')"
          data-test="last-used-ip"
        >
          <slot name="cell-last_used_ip" :value="row.last_used_ip" :row="row" />
        </div>
      </div>
      <slot name="empty" />
    </div>
  `,
}

const SelectStub = {
  name: 'Select',
  props: { modelValue: null, options: null, matchTriggerWidth: Boolean },
  emits: ['update:modelValue'],
  template: `
    <div>
      <select :value="modelValue" @change="$emit('update:modelValue', $event.target.value)"></select>
      <div data-test="select-selected">
        <slot name="selected" :option="(options || []).find((option) => option.value === modelValue) ?? null" />
      </div>
      <div v-for="option in options || []" :key="String(option.value)" data-test="select-option">
        <slot name="option" :option="option" :selected="option.value === modelValue" />
      </div>
    </div>
  `,
}

/** The bar's slots in place, with its refresh button (the shell draws it). */
const PageBarStub = {
  name: 'PageBar',
  emits: ['refresh'],
  template: '<div><button title="Refresh" @click="$emit(\'refresh\')">R</button><slot name="filters" /><slot name="actions" /><slot name="bulk" /></div>',
}

/** The paper's tool row: the page's filters and tools; the search goes through update:search. */
const ListToolRowStub = {
  name: 'ListToolRow',
  props: ['search', 'range', 'sortHint'],
  emits: ['update:search', 'clear'],
  template: '<div><slot /><slot name="tools" /></div>',
}

const ColumnSettingsStub = {
  name: 'UsageColumnSettings',
  props: ['columns', 'isVisible', 'atDefault', 'variant'],
  emits: ['toggle', 'reset'],
  template: '<div><button title="Column Settings">C</button><button v-for="c in columns" :key="c.key" @click="$emit(\'toggle\', c.key)">{{ c.label }}</button></div>',
}

/** The search waits 300 ms after the last keystroke. */
const search = async (wrapper: VueWrapper, value: string) => {
  wrapper.findComponent({ name: 'ListToolRow' }).vm.$emit('update:search', value)
  await new Promise((resolve) => setTimeout(resolve, 320))
  await flushPromises()
}

/** The row's "⋯" and one of its items, in UiMenu's order: it closes first (update:open), then reports the pick. */
const rowMenu = async (wrapper: VueWrapper, key: string) => {
  await wrapper.get('[data-test="row-more"]').trigger('click')
  const menu = wrapper.findComponent({ name: 'UiMenu' })
  menu.vm.$emit('update:open', false)
  menu.vm.$emit('select', { key, label: key })
  await nextTick()
}

const PaginationStub = {
  name: 'Pagination',
  props: ['page', 'total', 'pageSize'],
  emits: ['update:page', 'update:pageSize'],
  template: `
    <div>
      <button data-test="page-size-50" @click="$emit('update:pageSize', 50)">50</button>
      <button data-test="page-2" @click="$emit('update:page', 2)">Page 2</button>
    </div>
  `,
}

const IconStub = {
  props: ['name'],
  template: '<span data-test="icon">{{ name }}</span>',
}

const mountView = async () => {
  const wrapper = mount(KeysView, {
    global: {
      stubs: {
        AppLayout: AppLayoutStub,
        TablePageLayout: TablePageLayoutStub,
        DataTable: DataTableStub,
        Pagination: PaginationStub,
        BaseDialog: {
          name: 'BaseDialog',
          props: ['show', 'title', 'width'],
          emits: ['close'],
          template: '<div v-if="show" role="dialog"><button data-test="close-dialog" @click="$emit(\'close\')">Close</button><slot /><slot name="footer" /></div>',
        },
        ConfirmDialog: true,
        EmptyState: true,
        Select: SelectStub,
        PageBar: PageBarStub,
        ListToolRow: ListToolRowStub,
        UsageColumnSettings: ColumnSettingsStub,
        KeyDrawer: true,
        Icon: IconStub,
        UseKeyModal: true,
        BulkEditKeysModal: true,
        EndpointPopover: true,
        GroupBadge: true,
        GroupOptionItem: true,
        Teleport: true,
      },
    },
  })
  await flushPromises()
  await nextTick()
  return wrapper
}

const visibleColumnKeys = (wrapper: VueWrapper) =>
  wrapper.get('[data-test="columns"]').text().split(',').filter(Boolean)

const visibleColumnMeta = (wrapper: VueWrapper): Array<{ key: string; sortable: boolean }> =>
  JSON.parse(wrapper.get('[data-test="columns-meta"]').text())

const getButtonByText = (wrapper: VueWrapper, text: string) => {
  const button = wrapper.findAll('button').find((item) => item.text().includes(text))
  if (!button) {
    throw new Error(`Button not found: ${text}`)
  }
  return button
}

describe('user KeysView column settings', () => {
  beforeEach(() => {
    localStorage.clear()
    // A 1440px desktop: the paper's tool row, the row's buttons (the setup's mock says yes to every query).
    // `not all and (…)` (the shell's desktop query) is the negation of the rest, as in a browser.
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
      const negated = /^\s*not\s+all\s+and\s+/.test(query)
      const min = /min-width:\s*(\d+)px/.exec(query)
      const max = /max-width:\s*(\d+)px/.exec(query)
      const inner = (!min || 1440 >= +min[1]) && (!max || 1440 <= +max[1])
      const matches = negated ? !inner : inner
      return { matches, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() } as unknown as MediaQueryList
    })
    routeState.query = {}
    routeState.replace.mockReset()

    listKeys.mockReset()
    updateKey.mockReset()
    vi.mocked(keysAPI.create).mockReset()
    getPublicSettings.mockReset()
    getDashboardApiKeysUsage.mockReset()
    getAvailableGroups.mockReset()
    getUserGroupRates.mockReset()
    showError.mockReset()
    showSuccess.mockReset()
    copyToClipboard.mockReset()
    isCurrentStep.mockReset()
    nextStep.mockReset()

    listKeys.mockResolvedValue({
      items: [createApiKey()],
      total: 1,
      page: 1,
      page_size: 20,
      pages: 1,
    })
    getPublicSettings.mockResolvedValue({})
    getDashboardApiKeysUsage.mockResolvedValue({ stats: {} })
    getAvailableGroups.mockResolvedValue([])
    getUserGroupRates.mockResolvedValue({})
    isCurrentStep.mockReturnValue(false)
  })

  it.each([
    { initialStatus: 'quota_exhausted', status: 'active', formStatus: 'active' },
    { initialStatus: 'inactive', status: 'inactive', formStatus: 'inactive' },
    { initialStatus: 'active', status: 'active', formStatus: 'inactive' },
  ] as const)('syncs quota reset from $initialStatus to $status with form status $formStatus', async ({ initialStatus, status, formStatus }) => {
    const key: ApiKey = {
      ...createApiKey(), group_id: 1, quota: 10, quota_used: 10,
      status: initialStatus,
    }
    listKeys.mockResolvedValueOnce({ items: [key], total: 1, page: 1, page_size: 20, pages: 1 })
    updateKey.mockResolvedValue({ ...key, status, quota_used: 0 })
    const wrapper = await mountView()
    await wrapper.get('[data-test="row-edit"]').trigger('click')
    await wrapper.get('[data-tour="key-form-name"]').setValue('Unsaved name')
    const statusSelect = wrapper.findAllComponents({ name: 'Select' })
      .find((select) => select.props('options').length === 2 &&
        select.props('options')[0].value === 'active')!
    statusSelect.vm.$emit('update:modelValue', 'inactive')
    await wrapper.get('button[title="keys.resetQuotaUsed"]').trigger('click')
    const confirmation = wrapper.findAllComponents({ name: 'ConfirmDialog' })
      .find((dialog) => dialog.props('title') === 'keys.resetQuotaTitle')!
    confirmation.vm.$emit('confirm')
    await flushPromises()

    expect(updateKey).toHaveBeenNthCalledWith(1, key.id, { reset_quota: true })
    expect(wrapper.findComponent({ name: 'DataTable' }).props('data')[0])
      .toMatchObject({ status, quota_used: 0 })
    expect(statusSelect.props('modelValue')).toBe(formStatus)
    expect((wrapper.get('[data-tour="key-form-name"]').element as HTMLInputElement).value)
      .toBe('Unsaved name')

    await wrapper.get('#key-form').trigger('submit')
    await flushPromises()
    expect(updateKey).toHaveBeenNthCalledWith(2, key.id, expect.objectContaining({ name: 'Unsaved name', status: formStatus }))
    wrapper.unmount()
  })

  it('uses the default API key columns with low-frequency columns hidden', async () => {
    const wrapper = await mountView()

    // Round 14 (the owner: "API keys: remove the key from the name column, simplify the key column"): the name cell is
    // the name alone, and the key's own column (one chip that copies) is shown by default again.
    expect(visibleColumnKeys(wrapper)).toEqual([
      'name',
      'key',
      'group',
      'current_concurrency',
      'usage',
      'expires_at',
      'status',
      'created_at',
      'actions',
    ])
    expect(visibleColumnKeys(wrapper)).not.toContain('rate_limit')
    expect(visibleColumnKeys(wrapper)).not.toContain('last_used_at')
    expect(visibleColumnKeys(wrapper)).not.toContain('last_used_ip')
    expect(visibleColumnKeys(wrapper)).not.toContain('id')
  })

  it('opens bulk editing with only selected visible keys', async () => {
    const wrapper = await mountView()
    const table = wrapper.findComponent({ name: 'DataTable' })
    expect(table.props('selectable')).toBe(true)
    table.vm.$emit('update:selectedKeys', [1, 99])
    await nextTick()
    await wrapper.get('[data-test="bulk-edit-keys"]').trigger('click')
    const modal = wrapper.findComponent({ name: 'BulkEditKeysModal' })
    expect(modal.props('show')).toBe(true)
    expect(modal.props('selectedKeys').map((key: ApiKey) => key.id)).toEqual([1])
    wrapper.unmount()
  })

  it.each(['filter', 'page size', 'sort'])('clears selection on %s changes', async (change) => {
    const wrapper = await mountView()
    const table = wrapper.findComponent({ name: 'DataTable' })
    table.vm.$emit('update:selectedKeys', [1])
    await nextTick()
    if (change === 'filter') {
      await search(wrapper, 'x')
    } else if (change === 'page size') {
      await wrapper.get('[data-test="page-size-50"]').trigger('click')
    } else {
      table.vm.$emit('sort', 'created_at', 'asc')
    }
    await flushPromises()
    expect(table.props('selectedKeys')).toEqual([])
    expect(wrapper.find('[data-test="bulk-edit-keys"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('removes successful keys from the selection and refreshes the table', async () => {
    listKeys.mockResolvedValue({
      items: [createApiKey(), { ...createApiKey(), id: 2, name: 'Second' }],
      total: 2, pages: 1
    })
    const wrapper = await mountView()
    const table = wrapper.findComponent({ name: 'DataTable' })
    table.vm.$emit('update:selectedKeys', [1, 2])
    await nextTick()
    await wrapper.get('[data-test="bulk-edit-keys"]').trigger('click')
    wrapper.findComponent({ name: 'BulkEditKeysModal' }).vm.$emit('updated', [1])
    await flushPromises()
    expect(listKeys).toHaveBeenCalledTimes(2)
    expect(table.props('selectedKeys')).toEqual([2])
    wrapper.unmount()
  })

  it('drops keys that are no longer visible after a refresh', async () => {
    const wrapper = await mountView()
    const table = wrapper.findComponent({ name: 'DataTable' })
    table.vm.$emit('update:selectedKeys', [1])
    await nextTick()
    listKeys.mockResolvedValue({ items: [], total: 0, pages: 0 })
    await wrapper.get('button[title="Refresh"]').trigger('click')
    await flushPromises()
    expect(table.props('selectedKeys')).toEqual([])
    wrapper.unmount()
  })

  // Round 20 (p2 §3.5): a refresh re-renders only what changed. A row whose record is unchanged keeps its object (the
  // table skips a row whose props are the same), and the page keeps its array when nothing changed.
  it('keeps unchanged records across a refresh and takes the changed ones', async () => {
    const page = () => ({ items: [createApiKey(), { ...createApiKey(), id: 2, name: 'Second' }], total: 2, pages: 1 })
    listKeys.mockResolvedValue(page())
    const wrapper = await mountView()
    const table = wrapper.findComponent({ name: 'DataTable' })
    const first = table.props('data') as ApiKey[]
    const selected = table.props('selectedKeys')

    listKeys.mockResolvedValue(page())
    await wrapper.get('button[title="Refresh"]').trigger('click')
    await flushPromises()
    expect(table.props('data')).toBe(first)
    expect(table.props('selectedKeys')).toBe(selected)

    const changed = page()
    changed.items[1] = { ...changed.items[1], name: 'Renamed' }
    listKeys.mockResolvedValue(changed)
    await wrapper.get('button[title="Refresh"]').trigger('click')
    await flushPromises()
    const next = table.props('data') as ApiKey[]
    expect(next).not.toBe(first)
    expect(next[0]).toBe(first[0])
    expect(next[1]).not.toBe(first[1])
    expect(next[1].name).toBe('Renamed')
    expect(wrapper.text()).toContain('Renamed')
    wrapper.unmount()
  })

  it('updates each key\'s usage figures where they changed and drops the figures of keys that left', async () => {
    listKeys.mockResolvedValue({ items: [createApiKey(), { ...createApiKey(), id: 2, name: 'Second' }], total: 2, pages: 1 })
    getDashboardApiKeysUsage.mockResolvedValue({ stats: {
      1: { api_key_id: 1, today_actual_cost: 1, total_actual_cost: 10 },
      2: { api_key_id: 2, today_actual_cost: 2, total_actual_cost: 20 },
    } })
    usageRenders.clear()
    const wrapper = await mountView()
    const usage = () => wrapper.findAll('[data-test="key-usage"]').map((cell) => cell.text().replace(/\s+/g, ' '))
    expect(usage()).toEqual(['keys.today$1.0000keys.total$10.0000', 'keys.today$2.0000keys.total$20.0000'])

    getDashboardApiKeysUsage.mockResolvedValue({ stats: {
      1: { api_key_id: 1, today_actual_cost: 1, total_actual_cost: 10 },
      2: { api_key_id: 2, today_actual_cost: 3, total_actual_cost: 21 },
    } })
    const rendersBefore = new Map(usageRenders)
    await wrapper.get('button[title="Refresh"]').trigger('click')
    await flushPromises()
    expect(usage()).toEqual(['keys.today$1.0000keys.total$10.0000', 'keys.today$3.0000keys.total$21.0000'])
    // Only key 2's cell rendered again (review #14: replacing the whole figures map re-renders every row's cell).
    expect(usageRenders.get(1)).toBe(rendersBefore.get(1))
    expect(usageRenders.get(2)).toBeGreaterThan(rendersBefore.get(2)!)

    getDashboardApiKeysUsage.mockResolvedValue({ stats: { 2: { api_key_id: 2, today_actual_cost: 3, total_actual_cost: 21 } } })
    await wrapper.get('button[title="Refresh"]').trigger('click')
    await flushPromises()
    expect(usage()).toEqual(['keys.today$0.0000keys.total$0.0000', 'keys.today$3.0000keys.total$21.0000'])
    wrapper.unmount()
  })

  it('shows a hidden column when toggled and persists the preference', async () => {
    const wrapper = await mountView()

    await wrapper.get('button[title="Column Settings"]').trigger('click')
    await getButtonByText(wrapper, 'Rate Limit').trigger('click')
    await nextTick()

    expect(visibleColumnKeys(wrapper)).toContain('rate_limit')
    expect(localStorage.getItem('api-key-hidden-columns')).toBe(
      JSON.stringify(['id', 'peak', 'quota', 'last_used_at', 'last_used_ip'])
    )
    expect(localStorage.getItem('api-key-column-settings-version')).toBe('6')
  })

  it('shows the API key ID column when toggled', async () => {
    const wrapper = await mountView()

    await wrapper.get('button[title="Column Settings"]').trigger('click')
    await getButtonByText(wrapper, 'ID').trigger('click')
    await nextTick()

    expect(visibleColumnKeys(wrapper)).toContain('id')
    expect(wrapper.get('[data-test="key-id"]').text()).toBe('#1')
    expect(visibleColumnMeta(wrapper).find((column) => column.key === 'id')?.sortable).toBe(true)
  })

  it('shows the last used IP column when toggled', async () => {
    listKeys.mockResolvedValueOnce({
      items: [{ ...createApiKey(), last_used_ip: '203.0.113.10' }],
      total: 1,
      page: 1,
      page_size: 20,
      pages: 1,
    })
    const wrapper = await mountView()

    await wrapper.get('button[title="Column Settings"]').trigger('click')
    await getButtonByText(wrapper, 'Last Used IP').trigger('click')
    await nextTick()

    expect(visibleColumnKeys(wrapper)).toContain('last_used_ip')
    expect(wrapper.get('[data-test="last-used-ip"]').text()).toBe('203.0.113.10')
  })

  it('restores column preferences from localStorage on mount', async () => {
    localStorage.setItem('api-key-hidden-columns', JSON.stringify(['group', 'created_at']))
    localStorage.setItem('api-key-column-settings-version', '1')

    const wrapper = await mountView()

    // versions 2–4 hide the IP, the ID and (batch 4) the key; version 5 (round 14) brings the key back
    expect(visibleColumnKeys(wrapper)).toEqual([
      'name',
      'key',
      'current_concurrency',
      'usage',
      'rate_limit',
      'expires_at',
      'status',
      'last_used_at',
      'actions',
    ])
    // version 6 (round 18): the peak window and the key quota, new optional columns, start hidden
    expect(localStorage.getItem('api-key-hidden-columns')).toBe(
      JSON.stringify(['group', 'created_at', 'last_used_ip', 'id', 'peak', 'quota'])
    )
    expect(localStorage.getItem('api-key-column-settings-version')).toBe('6')
  })

  // Round 14: everyone whose key column was hidden by batch 4's default (version 4) sees it once more on upgrade
  it('brings the key column back once for a version-4 preference', async () => {
    localStorage.setItem('api-key-hidden-columns', JSON.stringify(['id', 'key', 'rate_limit', 'last_used_at', 'last_used_ip']))
    localStorage.setItem('api-key-column-settings-version', '4')

    const wrapper = await mountView()

    expect(visibleColumnKeys(wrapper)).toContain('key')
    expect(localStorage.getItem('api-key-hidden-columns')).toBe(
      JSON.stringify(['id', 'rate_limit', 'last_used_at', 'last_used_ip', 'peak', 'quota'])
    )
    expect(localStorage.getItem('api-key-column-settings-version')).toBe('6')
    wrapper.unmount()
  })

  // ... and the column can still be hidden: a version-5 preference that hides it is kept
  it('keeps the key column hidden when a current preference hides it', async () => {
    localStorage.setItem('api-key-hidden-columns', JSON.stringify(['id', 'key']))
    localStorage.setItem('api-key-column-settings-version', '6')

    const wrapper = await mountView()

    expect(visibleColumnKeys(wrapper)).not.toContain('key')
    expect(localStorage.getItem('api-key-hidden-columns')).toBe(JSON.stringify(['id', 'key']))
    wrapper.unmount()
  })

  // Round 18 (G1): the group's peak window and the key's quota left the group and usage cells for optional columns of
  // their own. A version-5 preference keeps every column it showed (the group is its capsule, the usage today over 30
  // days); the two new columns start hidden; nothing else is reset.
  it('migrates a version-5 preference: what was shown stays shown, the new peak and quota columns start hidden', async () => {
    localStorage.setItem('api-key-hidden-columns', JSON.stringify(['id', 'last_used_ip']))
    localStorage.setItem('api-key-column-settings-version', '5')

    const wrapper = await mountView()

    expect(visibleColumnKeys(wrapper)).toEqual([
      'name', 'key', 'group', 'current_concurrency', 'usage', 'rate_limit', 'expires_at', 'status', 'last_used_at', 'created_at', 'actions'
    ])
    expect(localStorage.getItem('api-key-hidden-columns')).toBe(JSON.stringify(['id', 'last_used_ip', 'peak', 'quota']))
    expect(localStorage.getItem('api-key-column-settings-version')).toBe('6')
    wrapper.unmount()
  })

  // Round 18 (the owner's decision 9): 名称 | API 密钥 | 分组 | 并发 | 用量 | 过期时间 | 状态 | 创建时间 | 操作 by default
  it('shows the default columns in order, figures right-aligned and no column taking the spare width', async () => {
    const wrapper = await mountView()
    expect(visibleColumnKeys(wrapper)).toEqual([
      'name', 'key', 'group', 'current_concurrency', 'usage', 'expires_at', 'status', 'created_at', 'actions'
    ])
    const meta = visibleColumnMeta(wrapper) as Array<{ key: string; align?: string; flex?: boolean; wrap?: number }>
    expect(meta.find((c) => c.key === 'current_concurrency')?.align).toBe('right')
    expect(meta.find((c) => c.key === 'usage')?.align).toBe('right')
    expect(meta.filter((c) => c.key !== 'actions').some((c) => c.flex)).toBe(false)
    expect(meta.find((c) => c.key === 'name')?.wrap).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('does not include always-visible columns in the toggleable menu', async () => {
    const wrapper = await mountView()

    await wrapper.get('button[title="Column Settings"]').trigger('click')
    await nextTick()

    const columnMenuText = wrapper.text()
    expect(columnMenuText).toContain('API Key')
    expect(columnMenuText).toContain('ID')
    expect(columnMenuText).toContain('Current Concurrency')
    expect(columnMenuText).toContain('Rate Limit')
    expect(columnMenuText).toContain('Last Used IP')
    expect(columnMenuText).not.toContain('Name')
    expect(columnMenuText).not.toContain('Actions')
  })

  it('renders the current concurrency value', async () => {
    const wrapper = await mountView()

    expect(wrapper.get('[data-test="current-concurrency"]').text()).toBe('3')
  })

  it('marks current concurrency as sortable', async () => {
    const wrapper = await mountView()

    const currentConcurrencyColumn = visibleColumnMeta(wrapper).find(
      (column) => column.key === 'current_concurrency'
    )
    expect(currentConcurrencyColumn?.sortable).toBe(true)
  })

  it.each([
    { key: 'current_concurrency', order: 'asc' },
    { key: 'group', order: 'asc' },
    { key: 'group', order: 'desc' },
  ] as const)('keeps filters and resets pagination and selection when sorting $key $order', async ({ key, order }) => {
    getAvailableGroups.mockResolvedValue([{ id: 42, name: 'OpenAI' }])
    const wrapper = await mountView()

    await wrapper.get('[data-test="page-size-50"]').trigger('click')
    await flushPromises()

    await search(wrapper, 'target')

    const selects = wrapper.findAllComponents({ name: 'Select' })
    await selects[0].vm.$emit('update:modelValue', 42)
    await flushPromises()
    await selects[1].vm.$emit('update:modelValue', 'active')
    await flushPromises()

    await wrapper.get('[data-test="page-2"]').trigger('click')
    await flushPromises()
    const table = wrapper.findComponent({ name: 'DataTable' })
    table.vm.$emit('update:selectedKeys', [1])
    await nextTick()
    expect(table.props('selectedKeys')).toEqual([1])
    expect(visibleColumnMeta(wrapper).find((column) => column.key === key)?.sortable).toBe(true)
    listKeys.mockClear()

    table.vm.$emit('sort', key, order)
    await flushPromises()

    expect(table.props('selectedKeys')).toEqual([])
    expect(listKeys).toHaveBeenLastCalledWith(
      1,
      50,
      {
        search: 'target',
        status: 'active',
        group_id: 42,
        sort_by: key,
        sort_order: order,
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  })

  // Batch 4: the dashboard's "create key" lands with ?create=1; the form opens and the address drops the flag.
  it('opens the create form from the dashboard link and drops the flag', async () => {
    routeState.query = { create: '1' }
    const wrapper = await mountView()
    expect(wrapper.find('#key-form').exists()).toBe(true)
    expect(routeState.replace).toHaveBeenCalledWith({ query: {} })
    wrapper.unmount()
  })

  // Round 14 (the owner: "simplify the key column"): the key column is one chip — a button holding the masked key in the
  // code face and a copy mark; a click anywhere on it copies, and it says so in place (green, a tick, its label), with
  // no toast. The name cell no longer carries the key or a copy button.
  it('copies from the key chip and marks it as copied in place', async () => {
    copyToClipboard.mockResolvedValue(true)
    const wrapper = await mountView()
    const chip = wrapper.get('[data-test="key-copy"]')
    expect(chip.element.tagName).toBe('BUTTON')
    expect(chip.attributes('type')).toBe('button')
    expect(chip.classes()).toEqual(['kd-key'])
    expect(chip.get('code.kd-key__v').text()).toBe(keyMask('sk-test-key'))
    expect(chip.get('code.kd-key__v').text()).not.toBe('sk-test-key')
    expect(chip.get('.kd-key__i').text()).toBe('copy')
    expect(chip.attributes('aria-label')).toContain(keyMask('sk-test-key'))
    await chip.trigger('click')
    await flushPromises()
    expect(copyToClipboard).toHaveBeenCalledWith('sk-test-key')
    const copy = wrapper.get('[data-test="key-copy"]')
    expect(copy.classes()).toContain('is-done')
    expect(copy.get('.kd-key__i').text()).toBe('check')
    expect(copy.attributes('aria-label')).toBe(messages['keys.copied'] ?? 'keys.copied')
    // the masked value stays in place (the chip never changes width)
    expect(copy.get('code.kd-key__v').text()).toBe(keyMask('sk-test-key'))
    expect(showSuccess).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('keeps the key out of the name cell on desktop', async () => {
    const wrapper = await mountView()
    const name = wrapper.get('[data-test="key-name"]')
    expect(name.text()).toBe('test-key')
    expect(name.find('code').exists()).toBe(false)
    expect(name.find('[data-test="key-copy"]').exists()).toBe(false)
    expect(name.find('.kd-copy').exists()).toBe(false)
    expect(name.text()).not.toContain(keyMask('sk-test-key'))
    wrapper.unmount()
  })

  // Batch 4 (list page type): a row click opens the drawer on that key; a click on the row's controls does not.
  it('opens the drawer from a row, not from its controls', async () => {
    const wrapper = await mountView()
    const table = wrapper.findComponent({ name: 'DataTable' })
    table.vm.$emit('row-click', createApiKey())
    await nextTick()
    expect(wrapper.findComponent({ name: 'KeyDrawer' }).props('row')).toMatchObject({ id: 1 })
    wrapper.unmount()
  })

  // Batch 4: the chosen filters are chips on the bar; removing one reloads without it.
  it('shows the chosen filters as bar chips and removes them', async () => {
    const wrapper = await mountView()
    await wrapper.findAllComponents({ name: 'Select' })[1].vm.$emit('update:modelValue', 'inactive')
    await flushPromises()
    const chip = wrapper.findComponent({ name: 'UiChip' })
    expect(chip.props('value')).toBe('Inactive')
    listKeys.mockClear()
    chip.vm.$emit('remove')
    await flushPromises()
    expect(listKeys).toHaveBeenLastCalledWith(1, expect.any(Number), expect.not.objectContaining({ status: expect.anything() }), expect.anything())
    expect(wrapper.findComponent({ name: 'UiChip' }).exists()).toBe(false)
    wrapper.unmount()
  })

  // Batch 4: enabling, disabling and deleting moved into the row's "⋯".
  it('toggles a key from the row menu', async () => {
    const wrapper = await mountView()
    await rowMenu(wrapper, 'toggle')
    await flushPromises()
    expect(vi.mocked(keysAPI.toggleStatus)).toHaveBeenCalledWith(1, 'inactive')
    wrapper.unmount()
  })

  it('gives the table the sort it requests with, from the first load', async () => {
    const wrapper = await mountView()
    const table = wrapper.findComponent({ name: 'DataTable' })
    expect(table.props('sort')).toEqual({ key: 'created_at', order: 'desc' })

    table.vm.$emit('sort', 'status', 'asc')
    await flushPromises()

    expect(table.props('sort')).toEqual({ key: 'status', order: 'asc' })
    expect(listKeys).toHaveBeenLastCalledWith(1, expect.any(Number), expect.objectContaining({ sort_by: 'status', sort_order: 'asc' }), expect.anything())
  })

  describe('create provider selection', () => {
    const platforms = ['anthropic', 'openai', 'kimi', 'zhipu', 'deepseek', 'minimax', 'gemini', 'grok', 'antigravity', 'composite', 'opencode_go', 'typesafe']
    const availableGroups = platforms.map((platform, index) => ({
      id: index + 1,
      // Deliberately ambiguous names: classification must follow the platform.
      name: `Shared group ${index + 1}`,
      platform,
      rate_multiplier: 1,
      subscription_type: 'standard',
    }))
    const groupSelect = (wrapper: VueWrapper) => wrapper.findComponent('[data-tour="key-form-group"]')
    const optionIds = (wrapper: VueWrapper) => groupSelect(wrapper).props('options').map((option: { value: number }) => option.value)
    const chooseProvider = (wrapper: VueWrapper, value: string) => wrapper.get(`input[name="key-provider"][value="${value}"]`).setValue()
    const openCreate = async () => {
      const wrapper = await mountView()
      await wrapper.get('[data-tour="keys-create-btn"]').trigger('click')
      return wrapper
    }

    beforeEach(() => {
      getAvailableGroups.mockResolvedValue(availableGroups)
    })

    it('names the TTL options plainly and preserves a chosen TTL across group changes', async () => {
      listKeys.mockResolvedValueOnce({ items: [], total: 0, pages: 0, meta: { anthropic_cache_ttl_default: '1h' } })
      const wrapper = await openCreate()
      await groupSelect(wrapper).vm.$emit('update:modelValue', 1)
      const ttl = () => wrapper.findComponent('#key-form-cache-ttl')
      expect(ttl().props('modelValue')).toBe('inherit')
      expect(ttl().props('options').map((option: { label: string }) => option.label))
        .toEqual(['Follow global default', 'Do not override TTL', '5 minutes', '1 hour'])
      await ttl().vm.$emit('update:modelValue', '1h')
      await chooseProvider(wrapper, 'openai')
      await groupSelect(wrapper).vm.$emit('update:modelValue', 2)
      expect(wrapper.find('[data-test="anthropic-cache-ttl-field"]').exists()).toBe(false)
      await chooseProvider(wrapper, 'other')
      for (const groupId of [10, 11, 12]) {
        await groupSelect(wrapper).vm.$emit('update:modelValue', groupId)
        expect(ttl().props('modelValue')).toBe('1h')
      }
      await wrapper.get('[data-tour="key-form-name"]').setValue('Claude key')
      await wrapper.get('#key-form').trigger('submit')
      expect(vi.mocked(keysAPI.create).mock.calls[0][8]).toBe('1h')
    })

    it('keeps the persisted off preference when editing and sends only an explicit TTL change', async () => {
      const key = { ...createApiKey(), group_id: 1, group: availableGroups[0] as unknown as Group, anthropic_cache_ttl_mode: 'off' as const }
      listKeys.mockResolvedValue({ items: [key], total: 1, pages: 1 })
      updateKey.mockResolvedValue(key)
      const wrapper = await mountView()
      expect(wrapper.get('[data-test="key-name"] .ld-c__p').text()).toBe(key.name)
      await wrapper.get('[data-test="row-edit"]').trigger('click')
      const ttl = wrapper.findComponent('#key-form-cache-ttl')
      expect(ttl.props('modelValue')).toBe('off')
      await wrapper.get('#key-form').trigger('submit')
      expect(updateKey.mock.calls[0][1]).not.toHaveProperty('anthropic_cache_ttl_mode')
      await flushPromises()
      await wrapper.get('[data-test="row-edit"]').trigger('click')
      await wrapper.findComponent('#key-form-cache-ttl').vm.$emit('update:modelValue', '5m')
      await wrapper.get('#key-form').trigger('submit')
      expect(updateKey.mock.calls[1][1]).toHaveProperty('anthropic_cache_ttl_mode', '5m')
    })

    it('classifies all configured platforms and retains the complete table filter', async () => {
      const wrapper = await openCreate()
      expect(wrapper.findAll('input[name="key-provider"]')).toHaveLength(4)
      expect(optionIds(wrapper)).toEqual([1])
      await chooseProvider(wrapper, 'openai')
      expect(optionIds(wrapper)).toEqual([2])
      await chooseProvider(wrapper, 'domestic')
      expect(optionIds(wrapper)).toEqual([3, 4, 5, 6])
      await chooseProvider(wrapper, 'other')
      expect(optionIds(wrapper)).toEqual([7, 8, 9, 10, 11, 12])
      expect(wrapper.findAllComponents({ name: 'Select' })[0].props('options')).toHaveLength(14)
    })

    it('clears the previous group on provider change and submits only the newly selected group', async () => {
      const wrapper = await openCreate()
      await wrapper.get('[data-tour="key-form-name"]').setValue('My key')
      await groupSelect(wrapper).vm.$emit('update:modelValue', 1)
      await chooseProvider(wrapper, 'domestic')
      expect(groupSelect(wrapper).props('modelValue')).toBeNull()
      await wrapper.get('#key-form').trigger('submit')
      expect(keysAPI.create).not.toHaveBeenCalled()
      expect(showError).toHaveBeenCalledWith('keys.groupRequired')

      await groupSelect(wrapper).vm.$emit('update:modelValue', 5)
      vi.mocked(keysAPI.create).mockResolvedValue({ ...createApiKey(), group_id: 5 })
      await wrapper.get('#key-form').trigger('submit')
      await flushPromises()
      expect(keysAPI.create).toHaveBeenCalledOnce()
      expect(vi.mocked(keysAPI.create).mock.calls[0].slice(0, 2)).toEqual(['My key', 5])
    })

    it('defaults to a provider with available groups and disables empty categories', async () => {
      getAvailableGroups.mockResolvedValue([availableGroups[5]])
      const wrapper = await openCreate()
      expect(wrapper.get<HTMLInputElement>('input[value="domestic"]').element.checked).toBe(true)
      expect(wrapper.get<HTMLInputElement>('input[value="anthropic"]').element.disabled).toBe(true)
      expect(optionIds(wrapper)).toEqual([6])
    })

    it('shows the empty state when no groups are available', async () => {
      getAvailableGroups.mockResolvedValue([])
      const wrapper = await openCreate()
      expect(wrapper.get('[data-tour="key-form-provider"]').text()).toContain('common.noGroupsAvailable')
      expect(optionIds(wrapper)).toEqual([])
      expect(wrapper.findAll<HTMLInputElement>('input[name="key-provider"]').every((input) => input.element.disabled)).toBe(true)
    })

    it('selects an available provider when groups arrive after opening', async () => {
      let resolveGroups!: (value: typeof availableGroups) => void
      getAvailableGroups.mockReturnValue(new Promise((resolve) => { resolveGroups = resolve }))
      const wrapper = await openCreate()
      resolveGroups([availableGroups[1]])
      await flushPromises()
      expect(wrapper.get<HTMLInputElement>('input[value="openai"]').element.checked).toBe(true)
      expect(optionIds(wrapper)).toEqual([2])
    })

    it('puts every field of the key form on an explicit row (round 10: no inferred grid)', async () => {
      const wrapper = await openCreate()
      // Open every switch's block so its fields are in the form too.
      for (const sw of wrapper.findAll('#key-form button[role="switch"]')) await sw.trigger('click')
      await nextTick()
      const form = wrapper.get('#key-form').element
      const labels = [...form.querySelectorAll('.input-label')].filter((el) => el.tagName !== 'LEGEND')
      expect(labels.length).toBeGreaterThanOrEqual(9)
      for (const label of labels) {
        const row = label.parentElement!
        expect(row.classList.contains('fd-row'), label.textContent!).toBe(true)
        expect(row.firstElementChild).toBe(label)
      }
      const switchRows = [...form.querySelectorAll('.fd-row--switch')]
      expect(switchRows.map((row) => row.querySelector('.input-label')!.textContent!.trim())).toEqual([
        'keys.customKeyLabel', 'keys.ipRestriction', 'keys.rateLimitSection', 'keys.expiration',
      ])
      for (const row of switchRows) expect(row.children[1].getAttribute('role')).toBe('switch')
      // The loose blocks of the control column (custom key, presets, a hint) say so.
      expect(form.querySelectorAll('.fd-indent').length).toBeGreaterThanOrEqual(3)
    })

    it('uses a wide dialog whose group dropdown matches the field width', async () => {
      const wrapper = await openCreate()
      const dialog = wrapper.findAllComponents({ name: 'BaseDialog' }).find((item) => item.props('title') === messages['keys.createKey'])
      expect(dialog?.props('width')).toBe('wide')
      expect(groupSelect(wrapper).props('matchTriggerWidth')).toBe(true)
    })

    it('marks exclusive groups only when the badge is shown to users', async () => {
      getAvailableGroups.mockResolvedValue([
        { ...availableGroups[1], id: 21, is_exclusive: true, show_exclusive_badge: true },
        { ...availableGroups[1], id: 22, is_exclusive: true, show_exclusive_badge: false },
        { ...availableGroups[1], id: 23, is_exclusive: false, show_exclusive_badge: true },
      ])
      const wrapper = await openCreate()
      const exclusiveById = Object.fromEntries(
        groupSelect(wrapper).props('options').map((option: { value: number; exclusive: boolean }) => [option.value, option.exclusive])
      )
      expect(exclusiveById).toEqual({ 21: true, 22: false, 23: false })

      const items = groupSelect(wrapper).findAllComponents({ name: 'GroupOptionItem' })
      expect(items.map((item) => item.props('exclusive'))).toEqual([true, false, false])
      expect(items.every((item) => item.props('compactDescription') === true)).toBe(true)

      const selectedTags = () => groupSelect(wrapper).get('[data-test="select-selected"]').findAll('[data-test="exclusive-group-tag"]')
      await groupSelect(wrapper).vm.$emit('update:modelValue', 21)
      expect(selectedTags()).toHaveLength(1)
      await groupSelect(wrapper).vm.$emit('update:modelValue', 22)
      expect(selectedTags()).toHaveLength(0)
    })

    it('marks exclusive groups in the row group switcher', async () => {
      getAvailableGroups.mockResolvedValue([
        { ...availableGroups[1], id: 21, is_exclusive: true, show_exclusive_badge: true },
        { ...availableGroups[1], id: 22, is_exclusive: true, show_exclusive_badge: false },
      ])
      const wrapper = await mountView()
      await wrapper.get('[data-test="key-group-cell"] button').trigger('click')
      const items = wrapper.findAllComponents({ name: 'GroupOptionItem' })
      expect(items.map((item) => item.props('exclusive'))).toEqual([true, false])
    })

    it('resets provider and group when reopening create, and preserves edit options', async () => {
      const wrapper = await openCreate()
      await chooseProvider(wrapper, 'domestic')
      await groupSelect(wrapper).vm.$emit('update:modelValue', 5)
      await wrapper.get('[data-test="close-dialog"]').trigger('click')
      await wrapper.get('[data-tour="keys-create-btn"]').trigger('click')
      expect(optionIds(wrapper)).toEqual([1])
      expect(groupSelect(wrapper).props('modelValue')).toBeNull()
      await wrapper.get('[data-test="close-dialog"]').trigger('click')
      await wrapper.get('[data-test="row-edit"]').trigger('click')
      expect(wrapper.find('[data-tour="key-form-provider"]').exists()).toBe(false)
      expect(optionIds(wrapper)).toHaveLength(12)
    })
  })

  describe('CC Switch import', () => {
    let openSpy: ReturnType<typeof vi.spyOn> | null = null

    afterEach(() => {
      openSpy?.mockRestore()
      openSpy = null
    })

    it('opens the import panel first and imports the values the user confirmed', async () => {
      const open = vi.spyOn(window, 'open').mockImplementation(() => null)
      openSpy = open
      getPublicSettings.mockResolvedValue({ api_base_url: 'https://api.example.com', site_name: 'XY2API' })
      listKeys.mockResolvedValueOnce({
        items: [{
          ...createApiKey(),
          group_id: 1,
          group: { id: 1, name: 'codex', platform: 'openai' } as unknown as ApiKey['group'],
        }],
        total: 1,
        page: 1,
        page_size: 20,
        pages: 1,
      })
      const wrapper = await mountView()

      await rowMenu(wrapper, 'ccs')
      expect(open).not.toHaveBeenCalled()
      expect((wrapper.get('[data-test="ccs-name"]').element as HTMLInputElement).value).toBe('XY2API · test-key')

      await wrapper.get('[data-test="ccs-name"]').setValue('Work laptop')
      await wrapper.get('[data-test="ccs-model"]').setValue('gpt-6.1-sol')
      await wrapper.get('[data-test="ccs-import-confirm"]').trigger('click')

      expect(open).toHaveBeenCalledTimes(1)
      const [deeplink, target] = open.mock.calls[0]
      expect(target).toBe('_self')
      const params = new URL(String(deeplink)).searchParams
      expect(params.get('app')).toBe('codex')
      expect(params.get('name')).toBe('Work laptop')
      expect(params.get('model')).toBe('gpt-6.1-sol')
      expect(params.get('endpoint')).toBe('https://api.example.com')
      expect(params.get('apiKey')).toBe('sk-test-key')
      expect(wrapper.find('[data-test="ccs-name"]').exists()).toBe(false)
      wrapper.unmount()
    })

    it('opens CC Switch once even if Import fires again while the panel fades out', async () => {
      const open = vi.spyOn(window, 'open').mockImplementation(() => null)
      openSpy = open
      const wrapper = await mountView()
      const panel = () => wrapper.findComponent(CcSwitchImportDialog)
      const options: CcSwitchImportOptions = {
        clientType: 'claude',
        providerName: 'XY2API',
        endpoint: 'https://api.example.com',
      }

      await rowMenu(wrapper, 'ccs')
      await wrapper.get('[data-test="ccs-import-confirm"]').trigger('click')
      // A second click that lands during the fade-out.
      panel().vm.$emit('import', options)
      await nextTick()
      expect(open).toHaveBeenCalledTimes(1)

      await rowMenu(wrapper, 'ccs')
      await getButtonByText(wrapper, 'common.cancel').trigger('click')
      // A click right after cancelling (or Esc).
      panel().vm.$emit('import', options)
      await nextTick()
      expect(open).toHaveBeenCalledTimes(1)
      wrapper.unmount()
    })

    it('does not open CC Switch when the panel is cancelled', async () => {
      const open = vi.spyOn(window, 'open').mockImplementation(() => null)
      openSpy = open
      const wrapper = await mountView()

      await rowMenu(wrapper, 'ccs')
      await getButtonByText(wrapper, 'common.cancel').trigger('click')

      expect(open).not.toHaveBeenCalled()
      expect(wrapper.find('[data-test="ccs-name"]').exists()).toBe(false)
      wrapper.unmount()
    })
  })
})
