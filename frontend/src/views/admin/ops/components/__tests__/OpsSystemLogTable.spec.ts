import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import OpsSystemLogTable from '../OpsSystemLogTable.vue'
import LogRetentionSelect from '../LogRetentionSelect.vue'
import enLocale from '@/i18n/locales/en'
import zhLocale from '@/i18n/locales/zh'

const mockListSystemLogs = vi.fn()
const mockCleanupSystemLogs = vi.fn()
const mockGetSystemLogSinkHealth = vi.fn()
const mockGetRuntimeLogConfig = vi.fn()
const mockUpdateRuntimeLogConfig = vi.fn()
const mockShowError = vi.fn()

vi.mock('@/api/admin/ops', () => ({
  opsAPI: {
    listSystemLogs: (...args: any[]) => mockListSystemLogs(...args),
    cleanupSystemLogs: (...args: any[]) => mockCleanupSystemLogs(...args),
    getSystemLogSinkHealth: (...args: any[]) => mockGetSystemLogSinkHealth(...args),
    getRuntimeLogConfig: (...args: any[]) => mockGetRuntimeLogConfig(...args),
    updateRuntimeLogConfig: (...args: any[]) => mockUpdateRuntimeLogConfig(...args),
  },
}))

vi.mock('@/stores', () => ({
  useAppStore: () => ({
    showError: (...args: any[]) => mockShowError(...args),
    showSuccess: vi.fn(),
  }),
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key }),
  }
})

const SelectStub = defineComponent({
  name: 'SelectControlStub',
  props: {
    modelValue: {
      type: [String, Number],
      default: '',
    },
  },
  emits: ['update:modelValue'],
  template: '<div class="select-stub" />',
})

const PaginationStub = defineComponent({
  name: 'PaginationStub',
  template: '<div class="pagination-stub" />',
})


// The table loads its first page when it nears the viewport; here it is always in view.
class InViewObserver {
  constructor(private cb: IntersectionObserverCallback) {}
  observe(el: Element) { this.cb([{ isIntersecting: true, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver) }
  disconnect() {}
  unobserve() {}
}
globalThis.IntersectionObserver = InViewObserver as unknown as typeof IntersectionObserver

const mountOptions = { global: { stubs: { Select: SelectStub, Pagination: PaginationStub, teleport: true } } }

/** Opens the drawer on its filter or configuration tab (the old card showed both in place). */
async function openDrawer(wrapper: ReturnType<typeof mount>, tab: 'filter' | 'config') {
  await wrapper.get('[data-od-id="ops-system-logs-filter"]').trigger('click')
  await flushPromises()
  if (tab === 'config') {
    const option = wrapper.findAll('button').find((b) => b.text() === 'admin.ops.systemLogs.runtimeConfig')
    await option!.trigger('click')
    await flushPromises()
  }
}

const runtimeConfig = {
  level: 'info',
  persist_access_logs: false,
  enable_sampling: false,
  sampling_initial: 100,
  sampling_thereafter: 100,
  caller: true,
  stacktrace_level: 'error',
  retention_days: 30,
  request_retention_days: 90,
}

const sinkHealth = {
  queue_depth: 0,
  queue_capacity: 5000,
  dropped_count: 0,
  write_failed_count: 0,
  written_count: 1,
  avg_write_delay_ms: 0,
}

describe('OpsSystemLogTable host support', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mockListSystemLogs.mockResolvedValue({
      items: [
        {
          id: 1,
          created_at: '2026-07-14T00:10:01Z',
          host: 'api-node-1',
          level: 'warn',
          component: 'app',
          message: 'request failed',
        },
      ],
      total: 1,
      page: 1,
      page_size: 20,
    })
    mockCleanupSystemLogs.mockResolvedValue({ deleted: 1 })
    mockGetSystemLogSinkHealth.mockResolvedValue(sinkHealth)
    mockGetRuntimeLogConfig.mockResolvedValue(runtimeConfig)
    mockUpdateRuntimeLogConfig.mockImplementation(async config => config)
  })

