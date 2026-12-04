import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { crosshairGroup } from '@/components/viz'
import OpsKpiBand from '../OpsKpiBand.vue'
import OpsCodeErrorsDrawer from '../OpsCodeErrorsDrawer.vue'
import OpsCustomRangePopover from '../OpsCustomRangePopover.vue'
import OpsHealthDrawer from '../OpsHealthDrawer.vue'
import OpsAlertEventsCard from '../OpsAlertEventsCard.vue'
import { joinBuckets } from '../../utils/opsBoard'

const mocks = vi.hoisted(() => ({
  realtime: vi.fn(),
  listRequestErrors: vi.fn(),
  listAlertEvents: vi.fn(),
  settings: { opsRealtimeMonitoringEnabled: true, setOpsRealtimeMonitoringEnabledLocal: vi.fn() }
}))
vi.mock('@/api/admin/ops', () => ({
  opsAPI: { getRealtimeTrafficSummary: mocks.realtime, listRequestErrors: mocks.listRequestErrors, listAlertEvents: mocks.listAlertEvents }
}))
vi.mock('@/stores', () => ({ useAdminSettingsStore: () => mocks.settings }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string, v?: Record<string, unknown>) => (v ? `${key}:${JSON.stringify(v)}` : key) })
}))

const stubs = { teleport: true, Spark: true, ArcDial: { template: '<div class="arc"><slot /></div>' } }
const T0 = Date.parse('2026-11-11T00:00:00Z')
const overview = {
  start_time: '2026-11-10T23:00:00Z',
  end_time: '2026-11-11T00:02:00Z',
  request_count_total: 20,
  business_limited_count: 0,
  error_count_total: 1,
  error_count_sla: 1,
  request_count_sla: 20,
  success_count: 19,
  token_consumed: 1000,
  qps: { current: 0, peak: 0, avg: 0.3 },
  tps: { current: 0, peak: 0, avg: 5 },
  health_score: 70,
  job_heartbeats: [
    { job_name: 'a', last_success_at: '2026-11-11T00:01:00Z', last_error_at: '2026-11-11T00:01:30Z' },
    { job_name: 'b', last_success_at: '2026-11-11T00:01:00Z' }
  ]
}
const rows = joinBuckets(
  [
    { bucket_start: '2026-11-11T00:00:00Z', request_count: 10, token_consumed: 600, qps: 0.2, tps: 10 },
    { bucket_start: '2026-11-11T00:01:00Z', request_count: 10, token_consumed: 400, qps: 0.2, tps: 6 }
  ],
  [
    { bucket_start: '2026-11-11T00:00:00Z', error_count_total: 0, business_limited_count: 0, error_count_sla: 0 },
    { bucket_start: '2026-11-11T00:01:00Z', error_count_total: 1, business_limited_count: 0, error_count_sla: 1 }
  ] as never
)

describe('ops band', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.realtime.mockResolvedValue({ enabled: true, summary: { qps: { current: 2.5, peak: 4, avg: 1.2 }, tps: { current: 90, peak: 100, avg: 50 } } })
  })

  const mountBand = (props: Record<string, unknown> = {}) =>
    mount(OpsKpiBand, {
      props: {
        overview,
        rows,
        times: rows.map((r) => r.t),
        bucketMs: 60e3,
        labels: ['00:00', '00:01'],
        thresholds: { sla_percent_min: 99, request_error_rate_percent_max: 5 },
        platform: '',
        groupId: null,
        timeRange: '5m',
        refreshToken: 0,
        roll: false,
        mode: 'none',
        ...props
      },
      global: { stubs }
    })
  const figure = (w: ReturnType<typeof mountBand>, id: string) => w.get(`[data-kpi="${id}"] .kpi__num .sr-only`).text()

  it('leads with the window, then follows the shared cursor to a bucket and back', async () => {
    const w = mountBand()
    await flushPromises()
    expect([figure(w, 'sla'), figure(w, 'err'), figure(w, 'qps')]).toEqual(['95.00%', '5.00%', '2.5'])
    // SLA below its floor is written in the error ink.
    expect(w.get('[data-kpi="sla"] .kpi__val').attributes('data-tone')).toBe('err')
    const g = crosshairGroup('ops')
    g.publish(T0 + 61e3, 'test')
    await new Promise((r) => setTimeout(r, 40))
    await flushPromises()
    expect([figure(w, 'sla'), figure(w, 'err'), figure(w, 'qps')]).toEqual(['90.00%', '10.00%', '0.2'])
    expect(w.get('[data-kpi="sla"] .kpi__at').text()).toBe('00:01')
    g.clear()
    await flushPromises()
    expect(figure(w, 'sla')).toBe('95.00%')
    w.unmount()
  })

  it('animates the sparks when the rows change, not when the shared cursor moves', async () => {
    const w = mountBand({ mode: 'grow' })
    await flushPromises()
    const spark = () => w.findAllComponents({ name: 'Spark' })[0]
    const data = spark().props('data')
    expect(spark().props('mode')).toBe('grow')
    expect(spark().props('cursor')).toBe(1)
    const g = crosshairGroup('ops')
    g.publish(T0 + 1e3, 'test')
    await new Promise((r) => setTimeout(r, 40))
    await flushPromises()
    // the cursor is Spark's own prop: the series it draws is the same object, so nothing replays
    expect(spark().props('cursor')).toBe(0)
    expect(spark().props('data')).toBe(data)
    g.clear()
    await w.setProps({ rows: rows.map((r) => ({ ...r })) })
    await flushPromises()
    expect(spark().props('mode')).toBe('grow')
    w.unmount()
  })

  it('keeps the realtime window inside the bar\'s range and asks for the one picked', async () => {
    const w = mountBand()
    await flushPromises()
    expect(mocks.realtime).toHaveBeenLastCalledWith('1min', '', null)
    const menu = w.findComponent({ name: 'UiMenu' })
    expect((menu.props('items') as Array<{ key: string }>).map((i) => i.key)).toEqual(['1min', '5min'])
    menu.vm.$emit('select', { key: '5min', label: '' })
    await flushPromises()
    expect(mocks.realtime).toHaveBeenLastCalledWith('5min', '', null)
    w.unmount()
  })

  it('names the failed jobs and opens the details the old cards opened', async () => {
    const w = mountBand()
    await flushPromises()
    expect(w.get('[data-od-id="ops-health-jobs"]').text()).toContain('admin.ops.board.health.jobState.fail:{"n":1}')
    await w.get('[data-od-id="ops-health-jobs"]').trigger('click')
    await w.get('[data-od-id="ops-health-upstream"]').trigger('click')
    await w.get('[data-od-id="ops-kpi-sla-anomalies"]').trigger('click')
    expect(w.emitted('openHealth')).toEqual([['jobs']])
    expect(w.emitted('openErrorDetails')).toEqual([['upstream']])
    expect(w.emitted('openRequestDetails')?.[0][0]).toMatchObject({ kind: 'error' })
    w.unmount()
  })
})

