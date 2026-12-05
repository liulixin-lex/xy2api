// Review 2D-11: search, announcements and Select went around the phone's bottom sheet. On a phone each is the shell's
// sheet now (the bottom edge, a grab, the mist, a modal layer); the desktop keeps its own look and behaviour.
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { markRead } = vi.hoisted(() => ({ markRead: vi.fn() }))
vi.mock('@/api', () => ({ announcementsAPI: { markRead } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key })
}))
vi.mock('@/utils/format', () => ({ formatRelativeTime: () => 'now', formatRelativeWithDateTime: () => 'now' }))

import CommandPalette from '../CommandPalette.vue'
import Select from '@/components/common/Select.vue'
import AnnouncementBell from '@/components/common/AnnouncementBell.vue'
import { registerCommandEntries, useCommandPalette } from '@/composables/useCommandPalette'
import { useAnnouncementStore } from '@/stores/announcements'

/** phone: the desktop's min-width query answers no (the shell's own test convention) */
function viewport(phone: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: phone ? !/max-width:\s*820px/.test(query) : true,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }) as unknown as MediaQueryList)
}

const mounted: Array<{ unmount: () => void }> = []
let app: HTMLElement
beforeEach(() => {
  setActivePinia(createPinia())
  app = document.body.appendChild(document.createElement('div'))
  app.id = 'app'
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  useCommandPalette().closePalette()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  document.body.className = ''
  document.body.style.overflow = ''
})

async function settle() {
  await flushPromises()
  for (let i = 0; i < 3; i++) await nextTick()
}
/** A sheet's leave transition is over (the dialogs' fade is 0.2 s) */
const leaveOver = () => new Promise((resolve) => setTimeout(resolve, 260))

describe('the search (⌘K)', () => {
  async function mountPalette() {
    const Page = defineComponent({ render: () => h('div') })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Page }, { path: '/admin/accounts', component: Page }] })
    await router.push('/')
    const Host = defineComponent({
      setup() {
        registerCommandEntries(() => [{ path: '/admin/accounts', label: 'Accounts' }])
        return () => h(CommandPalette)
      }
    })
    const w = mount(Host, { attachTo: app, global: { plugins: [router], stubs: { Icon: true } } })
    mounted.push(w)
    await settle()
    return w
  }

  it('is the bottom sheet on a phone, with its grab; its field takes focus first', async () => {
    viewport(true)
    await mountPalette()
    useCommandPalette().togglePalette()
    await settle()
    const overlay = document.querySelector<HTMLElement>('[data-test="command-palette"]')!
    expect(overlay.classList.contains('modal-overlay--sheet')).toBe(true)
    expect(overlay.classList.contains('items-start')).toBe(false)
    const panel = overlay.querySelector<HTMLElement>('.cp-panel')!
    expect(panel.classList.contains('modal-content--sheet')).toBe(true)
    expect(panel.firstElementChild?.classList.contains('m-grab')).toBe(true)
    expect(document.activeElement).toBe(document.querySelector('[data-test="command-palette-input"]'))
    // the grab closes it
    panel.querySelector<HTMLElement>('.m-grab')!.click()
    await settle()
    expect(useCommandPalette().open.value).toBe(false)
  })

  it('keeps its desktop place under the top edge, without a grab', async () => {
    viewport(false)
    await mountPalette()
    useCommandPalette().togglePalette()
    await settle()
    const overlay = document.querySelector<HTMLElement>('[data-test="command-palette"]')!
    expect(overlay.classList.contains('items-start')).toBe(true)
    expect(overlay.classList.contains('modal-overlay--sheet')).toBe(false)
    expect(overlay.querySelector('.m-grab')).toBeNull()
    expect(document.activeElement).toBe(document.querySelector('[data-test="command-palette-input"]'))
  })
})

