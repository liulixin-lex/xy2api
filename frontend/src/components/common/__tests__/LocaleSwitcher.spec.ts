// Review 2D suggestion: the language button read only "简体中文" and its menu had no name.
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ locale: ref('zh'), t: (key: string, v?: Record<string, unknown>) => (v ? `${key}:${JSON.stringify(v)}` : key) })
}))
vi.mock('@/i18n', () => ({
  availableLocales: [
    { code: 'zh', name: '简体中文' },
    { code: 'en', name: 'English' }
  ],
  setLocale: vi.fn()
}))

import LocaleSwitcher from '../LocaleSwitcher.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('LocaleSwitcher', () => {
  it('names the button "Language: <current>" and the menu "Language"', async () => {
    const w = mount(LocaleSwitcher, { attachTo: document.body, global: { stubs: { Icon: true } } })
    const button = w.get('button.locale-btn')
    expect(button.attributes('aria-label')).toBe('nav.languageCurrent:{"name":"简体中文"}')
    // the bar's tip stays the language itself
    expect(button.attributes('title')).toBe('简体中文')
    await button.trigger('click')
    await flushPromises()
    const menu = document.querySelector<HTMLElement>('.pop[role="menu"]')!
    expect(menu.getAttribute('aria-label')).toBe('nav.language')
    w.unmount()
  })
})
