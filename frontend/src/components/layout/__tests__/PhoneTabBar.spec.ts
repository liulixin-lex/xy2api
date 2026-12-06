import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key })
}))

import PhoneTabBar from '../PhoneTabBar.vue'

const phoneCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../styles/theme/phone.css'), 'utf8')

const items = [
  { path: '/admin/dashboard', label: 'dash' },
  { path: '/admin/ops', label: 'ops' },
  { path: '/admin/accounts', label: 'accounts' },
  { path: '/admin/usage', label: 'usage' }
]
const Page = defineComponent({ render: () => h('div') })

/** The real RouterLink on an in-memory history, the bar mounted beside the routed view. */
async function mountBar(at: string, props: Record<string, unknown> = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [...items.map((it) => ({ path: it.path, component: Page })), { path: '/admin/groups', component: Page }]
  })
  await router.push(at)
  await router.isReady()
  const Shell = defineComponent({ render: () => h('div', [h(RouterView), h(PhoneTabBar, { items, allOpen: false, ...props })]) })
  const w = mount(Shell, { attachTo: document.body, global: { plugins: [router], stubs: { Icon: true } } })
  await flushPromises()
  return { w, router, bar: w.findComponent(PhoneTabBar) }
}

const mounted: Array<{ unmount: () => void }> = []
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  vi.restoreAllMocks()
})

describe('PhoneTabBar', () => {
  it('marks the page it is on and slides the drop under it', async () => {
    const { w } = await mountBar('/admin/ops')
    mounted.push(w)
    const tabs = w.findAll('.m-tab')
    expect(tabs).toHaveLength(5)
    expect(tabs.map((t) => t.attributes('aria-current'))).toEqual([undefined, 'page', undefined, undefined, undefined])
    expect(tabs.map((t) => t.classes('is-current'))).toEqual([false, true, false, false, false])
    expect(w.get('.m-tabbar').attributes('style')).toContain('--i: 1')
  })

  it('chooses "all" while its sheet is open or the page is not one of the four; only a page link is the current page', async () => {
    const { w, bar } = await mountBar('/admin/groups', { controls: 'app-sidebar' })
    mounted.push(w)
    const all = () => w.get('[data-tab="__all"]')
    expect(all().classes()).toContain('is-current')
    // "all" opens a dialog (the sheet); it is no page
    expect(all().attributes('aria-current')).toBeUndefined()
    expect(all().attributes('aria-haspopup')).toBe('dialog')
    expect(all().attributes('aria-controls')).toBe('app-sidebar')
    await all().trigger('click')
    expect(bar.emitted('all')).toHaveLength(1)

    const open = await mountBar('/admin/accounts', { allOpen: true })
    mounted.push(open.w)
    expect(open.w.get('[data-tab="__all"]').classes()).toContain('is-current')
    expect(open.w.get('[data-tab="__all"]').attributes('aria-expanded')).toBe('true')
    // the page's own link stays the current page under the open sheet
    expect(open.w.get('[data-tab="/admin/accounts"]').attributes('aria-current')).toBe('page')
  })

  it('shows the unread dot on "all" only when asked', async () => {
    const a = await mountBar('/admin/dashboard')
    const b = await mountBar('/admin/dashboard', { dot: true })
    mounted.push(a.w, b.w)
    expect(a.w.find('.m-tab__dot').exists()).toBe(false)
    expect(b.w.find('.m-tab__dot').exists()).toBe(true)
  })

  // Review 2D-2: a tap on the tab of the page showing scrolled up but also dropped the address's query.
  it('scrolls the page it is on to the top and keeps the address with its query', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const { w, router, bar } = await mountBar('/admin/usage?user_id=42')
    mounted.push(w)
    const tab = w.get('[data-tab="/admin/usage"]')
    expect(tab.attributes('href')).toBe('/admin/usage')
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1 })
    tab.element.dispatchEvent(click)
    await flushPromises()
    expect(click.defaultPrevented).toBe(true)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe('/admin/usage?user_id=42')
    expect(bar.emitted('navigate')).toHaveLength(1)
  })

  it('goes to another page through the router', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const { w, router } = await mountBar('/admin/usage?user_id=42')
    mounted.push(w)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1 })
    w.get('[data-tab="/admin/accounts"]').element.dispatchEvent(click)
    await flushPromises()
    expect(click.defaultPrevented).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/admin/accounts')
    expect(scroll).not.toHaveBeenCalled()
  })

  it('leaves a click with ⌘, Ctrl or Shift to the browser (a new tab or window): no scroll, no route change', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const { w, router, bar } = await mountBar('/admin/usage?user_id=42')
    mounted.push(w)
    // What the bar left to the browser, read after the bar's own handler; then held back here, as jsdom cannot open a tab.
    const leftToBrowser: boolean[] = []
    const hold = (e: Event) => {
      leftToBrowser.push(!e.defaultPrevented)
      e.preventDefault()
    }
    document.addEventListener('click', hold)
    for (const mod of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
      for (const path of ['/admin/usage', '/admin/ops']) {
        w.get(`[data-tab="${path}"]`).element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1, ...mod }))
      }
    }
    document.removeEventListener('click', hold)
    expect(leftToBrowser).toEqual([true, true, true, true, true, true])
    await flushPromises()
    expect(scroll).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/admin/usage?user_id=42')
    expect(bar.emitted('navigate')).toBeUndefined()
  })

  // Review 2D-15: the tabs' ink switches at once; only the drop's transform moves.
  it("switches the tabs' ink without a colour transition and keeps the drop's transform", () => {
    const tab = phoneCss.match(/\n\.m-tab \{[^}]*\}/)?.[0] ?? ''
    expect(tab).toContain('color: var(--ink-2)')
    expect(tab).not.toMatch(/transition/)
    expect(phoneCss).not.toMatch(/\.m-tab[^{]*\{[^}]*transition:[^};]*color/)
    expect(phoneCss).toMatch(/\.m-tab\.is-current \{ color:/)
    expect(phoneCss).toMatch(/\.m-tabbar__drop \{[^}]*transition: transform /)
  })
})

