import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import AdminAffiliateRecordsTable from '../AdminAffiliateRecordsTable.vue'
import { PageBarStub } from '../../__tests__/accountsViewStubs'

const { listInviteRecords, listRebateRecords, listTransferRecords, getUserOverview } = vi.hoisted(() => ({
  listInviteRecords: vi.fn(),
  listRebateRecords: vi.fn(),
  listTransferRecords: vi.fn(),
  getUserOverview: vi.fn(),
}))

vi.mock('@/api/admin/affiliates', () => {
  const affiliatesAPI = { listInviteRecords, listRebateRecords, listTransferRecords, getUserOverview }
  return { affiliatesAPI, default: affiliatesAPI }
})

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }),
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

const TablePageLayoutStub = {
  template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>',
}

const DataTableStub = {
  props: ['columns', 'data'],
  template: `
    <table>
      <tr v-for="(row, index) in data" :key="index" :data-test="'row-' + index">
        <td v-for="column in columns" :key="column.key" :data-test="'cell-' + column.key">
          <slot :name="'cell-' + column.key" :row="row" />
        </td>
      </tr>
    </table>
  `,
}

const WithdrawDialogStub = {
  name: 'AffiliateOfflineWithdrawDialog',
  props: ['show'],
  emits: ['close', 'success'],
  template: '<div data-test="withdraw-dialog" :data-show="String(show)" />',
}

function mountTable(type: 'invites' | 'rebates' | 'transfers') {
  return mount(AdminAffiliateRecordsTable, {
    props: { type },
    global: {
      stubs: {
        AppLayout: { template: '<main><slot /></main>' },
        PageBar: PageBarStub,
        TablePageLayout: TablePageLayoutStub,
        DataTable: DataTableStub,
        Pagination: true,
        Icon: true,
        OrderStatusBadge: true,
        BaseDialog: true,
        AffiliateOfflineWithdrawDialog: WithdrawDialogStub,
      },
    },
  })
}

function page<T>(items: T[]) {
  return { items, total: items.length, page: 1, page_size: 20, pages: 1 }
}

