import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import type { MonitorHealth, MonitorMetric } from '@/api/channelMonitorV2'
import { MONITOR_DISPLAY, MONITOR_INK } from '@/components/admin/monitor/monitorStatus'
import { HEALTH_DOT } from '@/features/channel-monitor-v2/monitorFormat'
import ChannelStatusV2View from '../ChannelStatusV2View.vue'

const api = vi.hoisted(() => ({
  getDimensions: vi.fn(),
  getSnapshot: vi.fn(),
  getMatrix: vi.fn(),
  getModels: vi.fn(),
  getErrors: vi.fn(),
  getUsers: vi.fn(),
}))
vi.mock('@/api/channelMonitorV2', () => api)
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ isAdmin: false, canAccessAdmin: false }) }))
vi.mock('@/stores/adminAccess', () => ({ useAdminAccessStore: () => ({ can: () => false, ensureLoaded: vi.fn() }) }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
vi.mock('@/utils/featureFlags', () => ({
  isChannelMonitorThroughputHidden: () => true,
  isChannelMonitorUserRankingHidden: () => true,
}))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, te: () => false, locale: ref('en') }),
}))

type Thresholds = NonNullable<MonitorHealth['thresholds']>
/** channel_monitor_v2.go DefaultChannelMonitorV2HealthThresholds. */
const DEFAULTS: Thresholds = {
  minimum_sample: 50,
  warning_error_rate: 0.05,
  critical_error_rate: 0.2,
  target_ttft_ms: 3000,
  warning_ttft_ms: 3000,
  critical_ttft_ms: 10000,
  warning_cache_rate: 0,
  critical_cache_rate: 0,
  error_weight: 0.6,
  ttft_weight: 0.2,
  cache_weight: 0.2,
}

function metric(errorRate: number, ttftP50: number, cache = { rate: 0, denominator: 0 }): MonitorMetric {
  const latency = (p50: number | null) => ({ sample_count: 100, p50_ms: p50, p90_ms: null, p95_ms: null, avg_ms: null })
  return {
    success_requests: Math.round(100 * (1 - errorRate)),
    error_requests: Math.round(100 * errorRate),
    request_count: 100,
    token_count: 0,
    rpm: 0,
    tpm: 0,
    error_rate: errorRate,
    cache_rate: cache.rate,
    cache_rate_numerator: Math.round(cache.rate * cache.denominator),
    cache_rate_denominator: cache.denominator,
    ttft: latency(ttftP50),
    duration: latency(null),
  }
}

/** One window as the backend scores and judges it (ChannelMonitorV2HealthForWithThresholds); both the snapshot and the model row carry it. */
async function render(metrics: MonitorMetric, health: MonitorHealth) {
  api.getDimensions.mockResolvedValue({ platforms: [], groups: [], models: [] })
  api.getSnapshot.mockResolvedValue({
    config: { refresh_interval_seconds: 300 },
    coverage: { coverage_complete: true, data_through: '2026-11-29T04:00:00Z' },
    metrics,
    health,
    trend: [],
  })
  api.getMatrix.mockResolvedValue({ coverage: { coverage_complete: true }, group_by: 'platform_group', items: [] })
  api.getModels.mockResolvedValue({ items: [{ platform: 'openai', model: 'gpt-5.5', metrics, health }] })
  const wrapper = mount(ChannelStatusV2View, {
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: true,
        FilterMultiSelect: true,
        Select: true,
        UiSegmented: true,
        UiButton: true,
        UiHint: true,
        Icon: true,
        StatusDot: true,
        RelayPulseMatrix: true,
        MonitorTrendChart: true,
      },
    },
  })
  await flushPromises()
  const kpis = wrapper.findAll('.v2-kpi .v2-kpi__v')
  const row = wrapper.get('.v2-table tbody tr')
  const cells = row.findAll('td')
  // Round 18: the platform and the model are columns of their own (platform | model · its health mark | figures)
  return {
    wrapper,
    kpi: { success: kpis[0], ttft: kpis[1], cache: kpis[2] },
    row: {
      dot: cells[1].get('.v2-dot'),
      success: cells[2].get('.ld-c__p > span'),
      ttft: cells[3].get('.ld-c__p > span'),
      cache: cells[4],
    },
  }
}

afterEach(() => vi.clearAllMocks())

