import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { OpsDashboardOverview } from '@/api/admin/ops'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import OpsLatencyCell from '../OpsLatencyCell.vue'
import OpsRequestDetailsModal from '../OpsRequestDetailsModal.vue'
import { formatDateTime } from '../../utils/opsFormatters'

const { listRequestDetails, viewport } = vi.hoisted(() => ({
  listRequestDetails: vi.fn(),
  viewport: { desktop: true },
}))

vi.mock('@vueuse/core', () => ({ useMediaQuery: () => ref(viewport.desktop) }))
vi.mock('@/api/admin/ops', () => ({ opsAPI: { listRequestDetails } }))
vi.mock('@/api', () => ({ adminAPI: { groups: { getAll: vi.fn().mockResolvedValue([]) } } }))
vi.mock('@/stores', () => ({
  useAppStore: () => ({ showError: vi.fn() }),
  useAdminSettingsStore: () => ({ opsRealtimeMonitoringEnabled: false }),
}))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn() }) }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('vue-i18n')>(),
  // Keeps the interpolated values, so a label with the wrong window shows (second review item 4).
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }),
}))

async function openDetails(sort: 'duration_desc' | 'e2e_first_output_desc') {
  const wrapper = mount(OpsRequestDetailsModal, {
    props: { modelValue: false, timeRange: '1h', preset: { title: 'Details', sort } },
    global: { stubs: { BaseDialog: { template: '<div><slot /></div>' }, Pagination: true } },
  })
  await wrapper.setProps({ modelValue: true })
  await flushPromises()
  return wrapper
}

