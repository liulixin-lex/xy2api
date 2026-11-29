import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import AffiliateView from '../AffiliateView.vue'

const { getAffiliateDetail, transferAffiliateQuota } = vi.hoisted(() => ({
  getAffiliateDetail: vi.fn(),
  transferAffiliateQuota: vi.fn(),
}))

vi.mock('@/api/user', () => ({
  default: { getAffiliateDetail, transferAffiliateQuota },
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }),
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ refreshUser: vi.fn().mockResolvedValue(undefined) }),
}))

vi.mock('@/composables/useClipboard', () => ({
  useClipboard: () => ({ copyToClipboard: vi.fn() }),
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

function detailWith(quota: number) {
  return {
    user_id: 1,
    aff_code: 'code-1',
    inviter_id: null,
    aff_count: 2,
    aff_quota: quota,
    aff_frozen_quota: 0,
    aff_history_quota: 30,
    effective_rebate_rate_percent: 10,
    invitees: [],
  }
}

function mountView() {
  return mount(AffiliateView, {
    global: {
      stubs: {
        AppLayout: { template: '<main><slot /></main>' },
        // The page bar sends its actions to the shell header; keep them in the tree here.
        PageBar: { template: '<div><slot name="actions" /></div>' },
        Icon: true,
      },
    },
  })
}

describe('AffiliateView · a late refresh after a transfer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('keeps the transferred quota at zero and the button closed when an older read lands last', async () => {
    getAffiliateDetail.mockResolvedValueOnce(detailWith(12))
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.get('.af-transfer__v').text()).toBe('$12.00')

    let releaseOldRead!: (value: ReturnType<typeof detailWith>) => void
    getAffiliateDetail.mockImplementationOnce(() => new Promise((resolve) => { releaseOldRead = resolve }))
    await wrapper.get('[data-test="affiliate-refresh"]').trigger('click')

    transferAffiliateQuota.mockResolvedValueOnce({ transferred_quota: 12 })
    getAffiliateDetail.mockResolvedValueOnce(detailWith(0))
    await wrapper.get('[data-test="affiliate-transfer"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('.af-transfer__v').text()).toBe('$0.00')
    expect(wrapper.get('[data-test="affiliate-transfer"]').attributes('disabled')).toBeDefined()

    // The refresh that started before the transfer answers with the old quota.
    releaseOldRead(detailWith(12))
    await flushPromises()

    expect(wrapper.get('.af-transfer__v').text()).toBe('$0.00')
    expect(wrapper.get('[data-test="affiliate-transfer"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="affiliate-transfer-empty"]').exists()).toBe(true)
    expect(transferAffiliateQuota).toHaveBeenCalledTimes(1)
  })
})