describe('status code drawer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listRequestErrors.mockImplementation(async (p: { view: string; page_size: number }) => ({
      items: p.page_size === 1 ? [] : [{ id: 7, created_at: '2026-11-11T00:00:05Z', requested_model: 'm1', group_name: 'G', platform: 'openai', error_owner: 'provider', message: 'slow down', user_email: 'u@example.com', request_path: '/v1/x', stream: true, account_name: 'A' }],
      total: p.view === 'all' ? 3 : p.view === 'errors' ? 2 : 1,
      page: 1,
      page_size: p.page_size,
      pages: 1
    }))
  })

  it('lists one code\'s errors for the board\'s window and scope, each tab with its own count', async () => {
    const w = mount(OpsCodeErrorsDrawer, {
      props: {
        open: true,
        code: 429,
        codes: [503, 429],
        distribution: { total: 10, items: [{ status_code: 503, total: 6, sla: 6, business_limited: 0 }, { status_code: 429, total: 4, sla: 2, business_limited: 2 }] },
        window: { start_time: 'S', end_time: 'E' },
        windowText: 'W',
        scopeText: 'All',
        platform: 'openai',
        groupId: 3
      },
      global: { stubs: { teleport: true } }
    })
    await flushPromises()
    expect(mocks.listRequestErrors).toHaveBeenCalledWith(expect.objectContaining({ start_time: 'S', end_time: 'E', platform: 'openai', group_id: 3, status_codes: '429', view: 'all', page: 1, page_size: 20 }))
    const tabs = w.findComponent({ name: 'UiSegmented' }).props('options') as Array<{ label: string }>
    expect(tabs.map((o) => o.label)).toEqual(['common.all 3', 'SLA 2', 'admin.ops.board.businessLimited 1'])
    expect(w.text()).toContain('slow down')
    await w.get('[data-od-id="ops-code-error-7"]').trigger('click')
    expect(w.emitted('openError')).toEqual([[7]])
    w.findComponent({ name: 'UiSegmented' }).vm.$emit('update:modelValue', 'excluded')
    await flushPromises()
    expect(mocks.listRequestErrors).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'excluded', page_size: 20 }))
    // K walks to the previous code in the ranking.
    w.findComponent({ name: 'UiDrawer' }).vm.$emit('prev')
    expect(w.emitted('update:code')).toEqual([[503]])
    w.unmount()
  })

  it('writes each attribute of a sample under its own name, the model alone in its slot (round 18, G1)', async () => {
    const w = mount(OpsCodeErrorsDrawer, {
      props: { open: true, code: 429, codes: [429], distribution: { total: 4, items: [{ status_code: 429, total: 4, sla: 2, business_limited: 2 }] }, window: { start_time: 'S', end_time: 'E' }, windowText: 'W', scopeText: 'All', platform: '', groupId: null },
      global: { stubs: { teleport: true } }
    })
    await flushPromises()
    const row = w.get('[data-od-id="ops-code-error-7"]')
    const plain = (s: string) => s.replace(/\u200b/g, '').replace(/\s+/g, ' ').trim()
    expect(plain(row.get('.ops-er__m').text())).toBe('m1')
    // each field: its name (.ops-er__k), then its value
    const fields = Object.fromEntries(row.findAll('.ops-er__f').map((f) => {
      const k = f.find('.ops-er__k')
      return [f.attributes('data-f'), k.exists() ? [k.text(), plain(f.text().slice(k.text().length))] : plain(f.text())]
    }))
    expect(fields).toEqual({
      group: ['admin.ops.board.filter.group', 'G'],
      platform: ['admin.ops.board.filter.platform', 'OpenAI'],
      user: ['admin.resilience.undelivered.user', 'u@example.com'],
      account: ['admin.resilience.panel.account', 'A'],
      path: ['admin.ops.systemLogs.columns.path', '/v1/x'],
      stream: 'admin.ops.board.stream'
    })
    w.unmount()
  })
})