describe('ChannelStatusV2View: the KPI band and the model rows colour a metric as the backend judged it', () => {
  it('paints an error rate and a first token that reached the warning threshold in the warning colour in both places (large on the band, ink in the row) (the review repro)', async () => {
    // 100 requests, 5 errors, first token P50 3000 ms, default thresholds: error 5% >= warning 5% → warning (score 75);
    // first token 3000 >= warning 3000 → warning (score 100, at the target); cache 0/0 floors → healthy (score 100);
    // overall 0.6·75 + 0.2·100 + 0.2·100 = 85 → healthy.
    const { wrapper, kpi, row } = await render(metric(0.05, 3000, { rate: 0.03, denominator: 100 }), {
      overall: 'healthy', error_rate: 'warning', ttft: 'warning', cache: 'healthy',
      score: 85, error_rate_score: 75, ttft_score: 100, cache_score: 100, minimum_sample: 50, thresholds: DEFAULTS,
    })
    expect(kpi.success.classes()).toContain('text-(--warn-display)')
    expect(kpi.ttft.classes()).toContain('text-(--warn-display)')
    expect(row.success.classes()).toContain('text-(--warn-ink)')
    expect(row.ttft.classes()).toContain('text-(--warn-ink)')
    expect(row.dot.classes()).toContain(HEALTH_DOT.ok)
    // Zero / zero cache floors: the backend says cache misses never affect health, so neither place rates the cache.
    expect(kpi.cache.classes()).toEqual(['v2-kpi__v'])
    expect(kpi.cache.find('.v2-dot').exists()).toBe(false)
    expect(row.cache.findAll('*').concat(row.cache).some((w) => w.classes().some((c) => /^text-\(--(ok|warn|err)-(ink|display)\)/.test(c)))).toBe(false)
    wrapper.unmount()
  })

  it('rates the cache in both places once the operator sets its floors', async () => {
    // Cache floors 20% warning / 5% critical; a 12% cache rate → warning.
    const floors = { ...DEFAULTS, warning_cache_rate: 0.2, critical_cache_rate: 0.05 }
    const { wrapper, kpi, row } = await render(metric(0.01, 1200, { rate: 0.12, denominator: 100 }), {
      overall: 'healthy', error_rate: 'healthy', ttft: 'healthy', cache: 'warning',
      score: 90.4, error_rate_score: 95, ttft_score: 100, cache_score: 12, minimum_sample: 50, thresholds: floors,
    })
    expect(kpi.cache.classes()).toContain('text-(--warn-display)')
    expect(row.cache.find('.text-\\(--warn-ink\\)').exists()).toBe(true)
    wrapper.unmount()
  })

  it('dots a model by the backend overall state (80 / 50), not by its own score cut', async () => {
    // Error 2% → healthy (score 90); first token 7000 ms → warning (score 42.86); overall (54 + 8.57) / 0.8 = 78.2 → warning.
    const { wrapper, kpi, row } = await render(metric(0.02, 7000), {
      overall: 'warning', error_rate: 'healthy', ttft: 'warning', cache: 'unknown',
      score: 78.21, error_rate_score: 90, ttft_score: 42.86, minimum_sample: 50, thresholds: DEFAULTS,
    })
    expect(row.dot.classes()).toContain(HEALTH_DOT.warn)
    expect(row.success.classes()).toContain(MONITOR_INK.ok.split(' ')[0])
    expect(kpi.success.classes()).toContain(MONITOR_DISPLAY.ok)
    expect(row.ttft.classes()).toContain('text-(--warn-ink)')
    expect(kpi.ttft.classes()).toContain('text-(--warn-display)')
    wrapper.unmount()
  })

  it('follows an operator’s custom thresholds in both places', async () => {
    // warning/critical error 2% / 10%, first token target 1000, warning 5000, critical 6000.
    // Error 3% → warning (score 70); first token 4000 → healthy (score 40); overall (42 + 8) / 0.8 = 62.5 → warning.
    const custom = { ...DEFAULTS, warning_error_rate: 0.02, critical_error_rate: 0.1, target_ttft_ms: 1000, warning_ttft_ms: 5000, critical_ttft_ms: 6000 }
    const { wrapper, kpi, row } = await render(metric(0.03, 4000), {
      overall: 'warning', error_rate: 'warning', ttft: 'healthy', cache: 'unknown',
      score: 62.5, error_rate_score: 70, ttft_score: 40, minimum_sample: 50, thresholds: custom,
    })
    expect(kpi.success.classes()).toContain('text-(--warn-display)')
    expect(row.success.classes()).toContain('text-(--warn-ink)')
    expect(kpi.ttft.classes()).toContain('text-(--ok-display)')
    expect(row.ttft.classes()).toContain('text-(--ok-ink)')
    expect(row.dot.classes()).toContain(HEALTH_DOT.warn)
    wrapper.unmount()
  })

  it('paints the critical boundary red in both places and keeps an unjudged window quiet', async () => {
    const critical = await render(metric(0.2, 1200), {
      overall: 'critical', error_rate: 'critical', ttft: 'healthy', cache: 'unknown',
      score: 25, error_rate_score: 0, ttft_score: 100, minimum_sample: 50, thresholds: DEFAULTS,
    })
    expect(critical.kpi.success.classes()).toContain('text-(--err-display)')
    expect(critical.row.success.classes()).toContain('text-(--err-ink)')
    expect(critical.row.dot.classes()).toContain(HEALTH_DOT.err)
    critical.wrapper.unmount()

    // Under the minimum sample the backend judges nothing: no hue anywhere.
    const quiet = await render(metric(0.5, 12000), {
      overall: 'unknown', error_rate: 'unknown', ttft: 'unknown', cache: 'unknown', minimum_sample: 50, thresholds: DEFAULTS,
    })
    for (const el of [quiet.kpi.success, quiet.kpi.ttft, quiet.row.success, quiet.row.ttft]) {
      expect(el.classes().some((c) => /^text-\(--(ok|warn|err)-(ink|display)\)/.test(c))).toBe(false)
    }
    expect(quiet.row.dot.classes()).toContain(HEALTH_DOT.none)
    quiet.wrapper.unmount()
  })
})
