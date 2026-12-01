// Round 10 (T4): the ops band's small figures in their meaning colours with the app's real CSS (ops.css): successes
// green, SLA errors red and business limits amber only when there are any, window requests sky, window tokens green.
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAppStyles, contrast, MEASURED_PAPER, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'
import OpsKpiBand from '../OpsKpiBand.vue'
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

const token = (name: string) => parseColor(getComputedStyle(document.documentElement).getPropertyValue(name))

describe('ops band, round 10 colours', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.realtime.mockResolvedValue({ enabled: true, summary: { qps: { current: 2.5, peak: 4, avg: 1.2 }, tps: { current: 90, peak: 100, avg: 50 } } })
  })
  const mountBand = () =>
    mount(OpsKpiBand, {
      attachTo: document.body,
      props: { overview, rows, times: rows.map((r) => r.t), bucketMs: 60e3, labels: ['00:00', '00:01'], thresholds: { sla_percent_min: 99, request_error_rate_percent_max: 5 }, platform: '', groupId: null, timeRange: '5m', refreshToken: 0, roll: false, mode: 'none' },
      global: { stubs }
    })

  it('marks the figures by meaning, and leaves a zero count plain', async () => {
    const w = mountBand()
    await flushPromises()
    expect(w.get('[data-kpi="sla"] b[data-c="ok"]').text()).toBe('19')
    expect(w.get('[data-kpi="err"] b[data-c="err"]').text()).toBe('1')
    // business limited is 0: no warning colour
    expect(w.findAll('[data-kpi="err"] b[data-c="warn"]')).toHaveLength(0)
    expect(w.get('[data-kpi="qps"] b[data-c="request"]').text()).toBe('20')
    expect(w.find('[data-kpi="tps"] b[data-c="token"]').exists()).toBe(true)
    w.unmount()
  })

  // Round 14 (the owner: "the original sub2api's words are light; ours are too deep"): the marked figures are Tailwind's
  // -600 step — in light 3.3:1 to 5.2:1 on the paper (was "4.5:1 or more"), in dark 4.5:1 or more
  it.each<Theme>(['light', 'dark'])('%s: each marked figure takes its token, at round 14\'s floor on the paper', async (theme) => {
    setTheme(theme)
    const w = mountBand()
    await flushPromises()
    const remove = await applyAppStyles({ files: ['views/admin/ops/ops.css'] })
    for (const [c, ink] of [['ok', '--ok-ink'], ['err', '--err-ink'], ['request', '--m-request-ink'], ['token', '--m-token-ink']] as const) {
      const got = textColor(w.get(`b[data-c="${c}"]`).element)
      expect(sameColor(got, token(ink)), c).toBe(true)
      expect(contrast(got, MEASURED_PAPER[theme]), c).toBeGreaterThanOrEqual(theme === 'light' ? 3.3 : 4.5)
      if (theme === 'light') expect(contrast(got, MEASURED_PAPER[theme]), c).toBeLessThanOrEqual(5.2)
    }
    remove()
    w.unmount()
    setTheme('light')
  })
})
