import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import type { SubscriptionPlan } from '@/types/payment'
import { planUnit } from '../planUnit'
import PlanDrawer from '../PlanDrawer.vue'
import AdminPaymentPlansView from '../AdminPaymentPlansView.vue'

const { getPlans, getConfig, getGroups } = vi.hoisted(() => ({ getPlans: vi.fn(), getConfig: vi.fn(), getGroups: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: { getPlans, getConfig } }))
vi.mock('@/api/admin', () => ({ default: { groups: { getAll: getGroups } } }))
vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

// The database default (and older plans) store the singular "day"; billing reads week/weeks ×7, month/months ×30,
// everything else as days (psComputeValidityDays). Review 10: the plan list showed "30 payment.admin.day".
const plan = (validity_unit: string): SubscriptionPlan => ({
  id: 1, group_id: 1, name: 'Legacy plan', description: '', price: 10, currency: '', validity_days: 30, validity_unit,
  features: [], for_sale: true, sort_order: 0,
})

describe('plan validity unit (review 10)', () => {
  it('reads the stored unit as the billing does', () => {
    expect(planUnit('day')).toBe('days')
    expect(planUnit('days')).toBe('days')
    expect(planUnit('Week')).toBe('weeks')
    expect(planUnit('months')).toBe('months')
    expect(planUnit('month')).toBe('months')
    expect(planUnit('')).toBe('days')
    expect(planUnit(undefined)).toBe('days')
    expect(planUnit('fortnight')).toBe('days')
  })

  it('the plan list names the singular unit with the form\'s key, never a raw key', async () => {
    getGroups.mockResolvedValue([])
    getConfig.mockResolvedValue({ data: {} })
    getPlans.mockResolvedValue({ data: [plan('day'), { ...plan('month'), id: 2 }] })
    const DataTableStub = {
      props: ['data'],
      template: '<div><div v-for="row in data" :key="row.id" data-test="validity"><slot name="cell-validity_days" :value="row.validity_days" :row="row" /></div></div>',
    }
    const wrapper = mount(AdminPaymentPlansView, {
      global: {
        plugins: [createPinia()],
        stubs: { AppLayout: { template: '<div><slot /></div>' }, DataTable: DataTableStub, ConfirmDialog: true, GroupBadge: true, Icon: true, PlanEditDialog: true },
      },
    })
    await flushPromises()
    expect(wrapper.findAll('[data-test="validity"]').map((cell) => cell.text())).toEqual(['30 payment.admin.days', '30 payment.admin.months'])
  })

  it('the drawer does the same', () => {
    const wrapper = mount(PlanDrawer, {
      props: { open: true, plan: plan('week'), ids: [1], groups: [], canEdit: false },
      global: { stubs: { UiDrawer: { template: '<div><slot name="header" /><slot /></div>' }, Icon: true } },
    })
    expect(wrapper.text()).toContain('30 payment.admin.weeks')
    expect(wrapper.text()).not.toContain('payment.admin.week ')
  })
})
