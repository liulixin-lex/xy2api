import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import PlanDrawer from '../PlanDrawer.vue'
import type { SubscriptionPlan } from '@/types/payment'
import type { AdminGroup } from '@/types'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

const UiDrawerStub = { props: ['open', 'title'], template: '<div><slot name="header" /><slot /></div>' }
const plan: SubscriptionPlan = {
  id: 3,
  group_id: 8,
  name: 'Pro monthly',
  description: 'For teams',
  price: 49,
  original_price: 59,
  currency: 'CNY',
  validity_days: 1,
  validity_unit: 'months',
  features: ['Priority', 'Long context'],
  for_sale: false,
  sort_order: 2
}
const group = { id: 8, name: 'Pro', platform: 'openai', rate_multiplier: 1.5, daily_limit_usd: 10, weekly_limit_usd: null, monthly_limit_usd: 200 } as unknown as AdminGroup

describe('PlanDrawer', () => {
  it("lists the plan's group with its limits and its features, with edit and delete for editors", async () => {
    const wrapper = mount(PlanDrawer, {
      props: { open: true, plan, ids: [1, 3], groups: [group], canEdit: true },
      global: { stubs: { UiDrawer: UiDrawerStub, Icon: true } }
    })
    const text = wrapper.text()
    expect(text).toContain('¥49.00')
    expect(text).toContain('Pro · openai · 1.5x')
    expect(text).toContain('admin.plansDesk.perDay $10 · admin.plansDesk.perWeek payment.admin.unlimited · admin.plansDesk.perMonth $200')
    expect(wrapper.findAll('[data-test="plan-drawer-features"] li').map((li) => li.text())).toEqual(['Priority', 'Long context'])
    await wrapper.get('[data-test="plan-drawer-delete"]').trigger('click')
    expect(wrapper.emitted('delete')?.[0]?.[0]).toMatchObject({ id: 3 })

    await wrapper.setProps({ canEdit: false })
    expect(wrapper.find('[data-test="plan-drawer-edit"]').exists()).toBe(false)
  })
})
