import { mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const route = vi.hoisted(() => ({ path: '/admin/ops' }))
vi.mock('vue-router', () => ({ useRoute: () => route }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key })
}))

import PhoneTabBar from '../PhoneTabBar.vue'

const items = [
  { path: '/admin/dashboard', label: 'dash' },
  { path: '/admin/ops', label: 'ops' },
  { path: '/admin/accounts', label: 'accounts' },
  { path: '/admin/usage', label: 'usage' }
]
const mountBar = (props: Record<string, unknown> = {}) =>
  mount(PhoneTabBar, {
    props: { items, allOpen: false, ...props },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' }, Icon: true } }
  })

describe('PhoneTabBar', () => {
  it('marks the page it is on and slides the drop under it', () => {
    route.path = '/admin/ops'
    const w = mountBar()
    const tabs = w.findAll('.m-tab')
    expect(tabs).toHaveLength(5)
    expect(tabs.map((t) => t.attributes('aria-current'))).toEqual([undefined, 'page', undefined, undefined, undefined])
    expect(w.get('.m-tabbar').attributes('style')).toContain('--i: 1')
  })

  it('marks "all" while its sheet is open, or while the page is not one of the four; "all" asks to open it', async () => {
    route.path = '/admin/groups'
    const w = mountBar()
    const all = () => w.get('[data-tab="__all"]')
    expect(all().attributes('aria-current')).toBe('page')
    await all().trigger('click')
    expect(w.emitted('all')).toHaveLength(1)

    route.path = '/admin/accounts'
    const open = mountBar({ allOpen: true })
    expect(open.get('[data-tab="__all"]').attributes('aria-current')).toBe('page')
    expect(open.get('[data-tab="__all"]').attributes('aria-expanded')).toBe('true')
  })

  it('shows the unread dot on "all" only when asked', () => {
    route.path = '/admin/dashboard'
    expect(mountBar().find('.m-tab__dot').exists()).toBe(false)
    expect(mountBar({ dot: true }).find('.m-tab__dot').exists()).toBe(true)
  })

  it('scrolls to the top instead of navigating when the tab is the page already showing', async () => {
    route.path = '/admin/usage'
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const w = mountBar()
    const ev = reactive({ defaultPrevented: false })
    const tab = w.get('[data-tab="/admin/usage"]')
    tab.element.addEventListener('click', (e) => (ev.defaultPrevented = e.defaultPrevented))
    await tab.trigger('click')
    expect(scroll).toHaveBeenCalled()
    expect(w.emitted('navigate')).toHaveLength(1)
    scroll.mockRestore()
  })
})
