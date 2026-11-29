import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import TotpLoginModal from '@/components/auth/TotpLoginModal.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

describe('TotpLoginModal', () => {
  it('tells a failed code in place under the cells and clears it once a digit is typed again', async () => {
    const wrapper = mount(TotpLoginModal, {
      props: {
        tempToken: 'temp-token',
        userEmailMasked: 'u***@example.com',
      },
      attachTo: document.body,
    })

    ;(wrapper.vm as unknown as { setError: (message: string) => void }).setError('Invalid code')
    await wrapper.vm.$nextTick()

    const error = document.querySelector('[data-testid="totp-error"]')
    expect(error?.textContent).toContain('Invalid code')
    expect(error?.getAttribute('role')).toBe('alert')

    const first = document.querySelector<HTMLInputElement>('.au-otp__cell')!
    first.value = '1'
    first.dispatchEvent(new Event('input'))
    await wrapper.vm.$nextTick()
    expect(document.querySelector('[data-testid="totp-error"]')).toBeNull()
    wrapper.unmount()
  })
})