  it('renders the host and sends it with list and cleanup filters', async () => {
    const wrapper = mount(OpsSystemLogTable, mountOptions)
    await flushPromises()

    expect(wrapper.text()).toContain('api-node-1')
    await openDrawer(wrapper, 'filter')

    const hostLabel = wrapper.findAll('label').find((label) => label.text().includes('admin.ops.systemLogs.host'))
    expect(hostLabel).toBeDefined()
    await hostLabel!.find('input').setValue(' api-node-2 ')

    const searchButton = wrapper.findAll('button').find((button) => button.text() === 'admin.ops.systemLogs.search')
    expect(searchButton).toBeDefined()
    await searchButton!.trigger('click')
    await flushPromises()

    expect(mockListSystemLogs).toHaveBeenLastCalledWith(expect.objectContaining({ host: 'api-node-2' }))

    const cleanupButton = wrapper.findAll('button').find((button) => button.text() === 'admin.ops.systemLogs.cleanCurrentFilters')
    expect(cleanupButton).toBeDefined()
    await cleanupButton!.trigger('click')
    await flushPromises()

    expect(mockCleanupSystemLogs).toHaveBeenCalledWith(expect.objectContaining({ host: 'api-node-2' }))
  })

  it('keeps database access-log persistence opt-in', async () => {
    const wrapper = mount(OpsSystemLogTable, mountOptions)
    await flushPromises()
    await openDrawer(wrapper, 'config')

    const label = wrapper.findAll('label').find((item) => item.text().includes('admin.ops.systemLogs.persistAccessLogs'))
    expect(label).toBeDefined()
    expect((label!.find('input').element as HTMLInputElement).checked).toBe(false)
  })

  it.each([
    ['zh', zhLocale],
    ['en', enLocale],
  ])('defines the Host translation for %s', (_name, locale) => {
    expect(locale.admin.ops.systemLogs.host).toBe('Host')
  })
})