// Review 2D-14: at 601–619px the fixed 620px sheets were wider than the screen.
describe('the tablet frame (601–820px)', () => {
  const tablet = phoneCss.slice(phoneCss.indexOf('@media (min-width: 601px) and (max-width: 820px)'))
  it('sizes the sheets, the tab bar, the dock and popovers to the smaller of their width and the room', () => {
    expect(tablet).toMatch(/:root:root \.sidebar, :root:root \.drawer \{ left: 0; right: 0; width: min\(620px, 100%\); margin-inline: auto; \}/)
    // Round 21: less the room a modal layer's scroll lock gives back (--lock-gap, utils/scrollLock.ts; unset on phones).
    expect(tablet).toMatch(/\.m-tabbar \{ left: 0; right: var\(--lock-gap, 0px\); width: min\(480px, 100% - var\(--lock-gap, 0px\) - 2 \* var\(--gutter\)\); margin-inline: auto; \}/)
    expect(tablet).toMatch(/\.m-dock \{ left: 0; right: var\(--lock-gap, 0px\); width: min\(600px, 100% - var\(--lock-gap, 0px\) - 2 \* var\(--gutter\)\); margin-inline: auto; \}/)
    expect(tablet).toMatch(/:root:root \.pop \{[^}]*width: min\(520px, 100% - 16px\); margin-inline: auto; \}/)
    expect(tablet).toMatch(/:root \.modal-content \{ width: min\(620px, 100%\) !important;/)
  })
  it('centres by insets and auto margins, never a negative margin, a 50% left or a transform', () => {
    expect(tablet).not.toMatch(/margin-left: -/)
    expect(tablet).not.toMatch(/left: 50%/)
    expect(tablet).not.toMatch(/transform/)
    expect(tablet).not.toMatch(/[{;] *width: \d+px/)
  })
})