describe('AdminAffiliateRecordsTable', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it.each([
    ['invites', ['inviter', 'inviter_id', 'invitee', 'invitee_id', 'aff_code', 'total_rebate', 'created_at'], ['total_rebate']],
    ['rebates', ['order', 'out_trade_no', 'inviter', 'invitee', 'order_amount', 'pay_amount', 'rebate_amount', 'payment_type', 'order_status', 'created_at'], ['order_amount', 'pay_amount', 'rebate_amount']],
    ['transfers', ['user', 'user_id', 'action', 'amount', 'balance_after', 'available_quota_after', 'frozen_quota_after', 'history_quota_after', 'created_at'], ['amount', 'balance_after', 'available_quota_after', 'frozen_quota_after', 'history_quota_after']]
  ] as const)('uses the approved default columns and amount alignment for %s', async (type, keys, amounts) => {
    for (const list of [listInviteRecords, listRebateRecords, listTransferRecords]) list.mockResolvedValue(page([]))
    const wrapper = mountTable(type)
    await flushPromises()
    const columns = wrapper.getComponent(DataTableStub).props('columns') as { key: string; align?: string }[]
    expect(columns.map(c => c.key)).toEqual(keys)
    expect(columns.filter(c => c.align === 'right').map(c => c.key)).toEqual(amounts)
    wrapper.unmount()
  })

  it('renders non-order rebate accruals with empty order fields', async () => {
    listRebateRecords.mockResolvedValue(page([
      {
        order_id: null,
        out_trade_no: '',
        inviter_id: 1,
        inviter_email: 'inviter@example.com',
        inviter_username: 'inviter',
        invitee_id: 2,
        invitee_email: 'invitee@example.com',
        invitee_username: 'invitee',
        order_amount: null,
        pay_amount: null,
        rebate_amount: 2,
        payment_type: '',
        order_status: '',
        created_at: '2026-09-17T08:00:00Z',
      },
    ]))

    const wrapper = mountTable('rebates')
    await flushPromises()

    const row = wrapper.get('[data-test="row-0"]')
    // Empty cells read as the shared light "—".
    for (const key of ['order', 'order_amount', 'pay_amount', 'payment_type', 'order_status']) {
      expect(row.get(`[data-test="cell-${key}"]`).text()).toBe('—')
      expect(row.find(`[data-test="cell-${key}"] [data-test="cell-empty"]`).exists()).toBe(true)
    }
    expect(row.get('[data-test="cell-rebate_amount"]').text()).toBe('$2.00')
    expect(wrapper.find('[data-test="affiliate-withdraw-open"]').exists()).toBe(false)
  })

  it('lists offline withdrawals next to balance transfers with their type', async () => {
    listTransferRecords.mockResolvedValue(page([
      {
        ledger_id: 11,
        action: 'withdraw',
        user_id: 42,
        user_email: 'inviter@example.com',
        username: 'inviter',
        amount: 12.5,
        balance_after: 5.5,
        available_quota_after: 7.5,
        frozen_quota_after: 0,
        history_quota_after: 30,
        snapshot_available: true,
        created_at: '2026-09-17T08:00:00Z',
      },
      {
        ledger_id: 10,
        action: 'transfer',
        user_id: 42,
        user_email: 'inviter@example.com',
        username: 'inviter',
        amount: 3,
        balance_after: 5.5,
        available_quota_after: 20,
        frozen_quota_after: 0,
        history_quota_after: 30,
        snapshot_available: true,
        created_at: '2026-09-16T08:00:00Z',
      },
    ]))

    const wrapper = mountTable('transfers')
    await flushPromises()

    const withdrawRow = wrapper.get('[data-test="row-0"]')
    expect(withdrawRow.get('[data-test="cell-action"]').text()).toBe('admin.affiliates.outflowTypes.withdraw')
    expect(withdrawRow.get('[data-test="cell-amount"]').text()).toBe('$12.50')

    const transferRow = wrapper.get('[data-test="row-1"]')
    expect(transferRow.get('[data-test="cell-action"]').text()).toBe('admin.affiliates.outflowTypes.transfer')
  })

  it('opens the offline withdrawal dialog and reloads the first page after recording', async () => {
    listTransferRecords.mockResolvedValue(page([]))

    const wrapper = mountTable('transfers')
    await flushPromises()
    expect(listTransferRecords).toHaveBeenCalledTimes(1)

    const button = wrapper.get('[data-test="affiliate-withdraw-open"]')
    expect(button.text()).toBe('admin.affiliates.withdraw.button')
    await button.trigger('click')
    expect(wrapper.get('[data-test="withdraw-dialog"]').attributes('data-show')).toBe('true')

    wrapper.findComponent(WithdrawDialogStub).vm.$emit('success', { ledger_id: 12 })
    await flushPromises()

    expect(wrapper.get('[data-test="withdraw-dialog"]').attributes('data-show')).toBe('false')
    expect(listTransferRecords).toHaveBeenCalledTimes(2)
    expect(listTransferRecords.mock.calls[1][0]).toMatchObject({ page: 1 })
  })
  it("opens the drawer with the clicked user's affiliate overview", async () => {
    listInviteRecords.mockResolvedValue(page([
      {
        inviter_id: 1,
        inviter_email: 'inviter@example.com',
        inviter_username: 'inviter',
        invitee_id: 2,
        invitee_email: 'invitee@example.com',
        invitee_username: 'invitee',
        aff_code: 'ABC',
        total_rebate: 3,
        created_at: '2026-09-17T08:00:00Z',
      },
    ]))
    getUserOverview.mockResolvedValue({ user_id: 2, email: 'invitee@example.com', username: 'invitee', aff_code: 'XYZ', rebate_rate_percent: 10, invited_count: 4, rebated_invitee_count: 1, available_quota: 2, history_quota: 5 })

    const wrapper = mountTable('invites')
    await flushPromises()
    const users = wrapper.findAll('[data-test="affiliate-user"]')
    expect(users.map((button) => button.text())).toEqual(['inviter@example.com', 'invitee@example.com'])
    await users[1].trigger('click')
    await flushPromises()
    expect(getUserOverview).toHaveBeenCalledWith(2)
    wrapper.unmount()
  })
})

// Review 11 (P3-06): the rebate's payment method and the outflow's kind are tags in their hues (the same map as the
// orders list), not neutral words beside a coloured status.
describe('AdminAffiliateRecordsTable kinds (review 11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })
  it('tags the payment method of a rebate in its hue', async () => {
    listRebateRecords.mockResolvedValue(page([
      { inviter_id: 1, inviter_email: 'a@example.com', invitee_id: 2, invitee_email: 'b@example.com', order_id: 9, payment_type: 'wxpay', order_status: 'COMPLETED', order_amount: 10, pay_amount: 10, rebate_amount: 1, created_at: '2026-01-01T00:00:00Z' },
      { inviter_id: 1, inviter_email: 'a@example.com', invitee_id: 3, invitee_email: 'c@example.com', order_id: 10, payment_type: 'alipay', order_status: 'COMPLETED', order_amount: 10, pay_amount: 10, rebate_amount: 1, created_at: '2026-01-01T00:00:00Z' },
    ]))
    const wrapper = mountTable('rebates')
    await flushPromises()
    const tags = wrapper.findAll('[data-test="affiliate-method"]')
    expect(tags.map((t) => [t.classes(), t.attributes('data-cat')])).toEqual([[['cat-tag'], '7'], [['cat-tag'], '1']])
  })
  it('tags a transfer into the balance and an offline withdrawal apart', async () => {
    listTransferRecords.mockResolvedValue(page([
      { user_id: 1, user_email: 'a@example.com', action: 'transfer', amount: 1, created_at: '2026-01-01T00:00:00Z' },
      { user_id: 2, user_email: 'b@example.com', action: 'withdraw', amount: 2, created_at: '2026-01-01T00:00:00Z' },
    ]))
    const wrapper = mountTable('transfers')
    await flushPromises()
    expect(wrapper.findAll('[data-test="affiliate-outflow"]').map((t) => t.attributes('data-cat'))).toEqual(['3', '5'])
  })
})