describe('Select', () => {
  const OPTIONS = [
    { value: 'a', label: 'gpt-alpha' },
    { value: 'b', label: 'gpt-beta' },
    { value: 'c', label: 'claude-c' },
    { value: 'd', label: 'claude-d' },
    { value: 'e', label: 'gemini-e' },
    { value: 'f', label: 'gemini-f' }
  ]
  function mountSelect() {
    const w = mount(Select, { attachTo: app, props: { modelValue: 'a', options: OPTIONS, ariaLabel: 'Model' } })
    mounted.push(w)
    return w
  }

  it('is the bottom sheet on a phone: a modal layer with its search first, role=option rows, and the choice emitted', async () => {
    viewport(true)
    const w = mountSelect()
    await settle()
    const trigger = w.get('button').element as HTMLButtonElement
    trigger.focus()
    trigger.click()
    await settle()
    const sheet = document.querySelector<HTMLElement>('.select-dropdown-portal')!
    expect(sheet.classList.contains('select-sheet')).toBe(true)
    expect(sheet.getAttribute('role')).toBe('dialog')
    expect(sheet.getAttribute('aria-modal')).toBe('true')
    // no position of its own: the stylesheet puts it on the bottom edge
    expect(sheet.style.top).toBe('')
    expect(sheet.style.left).toBe('')
    expect(sheet.firstElementChild?.classList.contains('m-grab')).toBe(true)
    expect(document.querySelector('.m-pop-scrim')).not.toBeNull()
    expect(app.inert).toBe(true)
    expect(document.body.classList.contains('modal-open')).toBe(true)
    // the search keeps first focus and filters
    const search = sheet.querySelector<HTMLInputElement>('.select-search-input')!
    expect(document.activeElement).toBe(search)
    search.value = 'claude'
    search.dispatchEvent(new Event('input'))
    await settle()
    const list = sheet.querySelector('[role="listbox"]')!
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'))
    expect(rows.map((r) => r.textContent?.trim())).toEqual(['claude-c', 'claude-d'])
    rows[1].click()
    await settle()
    expect(w.emitted('update:modelValue')).toEqual([['d']])
    expect(w.emitted('change')?.[0]?.[0]).toBe('d')
    expect(app.inert).toBe(false)
    expect(document.body.classList.contains('modal-open')).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('a tap on the mist closes the sheet and gives focus back to the trigger', async () => {
    viewport(true)
    const w = mountSelect()
    await settle()
    w.get('button').element.click()
    await settle()
    const scrim = document.querySelector<HTMLElement>('.m-pop-scrim')!
    scrim.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    scrim.click()
    await settle()
    expect(w.get('button').attributes('aria-expanded')).toBe('false')
    expect(document.querySelector('.m-pop-scrim')).toBeNull()
    expect(document.activeElement).toBe(w.get('button').element)
  })

  it('keeps the desktop list where it was: a listbox under its trigger, no grab, no mist, the page not inert', async () => {
    viewport(false)
    const w = mountSelect()
    await settle()
    w.get('button').element.click()
    await settle()
    const list = document.querySelector<HTMLElement>('.select-dropdown-portal')!
    expect(list.getAttribute('role')).toBe('listbox')
    expect(list.classList.contains('select-sheet')).toBe(false)
    expect(list.style.position).toBe('fixed')
    expect(list.querySelector('.m-grab')).toBeNull()
    expect(document.querySelector('.m-pop-scrim')).toBeNull()
    expect(app.inert).not.toBe(true)
  })
})

describe('the announcements', () => {
  beforeEach(() => {
    markRead.mockResolvedValue(undefined)
    useAnnouncementStore().announcements = [
      { id: 1, title: 'Notice one', content: 'One', notify_mode: 'silent', created_at: '2026-09-30', updated_at: '2026-09-30' },
      { id: 2, title: 'Notice two', content: 'Two', notify_mode: 'silent', created_at: '2026-09-30', updated_at: '2026-09-30' }
    ] as never
  })

  it('on a phone: the list and the detail are sheets; back from the detail, focus is on the entry it came from', async () => {
    viewport(true)
    const w = mount(AnnouncementBell, { attachTo: app, global: { stubs: { Icon: true } } })
    mounted.push(w)
    await settle()
    const bell = w.get('.bell-btn').element as HTMLButtonElement
    bell.focus()
    bell.click()
    await settle()
    const sheets = () => Array.from(document.querySelectorAll<HTMLElement>('.ann-sheet'))
    expect(sheets()).toHaveLength(1)
    expect(sheets()[0].classList.contains('modal-content--sheet')).toBe(true)
    expect(sheets()[0].querySelector('.m-grab')).not.toBeNull()

    const entry = sheets()[0].querySelector<HTMLElement>('[data-announcement="2"]')!
    expect(entry.getAttribute('role')).toBe('button')
    expect(entry.tabIndex).toBe(0)
    // opened from the keyboard
    entry.focus()
    entry.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    expect(sheets()).toHaveLength(2)
    expect(document.querySelector('.markdown-body')?.textContent).toContain('Two')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    await leaveOver()
    expect(sheets()).toHaveLength(1)
    expect(document.activeElement).toBe(document.querySelector('[data-announcement="2"]'))

    // a tap opens it too, and back again focus is on that entry
    const first = document.querySelector<HTMLElement>('[data-announcement="1"]')!
    first.click()
    await settle()
    document.querySelectorAll<HTMLElement>('.ann-sheet')[1].querySelector<HTMLElement>('.m-grab')!.click()
    await settle()
    expect(document.activeElement).toBe(document.querySelector('[data-announcement="1"]'))
  })

  it('keeps the desktop dialogs as they were: no sheet, no grab, entries are not tab stops', async () => {
    viewport(false)
    const w = mount(AnnouncementBell, { attachTo: app, global: { stubs: { Icon: true } } })
    mounted.push(w)
    await settle()
    w.get('.bell-btn').element.click()
    await settle()
    expect(document.querySelector('.ann-sheet')).toBeNull()
    expect(document.querySelector('.ann-overlay .m-grab')).toBeNull()
    expect(document.querySelector('.ann-overlay')!.classList.contains('pt-[8vh]')).toBe(true)
    const entry = document.querySelector<HTMLElement>('[data-announcement="1"]')!
    expect(entry.hasAttribute('tabindex')).toBe(false)
    expect(entry.hasAttribute('role')).toBe(false)
  })
})

// Round 20: the tab bar and the dock step aside while a layer is in <body> through m-layer-open on <html>
// (utils/rootClass.ts), no longer a :root:has() rule. As the old rule saw the layer's node, the class stays through the
// layer's fade and goes with the node: the tab bar comes back only once the sheet has faded out.
describe('the tab bar steps aside until the layer has left the page', () => {
  const layerOpen = () => document.documentElement.classList.contains('m-layer-open')
  afterEach(() => { document.documentElement.className = '' })
  const real = { stubs: { Icon: true, transition: false } }

  it('the search: through its fade, a reopen mid-fade included', async () => {
    viewport(true)
    const Page = defineComponent({ render: () => h('div') })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Page }] })
    await router.push('/')
    mounted.push(mount(defineComponent({ render: () => h(CommandPalette) }), { attachTo: app, global: { ...real, plugins: [router] } }))
    await settle()
    expect(layerOpen()).toBe(false)
    useCommandPalette().togglePalette()
    expect(layerOpen()).toBe(true)
    await settle()
    useCommandPalette().closePalette()
    await settle()
    expect(document.querySelector('[data-test="command-palette"]')).not.toBeNull()
    expect(layerOpen()).toBe(true)
    useCommandPalette().togglePalette()
    await settle()
    await leaveOver()
    expect(layerOpen()).toBe(true)
    useCommandPalette().closePalette()
    await settle()
    expect(layerOpen()).toBe(true)
    await leaveOver()
    expect(document.querySelector('[data-test="command-palette"]')).toBeNull()
    expect(layerOpen()).toBe(false)
  })

  it('Select: the phone sheet through its fade; the desktop list never', async () => {
    viewport(true)
    const w = mount(Select, { attachTo: app, props: { modelValue: 'a', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], ariaLabel: 'M' }, global: real })
    mounted.push(w)
    await settle()
    w.get('button').element.click()
    await settle()
    expect(layerOpen()).toBe(true)
    document.querySelector<HTMLElement>('.m-pop-scrim')!.click()
    await settle()
    expect(document.querySelector('.select-sheet')).not.toBeNull()
    expect(layerOpen()).toBe(true)
    await leaveOver()
    expect(document.querySelector('.select-sheet')).toBeNull()
    expect(layerOpen()).toBe(false)

    viewport(false)
    const d = mount(Select, { attachTo: app, props: { modelValue: 'a', options: [{ value: 'a', label: 'A' }], ariaLabel: 'M' }, global: real })
    mounted.push(d)
    await settle()
    d.get('button').element.click()
    await settle()
    expect(document.querySelector('.select-dropdown-portal')).not.toBeNull()
    expect(layerOpen()).toBe(false)
  })

  it('the announcements: the list and the detail, closed one after the other', async () => {
    viewport(true)
    markRead.mockResolvedValue(undefined)
    useAnnouncementStore().announcements = [
      { id: 1, title: 'Notice one', content: 'One', notify_mode: 'silent', created_at: '2026-09-30', updated_at: '2026-09-30' }
    ] as never
    const w = mount(AnnouncementBell, { attachTo: app, global: real })
    mounted.push(w)
    await settle()
    w.get('.bell-btn').element.click()
    await settle()
    expect(layerOpen()).toBe(true)
    document.querySelector<HTMLElement>('[data-announcement="1"]')!.click()
    await settle()
    expect(document.querySelectorAll('.ann-overlay')).toHaveLength(2)
    const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    esc()
    await settle()
    esc()
    await settle()
    expect(document.querySelectorAll('.ann-overlay').length).toBeGreaterThan(0)
    expect(layerOpen()).toBe(true)
    await leaveOver()
    expect(document.querySelectorAll('.ann-overlay')).toHaveLength(0)
    expect(layerOpen()).toBe(false)
  })

  it('a dialog: through its fade, and at once when it unmounts', async () => {
    viewport(true)
    const { default: BaseDialog } = await import('@/components/common/BaseDialog.vue')
    const show = ref(true)
    const w = mount(defineComponent({ render: () => h(BaseDialog, { show: show.value, title: 'T' }, () => 'body') }), { attachTo: app, global: real })
    mounted.push(w)
    await settle()
    expect(layerOpen()).toBe(true)
    show.value = false
    await settle()
    expect(document.querySelector('[data-base-dialog]')).not.toBeNull()
    expect(layerOpen()).toBe(true)
    await leaveOver()
    expect(document.querySelector('[data-base-dialog]')).toBeNull()
    expect(layerOpen()).toBe(false)
    show.value = true
    await settle()
    expect(layerOpen()).toBe(true)
    w.unmount()
    mounted.splice(mounted.indexOf(w), 1)
    expect(layerOpen()).toBe(false)
  })
})

