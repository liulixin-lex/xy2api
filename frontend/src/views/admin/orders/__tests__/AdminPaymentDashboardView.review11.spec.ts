import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AdminPaymentDashboardView from '../AdminPaymentDashboardView.vue'

const api = vi.hoisted(() => ({ getDashboard: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<object>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: ref('en') })
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
enableAutoUnmount(afterEach)

const KpiBand = {
  props: ['cells'],
  template: '<div><div v-for="c in cells" :key="c.id" class="cell" :data-id="c.id"><span class="kpi__sub"><slot :name="`sub-${c.id}`" /></span></div></div>'
}
const stats = {
  total_amount: { CNY: 1200 }, total_count: 12, today_amount: { CNY: 100 }, today_count: 1, avg_amount: { CNY: 100 },
  daily_series: [], payment_methods: [{ type: 'wxpay', count: 3, amount: { CNY: 30 } }, { type: 'alipay', count: 9, amount: { CNY: 90 } }], top_users: {}
}
const stubs = { AppLayout: { template: '<main><slot/></main>' }, PageBar: true, UiPaper: { template: '<section><slot/></section>' }, KpiBand, AreaChart: true, HBar: { props: ['color'], template: '<i class="hbar" :data-color="color" />' }, RankBars: true }

describe('payment overview (review 11)', () => {
  // The 980t load shifted the chart and the breakdowns by a line when the figures arrived (CLS 0.069): the band's
  // sub lines hold their line before the first answer.
  it('holds every sub line before the first answer and fills it after', async () => {
    let resolve!: (v: unknown) => void
    api.getDashboard.mockReturnValue(new Promise((r) => (resolve = r)))
    const w = mount(AdminPaymentDashboardView, { global: { stubs } })
    await flushPromises()
    for (const id of ['revenue', 'orders', 'today']) expect(w.get(`.cell[data-id="${id}"] .kpi__sub`).text()).toBe('​')
    resolve({ data: stats })
    await flushPromises()
    expect(w.findAll('[data-test="pay-sub-hold"]')).toHaveLength(0)
    expect(w.get('.cell[data-id="orders"] .kpi__sub').text()).toContain('admin.payDesk.today')
  })

  it('keeps counts separate and exposes all amounts when a method has more than two currencies', async () => {
    api.getDashboard.mockResolvedValue({ data: { ...stats, payment_methods: [{ type: 'alipay', count: 4, amount: { USD: 12, CNY: 30, EUR: 14 } }] } })
    const w = mount(AdminPaymentDashboardView, { global: { stubs } })
    await flushPromises()
    const amounts = w.get('[data-test="pay-method-amounts"]')
    expect(amounts.findAll('.pd-methods__amt')).toHaveLength(1)
    expect(amounts.find('[data-test="pay-method-count"]').exists()).toBe(false)
    expect(w.get('[data-test="pay-method-count"]').text()).toBe('admin.payDesk.ordersN')
    await amounts.get('button').trigger('click')
    const labels = [...document.querySelectorAll('[role="tooltip"] dt')].map(el => el.textContent)
    expect(labels).toEqual(['CNY', 'EUR', 'USD'])
  })

  // The methods' share bars take the method's hue (the same as its tag on the orders list); round 11 D1: the name beside
  // the bar stays in the body ink, the hue said once per line.
  it('colours each payment method in its hue, on its bar alone', async () => {
    api.getDashboard.mockResolvedValue({ data: stats })
    const w = mount(AdminPaymentDashboardView, { global: { stubs } })
    await flushPromises()
    const names = w.findAll('[data-test="pay-method-name"]')
    expect(names.map((n) => n.attributes('data-cat'))).toEqual([undefined, undefined])
    expect(names.map((n) => n.classes())).toEqual([['pd-methods__name'], ['pd-methods__name']])
    expect(w.findAll('.hbar').map((b) => b.attributes('data-color'))).toEqual(['var(--cat-1)', 'var(--cat-7)'])
  })
})
