import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AdminPaymentDashboardView from '../AdminPaymentDashboardView.vue'
import { chartGridStep, countAxis, moneyAxis, stepDecimals } from '../paymentDashboard'

const api = vi.hoisted(() => ({ getDashboard: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({ ...(await vi.importActual<object>('vue-i18n')), useI18n: () => ({ t: (key: string) => key, locale: ref('en') }) }))
enableAutoUnmount(afterEach)

const dashboard = (days: { date: string; usd: number; count?: number }[]) => ({
  data: {
    today_amount: { USD: days[days.length - 1].usd },
    total_amount: { USD: days.reduce((sum, d) => sum + d.usd, 0) },
    avg_amount: { USD: 0.1 },
    today_count: 1,
    total_count: days.reduce((sum, d) => sum + (d.count ?? 1), 0),
    daily_series: days.map((d) => ({ date: d.date, amount: { USD: d.usd }, count: d.count ?? 1 })),
    payment_methods: [],
    top_users: {}
  }
})

/** The real dashboard with the real area chart; the y labels as the SVG draws them. */
async function axisLabels(data: ReturnType<typeof dashboard>, metric?: 'orders') {
  api.getDashboard.mockReset().mockResolvedValue(data)
  const w = mount(AdminPaymentDashboardView, {
    global: { stubs: { AppLayout: { template: '<main><slot/></main>' }, PageBar: { template: '<div><slot name="scope"/><slot name="actions"/></div>' }, UiPaper: { template: '<main><slot/></main>' }, KpiBand: true } }
  })
  await flushPromises()
  if (metric) {
    // The band's cells pick the chart's metric.
    w.getComponent({ name: 'KpiBand' }).vm.$emit('update:modelValue', metric)
    await flushPromises()
  }
  // The grid's labels (the x axis's dates are in their own group).
  return w.findAll('svg.xy-chart__svg .xy-grid text.xy-axis-label').map((t) => t.text())
}

describe('payment dashboard y axis (review 10 #4)', () => {
  it('a chart of cents labels every grid line apart, to the cent, in the SVG it draws', async () => {
    const labels = await axisLabels(dashboard([{ date: '2026-11-27', usd: 0.05 }, { date: '2026-11-28', usd: 0.15 }]))
    expect(labels.length).toBeGreaterThanOrEqual(3)
    const nonZero = labels.filter((l) => l !== '$0')
    expect(nonZero).toEqual(labels)
    expect(new Set(nonZero).size).toBe(nonZero.length)
    expect(labels).toEqual(['$0.05', '$0.10', '$0.15', '$0.20'])
  })

  it('whole amounts stay whole and large ones compact', async () => {
    expect(await axisLabels(dashboard([{ date: '2026-11-27', usd: 120 }, { date: '2026-11-28', usd: 380 }]))).toEqual(['$200', '$400', '$600'])
    const big = await axisLabels(dashboard([{ date: '2026-11-27', usd: 900000 }, { date: '2026-11-28', usd: 1800000 }]))
    expect(new Set(big).size).toBe(big.length)
    expect(big).toEqual(['$500K', '$1M', '$1.5M', '$2M'])
  })

  it('the order count writes no number twice: only whole counts are labelled', async () => {
    const labels = await axisLabels(dashboard([{ date: '2026-11-27', usd: 1, count: 0 }, { date: '2026-11-28', usd: 1, count: 1 }]), 'orders')
    const shown = labels.filter(Boolean)
    expect(shown).toEqual(['1'])
  })

  it('picks the digits from the step', () => {
    expect(stepDecimals(0.05)).toBe(2)
    expect(stepDecimals(0.1)).toBe(2)
    expect(stepDecimals(2.5)).toBe(2)
    expect(stepDecimals(0.005)).toBe(3)
    expect(stepDecimals(0.0025)).toBe(4)
    expect(stepDecimals(1)).toBe(0)
    expect(stepDecimals(500)).toBe(0)
    expect(chartGridStep([[0.05, 0.15]])).toBeCloseTo(0.05)
    expect(chartGridStep([[0, 0]])).toBe(0)
    expect([1, 2, 3].map((k) => moneyAxis('USD', k * 0.005, 'en', 0.005))).toEqual(['$0.005', '$0.010', '$0.015'])
    expect([1, 2, 3, 4].map((k) => moneyAxis('CNY', k * 2500, 'zh-CN', 2500))).toEqual(['¥2,500', '¥5,000', '¥7,500', '¥1万'])
    expect([5, 6, 7].map((k) => moneyAxis('USD', k * 250000, 'en', 250000))).toEqual(['$1.25M', '$1.5M', '$1.75M'])
    expect(moneyAxis('USD', 0.15)).toBe('$0.15')
    expect(countAxis(0.5)).toBe('')
    expect(countAxis(12000)).toBe('12K')
  })
})
