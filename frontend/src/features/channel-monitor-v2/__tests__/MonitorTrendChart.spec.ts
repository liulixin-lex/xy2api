import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import MonitorTrendChart from '../MonitorTrendChart.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, locale: { value: 'en' } }) }
})

const AreaChartStub = {
  name: 'AreaChart',
  props: { data: Object, group: String, mode: String },
  emits: ['read', 'cursor'],
  template: '<div data-test="area" />',
}

function point(i: number, errorRate: number, cacheRate: number, p50: number | null) {
  return {
    bucket_start: new Date(Date.UTC(2026, 10, 29, 4, i)).toISOString(),
    metrics: { error_rate: errorRate, cache_rate: cacheRate, ttft: p50 == null ? null : { p50_ms: p50 } },
    health: {},
  }
}

function mountChart(n = 10) {
  const trend = Array.from({ length: n }, (_, i) => point(i, 0.02, 0.4, 600))
  return mount(MonitorTrendChart, {
    props: { trend: trend as never, coverage: { bucket_seconds: 60 } as never },
    global: { stubs: { AreaChart: AreaChartStub, SettingsHint: true, EmptyState: true } },
  })
}

describe('MonitorTrendChart (components/viz)', () => {
  it('两张图共用一个光标组:比率(错误率为主线、缓存叠加)在上,首 Token P50 在下,颜色取主题令牌', () => {
    const charts = mountChart().findAllComponents(AreaChartStub)
    expect(charts).toHaveLength(2)
    const [rates, ttft] = charts.map((c) => c.props('data') as { values: unknown[]; color: string; overlays?: Array<{ color: string }> })
    expect(charts[0].props('group')).toBe(charts[1].props('group'))
    expect(rates.color).toBe('var(--err)')
    expect(rates.overlays?.[0].color).toBe('var(--m-cache)')
    expect(ttft.color).toBe('var(--m-request)')
    expect(rates.values).toHaveLength(10)
  })

  it('读数行:静止时读最新一格,光标读到哪一格就显示哪一格', async () => {
    const trend = [point(0, 0.1, 0.5, 900), point(1, 0.1, 0.5, 900), point(2, 0.1, 0.5, 900), point(3, 0, 0.2, 300), point(4, 0, 0.2, 300)]
    const wrapper = mount(MonitorTrendChart, {
      props: { trend: trend as never, coverage: { bucket_seconds: 60 } as never },
      global: { stubs: { AreaChart: AreaChartStub, SettingsHint: true, EmptyState: true } },
    })
    const read = () => wrapper.find('[data-testid="trend-read"]').text()
    expect(read()).toContain('300ms')
    wrapper.findAllComponents(AreaChartStub)[1].vm.$emit('read', 1, 'pointer')
    await nextTick()
    expect(read()).toContain('900ms')
    wrapper.findAllComponents(AreaChartStub)[0].vm.$emit('cursor', null)
    await nextTick()
    expect(read()).toContain('300ms')
  })

  it('滚轮在页面一侧缩放时间窗:交给图的桶变少,重置后回到全部;换了数据缩放归位', async () => {
    const wrapper = mountChart(40)
    const values = () => (wrapper.findAllComponents(AreaChartStub)[0].props('data') as { values: unknown[] }).values.length
    await wrapper.find('.v2-trend').trigger('wheel', { deltaY: -400 })
    expect(values()).toBeLessThan(40)
    expect(wrapper.findAllComponents(AreaChartStub)[0].props('mode')).toBe('none')
    await wrapper.find('button.btn').trigger('click')
    expect(values()).toBe(40)

    await wrapper.find('.v2-trend').trigger('wheel', { deltaY: -400 })
    await wrapper.setProps({ trend: Array.from({ length: 30 }, (_, i) => point(i, 0, 0.3, 500)) as never })
    expect(values()).toBe(30)
  })
})
