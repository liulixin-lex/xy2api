import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import AdminPaymentPlansView from '../AdminPaymentPlansView.vue'

const { getPlans, getConfig, getGroups } = vi.hoisted(() => ({
  getPlans: vi.fn(),
  getConfig: vi.fn(),
  getGroups: vi.fn(),
}))

vi.mock('@/api/admin/payment', () => ({
  adminPaymentAPI: {
    getPlans,
    getConfig,
  },
}))

vi.mock('@/api/admin', () => ({
  default: {
    groups: {
      getAll: getGroups,
    },
  },
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key,
    }),
  }
})

const access = ref(false)
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: access, has: () => access.value }) }))

const DataTableStub = {
  props: ['data', 'columns'],
  template: `
    <div>
      <div v-for="row in data" :key="row.id">
        <slot name="cell-price" :value="row.price" :row="row" />
      </div>
    </div>
  `,
}

describe('AdminPaymentPlansView', () => {
  beforeEach(() => {
    access.value = false
    getGroups.mockResolvedValue([])
    getConfig.mockResolvedValue({ data: {} })
    getPlans.mockResolvedValue({
      data: [
        {
          id: 1,
          name: 'CNY plan',
          group_id: 1,
          price: 499,
          original_price: 599,
          currency: 'CNY',
          validity_days: 30,
          validity_unit: 'day',
          sort_order: 0,
          for_sale: true,
          features: [],
        },
        {
          id: 2,
          name: 'Legacy plan',
          group_id: 1,
          price: 10,
          original_price: 0,
          currency: '',
          validity_days: 30,
          validity_unit: 'day',
          sort_order: 0,
          for_sale: true,
          features: [],
        },
      ],
    })
  })

  it('uses the configured currency symbol and keeps legacy prices in USD', async () => {
    const wrapper = mount(AdminPaymentPlansView, {
      global: {
        plugins: [createPinia()],
        stubs: {
          AppLayout: { template: '<div><slot /></div>' },
          DataTable: DataTableStub,
          ConfirmDialog: true,
          GroupBadge: true,
          Icon: true,
          PlanEditDialog: true,
        },
      },
    })

    await flushPromises()

    const cols = wrapper.getComponent(DataTableStub).props('columns') as { key: string; align?: string }[]
    expect(cols.map(c => c.key)).toEqual(['name', 'group_id', 'price', 'validity_days', 'for_sale', 'sort_order'])
    expect(cols.filter(c => c.align === 'right').map(c => c.key)).toEqual(['price', 'validity_days', 'sort_order'])
    expect(wrapper.text()).toContain('¥499.00CNY')
    expect(wrapper.text()).toContain('¥599.00')
    expect(wrapper.text()).toContain('$10.00')
  })
})

// Review 11 (after the owner's reference list): a plan's row actions are their icon with their word.
describe('AdminPaymentPlansView row actions (review 11)', () => {
  it('writes each authorized action with its word and drops the column when access changes', async () => {
    access.value = true
    const wrapper = mount(AdminPaymentPlansView, {
      global: {
        plugins: [createPinia()],
        stubs: {
          AppLayout: { template: '<div><slot /></div>' },
          DataTable: { props: ['data', 'columns'], template: `<div v-if="columns.some(c => c.key === 'actions')"><div v-for="row in data" :key="row.id" data-test="ops"><slot name="cell-actions" :row="row" /></div></div>` },
          ConfirmDialog: true,
          GroupBadge: true,
          Icon: true,
          PlanEditDialog: true,
        },
      },
    })
    await flushPromises()
    const ops = wrapper.findAll('[data-test="ops"]')[0].findAll('button.ld-op')
    expect(ops.map((b) => [b.classes().includes('cd-op--stack'), b.find('.cd-op__w').text()])).toEqual([[true, 'common.edit'], [true, 'common.delete']])
    access.value = false
    await flushPromises()
    expect(wrapper.find('[data-test="ops"]').exists()).toBe(false)
  })
})
