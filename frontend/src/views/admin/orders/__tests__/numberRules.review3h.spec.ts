import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import AdminRefundDialog from '@/components/admin/payment/AdminRefundDialog.vue'
import PlanEditDialog from '../PlanEditDialog.vue'
import { numberIssue } from '@/components/admin/listDesk/numberRules'
import type { PaymentOrder } from '@/types/payment'

const api = vi.hoisted(() => ({ createPlan: vi.fn(), updatePlan: vi.fn(), showError: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: { createPlan: api.createPlan, updatePlan: api.updatePlan } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: api.showError, showSuccess: vi.fn() }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }))
enableAutoUnmount(afterEach)

const BaseDialogStub = defineComponent({ name: 'BaseDialog', props: { show: Boolean }, template: '<div v-if="show"><slot /><slot name="footer" /></div>' })
const SelectStub = defineComponent({ name: 'SelectStub', props: ['modelValue', 'options'], emits: ['update:modelValue'], template: '<select :value="modelValue ?? \'\'" @change="$emit(\'update:modelValue\', Number($event.target.value))"><option value=""></option><option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option></select>' })
const order: PaymentOrder = { id: 1, user_id: 10, amount: 100, pay_amount: 100, fee_rate: 0, payment_type: 'stripe', out_trade_no: 'o-1', status: 'COMPLETED', order_type: 'balance', created_at: '2026-09-01', expires_at: '2026-09-02', refund_amount: 0 }

beforeEach(() => Object.values(api).forEach((fn) => fn.mockReset()))

describe('number rules (3H review fixes)', () => {
  it('3H-1 #13 checks min, max and the step grid in whole step units', () => {
    const t = (key: string) => key
    expect(numberIssue(0.001, { min: 0.01, step: 0.01 }, t)).toBe('admin.listDesk.number.min')
    expect(numberIssue(1.005, { min: 0.01, step: 0.01 }, t)).toBe('admin.listDesk.number.decimals')
    expect(numberIssue(0.07, { min: 0.01, step: 0.01 }, t)).toBe('')
    expect(numberIssue(19.99, { min: 0, step: 0.01 }, t)).toBe('')
    expect(numberIssue(1.5, { min: 1, step: 1 }, t)).toBe('admin.listDesk.number.integer')
    expect(numberIssue(-7, { min: 0, step: 0.01, optional: true }, t)).toBe('admin.listDesk.number.min')
    expect(numberIssue('', { min: 0, optional: true }, t)).toBe('')
    expect(numberIssue('', { min: 1 }, t)).toBe('admin.listDesk.number.required')
  })

  it('3H-1 #13 the refund dialog refuses a third decimal in place', async () => {
    const w = mount(AdminRefundDialog, { props: { show: false, order }, global: { stubs: { BaseDialog: BaseDialogStub } } })
    await w.setProps({ show: true })
    await w.get('#refund-amount').setValue('0.001')
    await w.get('#refund-reason').setValue('review')
    await w.get('form').trigger('submit')
    await w.get('#refund-amount').setValue('5.555')
    await w.get('form').trigger('submit')
    expect(w.emitted('confirm')).toBeUndefined()
    await w.get('#refund-amount').setValue('5.55')
    await w.get('form').trigger('submit')
    expect(w.emitted('confirm')?.[0][0]).toMatchObject({ amount: 5.55 })
  })

  it('3H-1 #13 the plan dialog sends no price, original price or validity off its input\'s rules', async () => {
    const w = mount(PlanEditDialog, { props: { show: true, plan: null, groups: [{ id: 1, name: 'G', platform: 'openai', subscription_type: 'subscription' } as never], paymentConfig: null }, global: { stubs: { BaseDialog: BaseDialogStub, Select: SelectStub, Icon: true, GroupBadge: true } } })
    await w.get('#plan-name').setValue('Pro')
    await w.findAll('select')[0].setValue('1')
    await w.get('#plan-description').setValue('d')
    const tries: Array<[string, string]> = [['#plan-price', '0.001'], ['#plan-original', '-7'], ['#plan-validity', '1.5']]
    for (const [field, bad] of tries) {
      await w.get('#plan-price').setValue('9.99')
      await w.get('#plan-original').setValue('0')
      await w.get('#plan-validity').setValue('30')
      await w.get(field).setValue(bad)
      await w.get('form').trigger('submit')
      await flushPromises()
    }
    expect(api.createPlan).not.toHaveBeenCalled()
    await w.get('#plan-validity').setValue('30')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.createPlan).toHaveBeenCalledTimes(1)
    expect(api.createPlan.mock.calls[0][0]).toMatchObject({ price: 9.99, original_price: 0, validity_days: 30 })
  })
})