describe('Ops request latency details', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    viewport.desktop = true
    listRequestDetails.mockResolvedValue({
      items: [
        { kind: 'success', created_at: '2026-09-10T00:00:00Z', duration_ms: 12000, first_token_ms: 800, end_to_end_first_output_ms: 51000 },
        { kind: 'success', created_at: '2026-09-10T00:00:01Z', duration_ms: 9000, first_token_ms: 300, end_to_end_first_output_ms: 0 },
        { kind: 'success', created_at: '2026-09-10T00:00:02Z', duration_ms: 5000, first_token_ms: 200, end_to_end_first_output_ms: null },
      ],
      total: 3,
    })
  })

  it('opens the first-output row of the latency cell with end-to-end sorting and successful requests', async () => {
    const wrapper = shallowMount(OpsLatencyCell, {
      props: { overview: { e2e_first_output_sample_count: 3, e2e_first_output: { p50_ms: 900 } } as OpsDashboardOverview, histogram: null, thresholds: null, queryMode: 'auto', loading: false, histHeight: 176 },
    })
    await flushPromises()
    await wrapper.get('[data-od-id="ops-latency-e2e"]').trigger('click')
    expect(wrapper.emitted('openRequestDetails')).toEqual([[
      { title: 'admin.ops.e2eFirstOutput.detailsTitle', kind: 'success', sort: 'e2e_first_output_desc' },
    ]])
    wrapper.unmount()
  })

  it.each([true, false])('shows the end-to-end first output rather than the last attempt or total duration (desktop: %s)', async (desktop) => {
    viewport.desktop = desktop
    const wrapper = await openDetails('e2e_first_output_desc')
    expect(listRequestDetails).toHaveBeenCalledWith(expect.objectContaining({ sort: 'e2e_first_output_desc' }))
    expect(wrapper.text()).toContain('admin.ops.e2eFirstOutput.detailsTitle')
    expect(wrapper.text()).toContain('51000 ms')
    expect(wrapper.text()).toContain('0 ms')
    for (const other of ['800 ms', '300 ms', '200 ms', '12000 ms', '9000 ms', '5000 ms']) expect(wrapper.text()).not.toContain(other)
    // No end-to-end record: unknown, not the last attempt's first token.
    // One table at every width (batch 3); round 18 (G1): time, result, HTTP code, model, platform, then the latency.
    expect(wrapper.findAll('thead th').map((th) => th.text()).slice(0, 6)).toEqual([
      'admin.ops.requestDetails.table.time', 'admin.ops.requestDetails.table.kind', 'admin.ops.requestDetails.table.statusCode',
      'admin.ops.requestDetails.table.model', 'admin.ops.board.filter.platform', 'admin.ops.e2eFirstOutput.detailsTitle'
    ])
    expect(wrapper.findAll('tbody tr')[2].findAll('td')[5].text()).toBe('admin.ops.e2eFirstOutput.unknown')
    wrapper.unmount()
  })

  it('queries the dashboard\'s custom window, not the last hour, and follows a switch to another past window', async () => {
    const week = { start: '2026-11-04T00:00:00.000Z', end: '2026-11-11T00:00:00.000Z' }
    const month = { start: '2026-10-12T00:00:00.000Z', end: '2026-11-11T00:00:00.000Z' }
    const wrapper = mount(OpsRequestDetailsModal, {
      props: { modelValue: false, timeRange: 'custom', customStartTime: week.start, customEndTime: week.end, preset: { title: 'Details', kind: 'success', sort: 'e2e_first_output_desc' } },
      global: { stubs: { BaseDialog: { template: '<div><slot /></div>' }, Pagination: true } },
    })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    const label = (window: { start: string; end: string }) =>
      `admin.ops.requestDetails.rangeLabel:${JSON.stringify({ range: `${formatDateTime(window.start)} – ${formatDateTime(window.end)}` })}`
    expect(listRequestDetails).toHaveBeenLastCalledWith(expect.objectContaining({ start_time: week.start, end_time: week.end, sort: 'e2e_first_output_desc' }))
    expect(wrapper.text()).toContain(label(week))
    await wrapper.setProps({ customStartTime: month.start })
    await flushPromises()
    expect(listRequestDetails).toHaveBeenLastCalledWith(expect.objectContaining({ start_time: month.start, end_time: month.end }))
    expect(wrapper.text()).toContain(label(month))
    expect(wrapper.text()).not.toContain(label(week))
    wrapper.unmount()
  })

  // Second review item 1: a late answer (or failure) for the window shown before never replaces the current one.
  it.each(['answer', 'failure'] as const)('keeps the current window\'s rows when the previous window\'s query ends late with an %s', async (late) => {
    const deferred = () => {
      let resolve!: (value: unknown) => void
      let reject!: (error: unknown) => void
      const promise = new Promise((res, rej) => { resolve = res; reject = rej })
      return { promise, resolve, reject }
    }
    const week = deferred()
    const month = deferred()
    listRequestDetails.mockReset().mockReturnValueOnce(week.promise).mockReturnValueOnce(month.promise)
    const wrapper = mount(OpsRequestDetailsModal, {
      props: { modelValue: false, timeRange: 'custom', customStartTime: '2026-11-04T00:00:00.000Z', customEndTime: '2026-11-11T00:00:00.000Z', preset: { title: 'Details', kind: 'success', sort: 'e2e_first_output_desc' } },
      global: { stubs: { BaseDialog: { template: '<div><slot /></div>' }, Pagination: { props: ['total'], template: '<i data-total>{{ total }}</i>' } } },
    })
    await wrapper.setProps({ modelValue: true })
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ customStartTime: '2026-10-02T00:00:00.000Z', customEndTime: '2026-11-01T00:00:00.000Z' })
    await wrapper.setProps({ modelValue: true })
    expect(listRequestDetails).toHaveBeenCalledTimes(2)
    month.resolve({ items: [{ kind: 'success', created_at: '2026-10-20T00:00:00Z', request_id: 'MONTH-ROW', end_to_end_first_output_ms: 3000 }], total: 1 })
    await flushPromises()
    if (late === 'answer') {
      week.resolve({ items: [
        { kind: 'success', created_at: '2026-11-05T00:00:00Z', request_id: 'WEEK-ROW', end_to_end_first_output_ms: 7000 },
        { kind: 'success', created_at: '2026-11-06T00:00:00Z', request_id: 'WEEK-ROW-2', end_to_end_first_output_ms: 6000 }
      ], total: 2 })
    } else week.reject(new Error('late'))
    await flushPromises()
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('MONTH-ROW')
    expect(wrapper.text()).toContain('3000 ms')
    expect(wrapper.text()).not.toContain('WEEK-ROW')
    expect(wrapper.get('[data-total]').text()).toBe('1')
    wrapper.unmount()
  })

  // Third review item 3: the previous window's query ending first does not end the current query's loading.
  it.each(['answer', 'failure'] as const)('keeps loading while the current query is out after the previous window\'s query ends first with an %s', async (early) => {
    const deferred = () => {
      let resolve!: (value: unknown) => void
      let reject!: (error: unknown) => void
      const promise = new Promise((res, rej) => { resolve = res; reject = rej })
      return { promise, resolve, reject }
    }
    const week = deferred()
    const month = deferred()
    listRequestDetails.mockReset().mockReturnValueOnce(week.promise).mockReturnValueOnce(month.promise)
    const wrapper = mount(OpsRequestDetailsModal, {
      props: { modelValue: false, timeRange: 'custom', customStartTime: '2026-11-04T00:00:00.000Z', customEndTime: '2026-11-11T00:00:00.000Z', preset: { title: 'Details', kind: 'success', sort: 'e2e_first_output_desc' } },
      global: { stubs: { BaseDialog: { template: '<div><slot /></div>' }, Pagination: { props: ['total'], template: '<i data-total>{{ total }}</i>' } } },
    })
    await wrapper.setProps({ modelValue: true })
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ customStartTime: '2026-10-02T00:00:00.000Z', customEndTime: '2026-11-01T00:00:00.000Z' })
    await wrapper.setProps({ modelValue: true })
    if (early === 'answer') week.resolve({ items: [], total: 0 })
    else week.reject(new Error('late'))
    await flushPromises()
    // The 30-day query is still out: loading, not the empty list.
    expect(wrapper.text()).toContain('common.loading')
    expect(wrapper.text()).not.toContain('admin.ops.requestDetails.empty')
    month.resolve({ items: [{ kind: 'success', created_at: '2026-10-20T00:00:00Z', request_id: 'MONTH-ROW', end_to_end_first_output_ms: 3000 }], total: 1 })
    await flushPromises()
    expect(wrapper.text()).not.toContain('common.loading')
    expect(wrapper.text()).toContain('MONTH-ROW')
    wrapper.unmount()
  })

  it('keeps total duration for duration details', async () => {
    const wrapper = await openDetails('duration_desc')
    expect(listRequestDetails).toHaveBeenCalledWith(expect.objectContaining({ sort: 'duration_desc' }))
    expect(wrapper.text()).toContain('admin.ops.requestDetails.table.duration')
    expect(wrapper.text()).toContain('12000 ms')
    expect(wrapper.text()).not.toContain('800 ms')
    wrapper.unmount()
  })
})