describe('rolling log retention settings', () => {
  const mountTable = async () => {
    const wrapper = mount(OpsSystemLogTable, mountOptions)
    await flushPromises()
    await openDrawer(wrapper, 'config')
    return wrapper
  }
  const saveButton = (wrapper: Awaited<ReturnType<typeof mountTable>>) => wrapper.findAll('button').find(button => button.text() === 'admin.ops.systemLogs.saveAndApply')!

  beforeEach(() => {
    vi.clearAllMocks()
    mockListSystemLogs.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20 })
    mockGetSystemLogSinkHealth.mockResolvedValue(sinkHealth)
    mockGetRuntimeLogConfig.mockResolvedValue(runtimeConfig)
    mockUpdateRuntimeLogConfig.mockImplementation(async config => config)
  })

  it('loads and saves separate operations and request retention windows', async () => {
    const wrapper = await mountTable()
    const fields = wrapper.findAllComponents(LogRetentionSelect)
    expect(fields.map(field => field.props('modelValue'))).toEqual([30, 90])
    fields[0]!.vm.$emit('update:modelValue', 7)
    fields[1]!.vm.$emit('update:modelValue', 180)
    await saveButton(wrapper).trigger('click')
    await flushPromises()
    expect(mockUpdateRuntimeLogConfig).toHaveBeenCalledWith(expect.objectContaining({ retention_days: 7, request_retention_days: 180 }))
    wrapper.unmount()
  })

  it('supports forever and rejects fractional or empty custom days', async () => {
    const wrapper = await mountTable()
    const requestField = wrapper.findAllComponents(LogRetentionSelect)[1]!
    requestField.vm.$emit('update:modelValue', 0)
    await saveButton(wrapper).trigger('click')
    await flushPromises()
    expect(mockUpdateRuntimeLogConfig).toHaveBeenCalledWith(expect.objectContaining({ request_retention_days: 0 }))
    mockUpdateRuntimeLogConfig.mockClear()
    for (const value of [1.5, Number.NaN, -1, 3651]) {
      wrapper.findAllComponents(LogRetentionSelect)[1]!.vm.$emit('update:modelValue', value)
      await saveButton(wrapper).trigger('click')
    }
    expect(mockUpdateRuntimeLogConfig).not.toHaveBeenCalled()
    expect(mockShowError).toHaveBeenCalledWith('admin.ops.systemLogs.retentionDaysInvalid')
    wrapper.unmount()
  })

  it('does not overwrite saved retention with defaults after a load failure', async () => {
    mockGetRuntimeLogConfig.mockRejectedValue(new Error('unavailable'))
    const wrapper = await mountTable()
    expect(saveButton(wrapper).attributes('disabled')).toBeDefined()
    await saveButton(wrapper).trigger('click')
    expect(mockUpdateRuntimeLogConfig).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

/*
 * Review item 1: "clean up current filters" must delete the rows the list shows, inside the list's own window. The
 * fake server below applies the backend's rules: the list resolves its window from start/end (or time_range), and
 * cleanup applies only the fields it is sent, so a cleanup without times matches every day.
 */
describe('system log cleanup shares the list snapshot', () => {
  const NOW = Date.parse('2026-11-29T12:00:00Z')
  type Row = { id: number; created_at: string; level: string; host: string; component: string; message: string }
  let rows: Row[]

  const inWindow = (row: Row, q: Record<string, any>) => {
    const at = Date.parse(row.created_at)
    if (q.start_time && at < Date.parse(q.start_time)) return false
    if (q.end_time && at >= Date.parse(q.end_time)) return false
    for (const k of ['level', 'host', 'component'] as const) if (q[k] && row[k] !== q[k]) return false
    return true
  }
  const serverList = (q: Record<string, any>) => {
    const query = { ...q }
    if (!query.start_time && !query.end_time) {
      const span = { '1h': 3600_000, '24h': 86400_000 }[query.time_range as '1h' | '24h'] ?? 3600_000
      query.start_time = new Date(NOW - span).toISOString()
      query.end_time = new Date(NOW).toISOString()
    }
    const items = rows.filter((r) => inWindow(r, query))
    return { items, total: items.length, page: 1, page_size: 20 }
  }

  const button = (w: ReturnType<typeof mount>, text: string) => w.findAll('button').find((b) => b.text() === text)!
  const levelSelect = (w: ReturnType<typeof mount>) =>
    w.findAll('label').find((l) => l.text().includes('admin.ops.systemLogs.level'))!.findComponent(SelectStub)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    rows = [
      { id: 1, created_at: new Date(NOW - 5 * 60_000).toISOString(), level: 'warn', host: 'h1', component: 'app', message: 'just now' },
      { id: 2, created_at: new Date(NOW - 26 * 3600_000).toISOString(), level: 'warn', host: 'h1', component: 'app', message: 'yesterday' },
    ]
    mockListSystemLogs.mockImplementation(async (q: Record<string, any>) => serverList(q))
    mockCleanupSystemLogs.mockImplementation(async (payload: Record<string, any>) => {
      const before = rows.length
      rows = rows.filter((r) => !inWindow(r, payload))
      return { deleted: before - rows.length }
    })
    mockGetSystemLogSinkHealth.mockResolvedValue(sinkHealth)
    mockGetRuntimeLogConfig.mockResolvedValue(runtimeConfig)
  })
  afterEach(() => vi.useRealTimers())

  it('reads the list with explicit instants and cleans up exactly that window, keeping same-level rows outside it', async () => {
    const wrapper = mount(OpsSystemLogTable, mountOptions)
    await flushPromises()
    await openDrawer(wrapper, 'filter')
    levelSelect(wrapper).vm.$emit('update:modelValue', 'warn')
    await button(wrapper, 'admin.ops.systemLogs.search').trigger('click')
    await flushPromises()

    const listed = mockListSystemLogs.mock.calls.at(-1)![0]
    expect(listed).toMatchObject({ level: 'warn', start_time: new Date(NOW - 3600_000).toISOString(), end_time: new Date(NOW).toISOString() })
    expect(wrapper.text()).toContain('just now')
    expect(wrapper.text()).not.toContain('yesterday')

    vi.setSystemTime(NOW + 10 * 60_000) // the operator reads for a while before cleaning up
    await openDrawer(wrapper, 'filter')
    await button(wrapper, 'admin.ops.systemLogs.cleanCurrentFilters').trigger('click')
    await flushPromises()

    const payload = mockCleanupSystemLogs.mock.calls[0]![0]
    expect(payload).toEqual({ start_time: listed.start_time, end_time: listed.end_time, level: 'warn' })
    expect(rows.map((r) => r.message)).toEqual(['yesterday'])
    wrapper.unmount()
  })

  it('shows the snapshot range and count in the confirmation and sends nothing when it is declined', async () => {
    vi.mocked(window.confirm).mockReturnValue(false)
    const wrapper = mount(OpsSystemLogTable, mountOptions)
    await flushPromises()
    await openDrawer(wrapper, 'filter')
    await button(wrapper, 'admin.ops.systemLogs.cleanCurrentFilters').trigger('click')
    expect(window.confirm).toHaveBeenCalledWith('admin.ops.systemLogs.cleanupConfirmRange')
    expect(mockCleanupSystemLogs).not.toHaveBeenCalled()
    expect(rows).toHaveLength(2)
    wrapper.unmount()
  })

  it('offers no cleanup for a drawer draft that has not been searched', async () => {
    const wrapper = mount(OpsSystemLogTable, mountOptions)
    await flushPromises()
    await openDrawer(wrapper, 'filter')
    levelSelect(wrapper).vm.$emit('update:modelValue', 'error')
    await flushPromises()
    const cleanup = button(wrapper, 'admin.ops.systemLogs.cleanCurrentFilters')
    expect(cleanup.attributes('disabled')).toBeDefined()
    expect(cleanup.attributes('title')).toBe('admin.ops.systemLogs.cleanupNeedsSearch')
    await cleanup.trigger('click')
    expect(mockCleanupSystemLogs).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('resolves a lone end time to the hour before it, as the server does', async () => {
    const wrapper = mount(OpsSystemLogTable, mountOptions)
    await flushPromises()
    await openDrawer(wrapper, 'filter')
    const endLabel = wrapper.findAll('label').find((l) => l.text().includes('admin.ops.systemLogs.endTime'))!
    await endLabel.find('input').setValue('2026-11-28T10:00')
    await button(wrapper, 'admin.ops.systemLogs.search').trigger('click')
    await flushPromises()
    const q = mockListSystemLogs.mock.calls.at(-1)![0]
    const end = new Date('2026-11-28T10:00').toISOString()
    expect(q).toMatchObject({ end_time: end, start_time: new Date(Date.parse(end) - 3600_000).toISOString() })
    wrapper.unmount()
  })

  it('auto refresh slides the window for the applied conditions, not the unsearched draft', async () => {
    const wrapper = mount(OpsSystemLogTable, { ...mountOptions, props: { refreshToken: 0 } })
    await flushPromises()
    await openDrawer(wrapper, 'filter')
    levelSelect(wrapper).vm.$emit('update:modelValue', 'error')
    vi.setSystemTime(NOW + 60_000)
    await wrapper.setProps({ refreshToken: 1 })
    await flushPromises()
    const q = mockListSystemLogs.mock.calls.at(-1)![0]
    expect(q.level).toBeUndefined()
    expect(q.end_time).toBe(new Date(NOW + 60_000).toISOString())
    wrapper.unmount()
  })

  it('keeps the newest search when an older list response lands last', async () => {
    const pending: Array<(v: unknown) => void> = []
    mockListSystemLogs.mockImplementation((q: Record<string, any>) => new Promise((resolve) => pending.push(() => resolve(serverList(q)))))
    const wrapper = mount(OpsSystemLogTable, mountOptions)
    await flushPromises()
    pending.shift()!(undefined) // first page
    await flushPromises()
    await openDrawer(wrapper, 'filter')
    levelSelect(wrapper).vm.$emit('update:modelValue', 'error')
    await button(wrapper, 'admin.ops.systemLogs.search').trigger('click') // A: error (no rows)
    levelSelect(wrapper).vm.$emit('update:modelValue', 'warn')
    await button(wrapper, 'admin.ops.systemLogs.search').trigger('click') // B: warn
    const [a, b] = pending.splice(0)
    b!(undefined)
    await flushPromises()
    a!(undefined)
    await flushPromises()
    expect(wrapper.text()).toContain('just now')
    await button(wrapper, 'admin.ops.systemLogs.cleanCurrentFilters').trigger('click')
    await flushPromises()
    expect(mockCleanupSystemLogs.mock.calls[0]![0]).toMatchObject({ level: 'warn' })
    wrapper.unmount()
  })
})
