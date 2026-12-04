import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import RedeemView from '../RedeemView.vue'
import Pagination from '@/components/common/Pagination.vue'

const { redeem, getHistory, refreshUser, fetchActiveSubscriptions, showError, showWarning, showSuccess } = vi.hoisted(() => ({
  redeem: vi.fn(),
  getHistory: vi.fn(),
  refreshUser: vi.fn(),
  fetchActiveSubscriptions: vi.fn(),
  showError: vi.fn(),
  showWarning: vi.fn(),
  showSuccess: vi.fn(),
}))

vi.mock('@/api', () => ({
  redeemAPI: { redeem, getHistory },
  authAPI: { getPublicSettings: vi.fn().mockResolvedValue({}) },
}))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ user: { balance: 10, concurrency: 2 }, refreshUser }),
}))
vi.mock('@/stores/subscriptions', () => ({
  useSubscriptionStore: () => ({ fetchActiveSubscriptions }),
}))
vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError, showWarning, showSuccess }),
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

async function submitCode() {
  const wrapper = mount(RedeemView, {
    global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, Icon: true } },
  })
  await flushPromises()
  await wrapper.get('input#code').setValue(' REDEEM-CODE ')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  return wrapper
}

describe('RedeemView refresh after redemption', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    redeem.mockResolvedValue({ type: 'balance', value: 20, message: 'Code applied' })
    getHistory.mockResolvedValue({ items: [], total: 0 })
    refreshUser.mockResolvedValue({ balance: 30, concurrency: 2 })
    fetchActiveSubscriptions.mockResolvedValue([])
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each(['balance', 'concurrency', 'subscription'])(
    'keeps a successful %s redemption when profile refresh fails', async (type) => {
      redeem.mockResolvedValue({ type, value: 20, message: 'Code applied' })
      refreshUser.mockRejectedValue({ status: 503, message: 'Service unavailable' })
      getHistory.mockResolvedValueOnce({ items: [], total: 0 }).mockResolvedValueOnce({ total: 1, items: [{
        id: 1, code: 'REDEEM-CODE', type, value: 20, used_at: '2026-03-08T00:00:00Z',
      }] })

      const wrapper = await submitCode()

      expect(redeem).toHaveBeenCalledWith('REDEEM-CODE')
      expect(showError).not.toHaveBeenCalled()
      expect(showWarning).toHaveBeenCalledWith('redeem.userRefreshFailed')
      expect(showSuccess).toHaveBeenCalledWith('redeem.codeRedeemSuccess')
      expect(wrapper.text()).toContain('Code applied')
      expect(wrapper.text()).not.toContain('redeem.failedToRedeem')
      expect((wrapper.get('input#code').element as HTMLInputElement).value).toBe('')
      expect((wrapper.get('input#code').element as HTMLInputElement).disabled).toBe(false)
      expect(getHistory).toHaveBeenCalledTimes(2)
      expect(wrapper.text()).toContain('REDEEM-CODE')
      if (type === 'subscription') {
        expect(fetchActiveSubscriptions).toHaveBeenCalledWith(true)
      } else {
        expect(fetchActiveSubscriptions).not.toHaveBeenCalled()
      }
      wrapper.unmount()
    }
  )

  it('puts the subscription change, group and notes in separate cells and the validity in its own result field', async () => {
    const group = 'GPT-企业专线（不降智）'
    getHistory.mockResolvedValue({ total: 1, items: [{ id: 1, code: 'SUB', type: 'subscription', value: 30, validity_days: 30, group: { name: group }, notes: 'VIP note' }] })
    redeem.mockResolvedValue({ type: 'subscription', group_name: group, validity_days: 30, message: 'Applied' })
    const wrapper = await submitCode()
    expect(wrapper.get('[data-test="redeem-value"]').text()).toBe('redeem.subscriptionDays')
    expect(wrapper.get('[data-test="redeem-value"]').element.closest('td')?.classList.contains('text-right')).toBe(true)
    expect(wrapper.get('[data-test="redeem-group"]').text()).toBe(group)
    expect(wrapper.get('[data-test="redeem-notes"]').text()).toBe('VIP note')
    expect(wrapper.get('[data-test="redeem-result-group"]').text()).toBe(group)
    expect(wrapper.get('[data-test="redeem-result-validity"]').text()).toBe('redeem.subscriptionDays')
    wrapper.unmount()
  })

  // The record table pages with the shared pager: its page and size events drive the server request.
  function pagerOf(wrapper: ReturnType<typeof mount>) {
    const pager = () => wrapper.findComponent(Pagination)
    return {
      pager,
      async page(n: number) {
        pager().vm.$emit('update:page', n)
        await flushPromises()
      },
      async size(n: number) {
        pager().vm.$emit('update:pageSize', n)
      },
    }
  }

  it('writes no "0 / 0" over an empty history, and the range once there are records (round 11 D2)', async () => {
    getHistory.mockResolvedValue({ items: [], total: 0 })
    const empty = mount(RedeemView, { global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, Icon: true } } })
    await flushPromises()
    expect(empty.find('[data-test="redeem-range"]').exists()).toBe(false)
    expect(empty.text()).not.toContain('0 / 0')
    getHistory.mockResolvedValue({ items: [], total: 101 })
    const full = mount(RedeemView, { global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, Icon: true } } })
    await flushPromises()
    expect(full.find('[data-test="redeem-range"]').exists()).toBe(true)
  })

  it('pages on the server, changes size, and resets page and total after redeeming', async () => {
    getHistory.mockResolvedValue({ items: [], total: 101 })
    const wrapper = mount(RedeemView, {
      global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, Icon: true } },
    })
    await flushPromises()
    const p = pagerOf(wrapper)
    expect(getHistory).toHaveBeenLastCalledWith(1, 20)
    expect(p.pager().props('page')).toBe(1)
    await p.page(2)
    expect(getHistory).toHaveBeenLastCalledWith(2, 20)
    await p.page(1)
    expect(getHistory).toHaveBeenLastCalledWith(1, 20)
    await p.size(50)
    await flushPromises()
    expect(getHistory).toHaveBeenLastCalledWith(1, 50)
    await p.size(100)
    await flushPromises()
    await p.page(2)
    expect(getHistory).toHaveBeenLastCalledWith(2, 100)
    expect(p.pager().props()).toMatchObject({ page: 2, pageSize: 100, total: 101 })
    getHistory.mockResolvedValue({ items: [], total: 102 })
    await wrapper.get('input#code').setValue('NEW-CODE')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(getHistory).toHaveBeenLastCalledWith(1, 100)
    expect(p.pager().props()).toMatchObject({ page: 1, pageSize: 100, total: 102 })
    wrapper.unmount()
  })

  it('restores the loaded size and keeps rows and paging usable after a size request fails', async () => {
    const item = { id: 1, code: 'OLD-ROWS', type: 'balance', value: 20, used_at: '2026-03-08T00:00:00Z' }
    getHistory.mockResolvedValue({ items: [item], total: 61 })
    const wrapper = mount(RedeemView, {
      global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, Icon: true } },
    })
    await flushPromises()
    const p = pagerOf(wrapper)
    await p.page(2)
    let rejectRequest!: (error: Error) => void
    getHistory.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRequest = reject }))
    await p.size(50)
    expect(getHistory).toHaveBeenLastCalledWith(1, 50)
    rejectRequest(new Error('Network error'))
    await flushPromises()
    expect(p.pager().props()).toMatchObject({ page: 2, pageSize: 20, total: 61 })
    expect(wrapper.text()).toContain('OLD-ROWS')
    expect(showError).toHaveBeenCalledWith('redeem.historyLoadFailed')
    await p.page(3)
    expect(getHistory).toHaveBeenLastCalledWith(3, 20)
    await p.size(50)
    await flushPromises()
    expect(getHistory).toHaveBeenLastCalledWith(1, 50)
    expect(p.pager().props()).toMatchObject({ page: 1, pageSize: 50 })
    wrapper.unmount()
  })

  it.each(['success', 'failure'])('ignores a stale history %s after a newer size request succeeds', async (outcome) => {
    let resolveOld!: (value: unknown) => void
    let rejectOld!: (error: Error) => void
    getHistory.mockResolvedValueOnce({ items: [], total: 61 })
    const wrapper = mount(RedeemView, {
      global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, Icon: true } },
    })
    await flushPromises()
    const p = pagerOf(wrapper)
    getHistory.mockImplementationOnce(() => new Promise((resolve, reject) => {
      resolveOld = resolve
      rejectOld = reject
    }))
    // Overlapping requests: the first page size request hangs while a newer one lands.
    await p.page(2)
    getHistory.mockResolvedValue({ items: [{
      id: 2, code: 'NEW-ROWS', type: 'balance', value: 30, used_at: '2026-03-08T00:00:00Z',
    }], total: 61 })
    await p.size(50)
    await flushPromises()
    await p.page(2)
    expect(getHistory).toHaveBeenLastCalledWith(2, 50)
    if (outcome === 'success') {
      resolveOld({ items: [], total: 0 })
    } else {
      rejectOld(new Error('Stale network error'))
    }
    await flushPromises()
    expect(wrapper.text()).toContain('NEW-ROWS')
    expect(p.pager().props()).toMatchObject({ page: 2, pageSize: 50, total: 61 })
    expect(showError).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('shows no pager for an empty history', async () => {
    const wrapper = await submitCode()
    expect(wrapper.findComponent(Pagination).exists()).toBe(false)
    expect(wrapper.text()).toContain('redeem.historyWillAppear')
    wrapper.unmount()
  })

  it('finishes normally without a warning when profile refresh succeeds', async () => {
    const wrapper = await submitCode()

    expect(refreshUser).toHaveBeenCalledOnce()
    expect(showWarning).not.toHaveBeenCalled()
    expect(showError).not.toHaveBeenCalled()
    expect(showSuccess).toHaveBeenCalledWith('redeem.codeRedeemSuccess')
    expect((wrapper.get('input#code').element as HTMLInputElement).value).toBe('')
    wrapper.unmount()
  })

  it('preserves the existing subscription refresh warning after successful redemption', async () => {
    redeem.mockResolvedValue({ type: 'subscription', value: 20, message: 'Code applied' })
    fetchActiveSubscriptions.mockRejectedValue(new Error('Network Error'))
    const wrapper = await submitCode()

    expect(showWarning).toHaveBeenCalledWith('redeem.subscriptionRefreshFailed')
    expect(showError).not.toHaveBeenCalled()
    expect(showSuccess).toHaveBeenCalledWith('redeem.codeRedeemSuccess')
    expect(getHistory).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('keeps the code and reports failure when the redemption request itself fails', async () => {
    redeem.mockRejectedValue({ response: { data: { detail: 'Invalid code' } } })
    const wrapper = await submitCode()

    expect(showError).toHaveBeenCalledWith('redeem.redeemFailed')
    expect(wrapper.text()).toContain('Invalid code')
    expect(wrapper.text()).not.toContain('Code applied')
    expect((wrapper.get('input#code').element as HTMLInputElement).value).toBe(' REDEEM-CODE ')
    expect(refreshUser).not.toHaveBeenCalled()
    expect(fetchActiveSubscriptions).not.toHaveBeenCalled()
    expect(getHistory).toHaveBeenCalledOnce()
    expect(showSuccess).not.toHaveBeenCalled()
    expect(showWarning).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
