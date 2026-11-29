import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ProfileTotpCard from '../ProfileTotpCard.vue'

const { getStatus } = vi.hoisted(() => ({ getStatus: vi.fn() }))

vi.mock('@/api', () => ({
  totpAPI: { getStatus },
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

function mountCard() {
  return mount(ProfileTotpCard, {
    global: {
      stubs: {
        SettingsSection: { template: '<section><slot /></section>' },
        SettingsRow: { template: '<div><slot /></div>' },
        TotpSetupModal: true,
      },
    },
  })
}

describe('ProfileTotpCard · the status read fails', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('says the read failed and offers a retry, never "not enabled" or the enable button', async () => {
    getStatus.mockRejectedValueOnce(new Error('network'))
    const wrapper = mountCard()
    await flushPromises()

    expect(wrapper.get('[data-testid="profile-totp-state"]').text()).toBe('profile.totp.statusLoadFailed')
    expect(wrapper.text()).not.toContain('profile.totp.notEnabled')
    expect(wrapper.find('[data-testid="profile-totp-enable"]').exists()).toBe(false)
    // The page's danger section (turn 2FA off) needs a known status too.
    expect(wrapper.emitted('status')?.at(-1)).toEqual([null])

    getStatus.mockResolvedValueOnce({ enabled: true, enabled_at: 1700000000, feature_enabled: true })
    await wrapper.get('[data-testid="profile-totp-retry"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="profile-totp-state"]').text()).toBe('profile.totp.enabled')
    expect(wrapper.find('[data-testid="profile-totp-retry"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="profile-totp-enable"]').exists()).toBe(false)
    expect(wrapper.emitted('status')?.at(-1)).toEqual([{ enabled: true, enabled_at: 1700000000, feature_enabled: true }])
  })

  it('opens the enable entry only after a read that says 2FA is off', async () => {
    getStatus.mockResolvedValueOnce({ enabled: false, feature_enabled: true })
    const wrapper = mountCard()
    await flushPromises()

    expect(wrapper.get('[data-testid="profile-totp-state"]').text()).toBe('profile.totp.notEnabled')
    expect(wrapper.find('[data-testid="profile-totp-enable"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="profile-totp-retry"]').exists()).toBe(false)
  })
})
