import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import AffiliateView from '../AffiliateView.vue'

const { copyToClipboard, getAffiliateDetail } = vi.hoisted(() => ({
  copyToClipboard: vi.fn(),
  getAffiliateDetail: vi.fn(),
}))

vi.mock('@/api/user', () => ({
  default: {
    getAffiliateDetail,
    transferAffiliateQuota: vi.fn(),
  },
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({
    showError: vi.fn(),
    showSuccess: vi.fn(),
  }),
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    refreshUser: vi.fn(),
  }),
}))

vi.mock('@/composables/useClipboard', () => ({
  useClipboard: () => ({ copyToClipboard }),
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

describe('AffiliateView', () => {
  const affiliateCode = 'affiliate-code-that-is-long-enough-to-overflow-a-mobile-viewport'

  beforeEach(() => {
    vi.clearAllMocks()
    copyToClipboard.mockResolvedValue(true)
    getAffiliateDetail.mockResolvedValue({
      user_id: 1,
      aff_code: affiliateCode,
      inviter_id: null,
      aff_count: 0,
      aff_quota: 0,
      aff_frozen_quota: 0,
      aff_history_quota: 0,
      effective_rebate_rate_percent: 10,
      invitees: [],
    })
  })

  it('writes no "0" over an empty invitee list (round 11 D2: its one line says so)', async () => {
    const wrapper = mount(AffiliateView, { global: { stubs: { AppLayout: { template: '<main><slot /></main>' }, Icon: true } } })
    await flushPromises()
    expect(wrapper.find('.af-list .pd-tools__range').exists()).toBe(false)
  })

  it('writes the code and the link whole and says "copied" in place on each button', async () => {
    const wrapper = mount(AffiliateView, {
      global: {
        stubs: {
          AppLayout: { template: '<main><slot /></main>' },
          Icon: true,
        },
      },
    })

    await flushPromises()

    const values = wrapper.findAll('code')
    expect(values).toHaveLength(2)
    expect(values[0].text()).toBe(affiliateCode)
    for (const value of values) {
      expect(value.classes()).toEqual(['pd-copy__v'])
    }

    const code = wrapper.get('[data-test="affiliate-copy-code"]')
    const link = wrapper.get('[data-test="affiliate-copy-link"]')
    expect(code.get('.pd-copy__w > span:not(.is-off)').text()).toBe('affiliate.copyCode')
    // Round 11 D2: inside the value's framed field the copy is a ghost button, not a second framed box
    for (const button of [code, link]) {
      expect(button.classes()).toContain('btn--ghost')
      expect(button.classes()).not.toContain('btn--secondary')
    }

    await code.trigger('click')
    await flushPromises()
    expect(code.get('.pd-copy__w > span:not(.is-off)').text()).toBe('common.copied')
    expect(code.classes()).toContain('is-done')
    expect(link.get('.pd-copy__w > span:not(.is-off)').text()).toBe('affiliate.copyLink')

    await link.trigger('click')
    await flushPromises()
    expect(link.get('.pd-copy__w > span:not(.is-off)').text()).toBe('common.copied')
    expect(code.get('.pd-copy__w > span:not(.is-off)').text()).toBe('affiliate.copyCode')

    // The button answers in place: no toast message goes with the copy (4E).
    expect(copyToClipboard).toHaveBeenNthCalledWith(1, affiliateCode)
    expect(copyToClipboard).toHaveBeenNthCalledWith(2, `${window.location.origin}/register?aff=${encodeURIComponent(affiliateCode)}`)
  })

  it('keeps the button as it was when the copy fails', async () => {
    copyToClipboard.mockResolvedValue(false)
    const wrapper = mount(AffiliateView, {
      global: { stubs: { AppLayout: { template: '<main><slot /></main>' }, Icon: true } },
    })
    await flushPromises()
    const code = wrapper.get('[data-test="affiliate-copy-code"]')
    await code.trigger('click')
    await flushPromises()
    expect(code.get('.pd-copy__w > span:not(.is-off)').text()).toBe('affiliate.copyCode')
  })
})