describe('custom window', () => {
  it('refuses an end before the start or a window over 30 days, and applies a valid one in RFC3339', async () => {
    const w = mount(OpsCustomRangePopover, { props: { open: true, anchor: null, start: null, end: null }, global: { stubs: { teleport: true } } })
    await flushPromises()
    const [from, to] = w.findAll('input[type="datetime-local"]')
    const local = (ms: number) => {
      const d = new Date(ms)
      const p = (n: number) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
    }
    const now = Date.now()
    await from.setValue(local(now - 3600e3))
    await to.setValue(local(now - 7200e3))
    await w.get('form').trigger('submit')
    expect(w.text()).toContain('admin.ops.board.custom.order')
    await from.setValue(local(now - 40 * 86400e3))
    await to.setValue(local(now - 60e3))
    await w.get('form').trigger('submit')
    expect(w.text()).toContain('admin.ops.board.custom.tooLong')
    await from.setValue(local(now - 2 * 3600e3))
    await w.get('form').trigger('submit')
    const applied = w.emitted('apply')?.[0] as [string, string]
    expect(applied[0]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/)
    expect(Date.parse(applied[1]) - Date.parse(applied[0])).toBeCloseTo(2 * 3600e3 - 60e3, -4)
    w.unmount()
  })
})

describe('health drawer', () => {
  it('lists every job with its state and the error text', async () => {
    const w = mount(OpsHealthDrawer, {
      props: { open: true, tab: 'jobs', overview: { ...overview, job_heartbeats: [{ job_name: 'cleanup', last_success_at: '2026-11-11T00:01:00Z', last_error_at: '2026-11-11T00:01:30Z', last_error: 'disk full', last_result: 'n=0' }] } as never },
      global: { stubs: { teleport: true } }
    })
    await flushPromises()
    expect(w.text()).toContain('cleanup')
    expect(w.text()).toContain('admin.ops.board.jobState.fail')
    expect(w.text()).toContain('disk full')
    w.unmount()
  })

  it('keeps the last run and its duration on rows of their own, and labels a diagnosis\'s impact and action (round 18)', async () => {
    const w = mount(OpsHealthDrawer, {
      props: { open: true, tab: 'jobs', overview: { ...overview, job_heartbeats: [{ job_name: 'cleanup', last_run_at: '2026-11-11T00:01:00Z', last_duration_ms: 1500, last_success_at: '2026-11-11T00:01:00Z' }] } as never },
      global: { stubs: { teleport: true } }
    })
    await flushPromises()
    const duration = w.get('[data-f="duration"]')
    expect(duration.get('dt').text()).toBe('admin.ops.board.lastDuration')
    expect(duration.get('dd').text()).not.toBe('')
    await w.setProps({ tab: 'diagnosis', overview: { ...overview, error_count_sla: 19, request_count_sla: 20 } as never })
    await flushPromises()
    const kv = w.findAll('.ops-diag__kv > div')
    expect(kv.length).toBeGreaterThan(0)
    for (const pair of kv) expect(['admin.ops.board.drawer.impact', 'admin.ops.board.drawer.action']).toContain(pair.get('dt').text())
    w.unmount()
  })
})

describe('alerts of the window', () => {
  it('asks for the board\'s absolute window, platform and group and hands the events to the charts', async () => {
    const events = [{ id: 1, rule_id: 2, severity: 'P1', status: 'resolved', title: 'x', fired_at: '2026-11-11T00:00:10Z', resolved_at: '2026-11-11T00:00:50Z', email_sent: false, created_at: '' }]
    mocks.listAlertEvents.mockResolvedValue(events)
    const w = mount(OpsAlertEventsCard, {
      props: { window: { start_time: 'S', end_time: '2026-11-11T00:02:00Z' }, platform: 'openai', groupId: 4, refreshToken: 0 },
      global: { stubs: { teleport: true } }
    })
    await flushPromises()
    expect(mocks.listAlertEvents).toHaveBeenCalledWith({ limit: 10, start_time: 'S', end_time: '2026-11-11T00:02:00Z', platform: 'openai', group_id: 4 })
    expect(w.emitted('windowEvents')).toEqual([[events]])
    expect(w.get('[data-od-id="ops-alert-1"]').text()).toContain('admin.ops.board.alert.resolved')
    await w.setProps({ refreshToken: 1 })
    await flushPromises()
    expect(mocks.listAlertEvents).toHaveBeenCalledTimes(2)
    w.unmount()
  })
})