// Review 2D-12: stuck bars, the fog band, the "all" sheet and a popover from it made five backdrop-filters at once.
describe('the phone frost budget (theme/phone.css)', async () => {
  const { readFileSync } = await import('node:fs')
  const { dirname, resolve } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../styles/theme/phone.css'), 'utf8')
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`)
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1)
  }

  it('turns the bars and the sticky fog solid, without frost, while the page is under a sheet', () => {
    expect(rule('#app[inert] :is(.cbar, .tbar)')).toMatch(/--bar-bg: var\(--glass-solid\) !important; --glass-bg: var\(--glass-solid\) !important;/)
    expect(rule('#app[inert] :is(.cbar, .tbar)')).toMatch(/backdrop-filter: none !important;/)
    expect(rule('#app[inert] .bars::before')).toMatch(/backdrop-filter: none !important;/)
  })

  it('turns a sheet solid, without frost, while another one is open over it', () => {
    const under = rule(':root :is(.sidebar.is-mobile-open[inert], .drawer-host[inert] .drawer, .pop[inert], [data-base-dialog][inert] .modal-content, .select-sheet[inert])')
    expect(under).toMatch(/--m-glass-a: 100%; --m-glass-a-edge: 100%;/)
    expect(under).toMatch(/-webkit-backdrop-filter: none !important; backdrop-filter: none !important;/)
  })

  it('keeps the tab bar and the dock without frost under every sheet, the new ones included', () => {
    // Round 20: the layers' owners set m-layer-open on <html> (utils/rootClass.ts); no :root:has() rule, which made
    // every row attached or detached anywhere ask the root's rules again.
    expect(css).toMatch(/:root\.m-layer-open :is\(\.m-tabbar, \.m-dock\) \{\s*-webkit-backdrop-filter: none; backdrop-filter: none;/)
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/:root:has\(/)
  })
})

// The browser check found the Select sheet and the palette's rows kept their desktop sizes: the components' own styles
// are unlayered and win over the theme's layer, so the phone sizes sit in the components.
describe('the sheets size themselves in their own components', async () => {
  const { readFileSync } = await import('node:fs')
  const { dirname, resolve } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const here = dirname(fileURLToPath(import.meta.url))
  const select = readFileSync(resolve(here, '../../common/Select.vue'), 'utf8')
  const palette = readFileSync(resolve(here, '../CommandPalette.vue'), 'utf8')
  it('Select: the screen-wide sheet on the bottom edge, 48px rows', () => {
    const phone = select.slice(select.indexOf('@media (max-width: 820px) {'))
    expect(phone).toMatch(/\.select-dropdown-portal\.select-sheet \{\s*position: fixed;\s*left: 0;\s*right: 0;\s*bottom: 0;\s*top: auto;\s*width: auto;\s*min-width: 0;\s*max-width: none;/)
    expect(phone).toMatch(/\.select-dropdown-portal\.select-sheet \.select-option \{\s*min-height: 48px;/)
    expect(select).toMatch(/@media \(min-width: 601px\) and \(max-width: 820px\) \{\s*\.select-dropdown-portal\.select-sheet \{\s*width: min\(620px, 100%\);\s*margin-inline: auto;/)
  })
  it('the palette: 48px rows on a phone', () => {
    expect(palette).toMatch(/@media \(max-width: 820px\) \{\s*\.cp-list \{[^}]*\}\s*\.cp-item \{\s*min-height: 48px;/)
  })
})
