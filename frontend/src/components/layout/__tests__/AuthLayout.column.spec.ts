import { mount, RouterLinkStub } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

const appStore = vi.hoisted(() => ({
  siteName: 'GGUU AI',
  siteLogo: 'data:image/png;base64,AAAA',
  publicSettingsLoaded: true,
  fetchPublicSettings: vi.fn()
}))

vi.mock('@/stores', () => ({ useAppStore: () => appStore }))
vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import AuthLayout from '../AuthLayout.vue'

function mountLayout(props: Record<string, unknown> = {}) {
  return mount(AuthLayout, {
    props,
    slots: { default: '<form data-testid="form" />', footer: '<p data-testid="after">after</p>' },
    global: {
      stubs: {
        RouterLink: RouterLinkStub,
        LocaleSwitcher: { template: '<div />' },
        AmbientBackdrop: { template: '<div class="app-bg" />' },
        Icon: true
      }
    }
  })
}

describe('AuthLayout', () => {
  it('stacks the site mark, the paper holding the page and the links below it', () => {
    const wrapper = mountLayout()
    const brand = wrapper.get('.au-brand')
    expect(brand.text()).toBe('GGUU AI')
    expect(brand.find('em').text()).toBe('AI')
    expect(brand.get('img').attributes('src')).toBe(appStore.siteLogo)
    expect(wrapper.findComponent(RouterLinkStub).props('to')).toBe('/home')
    expect(wrapper.get('.au-paper').find('[data-testid="form"]').exists()).toBe(true)
    expect(wrapper.get('.au-after').text()).toBe('after')
    expect(appStore.fetchPublicSettings).toHaveBeenCalled()
  })

  it('runs the thin line on the paper only while busy, and widens the column on request', async () => {
    const wrapper = mountLayout()
    expect(wrapper.find('[data-testid="auth-busy"]').exists()).toBe(false)
    expect(wrapper.get('.au-paper').attributes('aria-busy')).toBeUndefined()
    await wrapper.setProps({ busy: true, wide: true })
    expect(wrapper.find('[data-testid="auth-busy"]').exists()).toBe(true)
    expect(wrapper.get('.au-paper').attributes('aria-busy')).toBe('true')
    expect(wrapper.classes()).toContain('au-page--wide')
  })
})
