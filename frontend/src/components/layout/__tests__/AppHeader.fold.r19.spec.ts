import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, provide, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createShellBar, SHELL_BAR_KEY } from '../shellBar'

/* Round 19 (item 5, the owner's approved option A): the page bar and the tools bar stay one 48px row at every desktop
   width. Out of room, they fold in a fixed order, one step at a time:
   1 "updated at" keeps the time · 2 "auto" keeps the switch · 3 the account button keeps its square (fit-who), then
   the tools' words go (fit-words) · 4 secondary buttons keep their icon · 5 "updated at" goes (fit-6), then docs, model
   plaza, language and appearance move into the account menu (fit-tools) · 6 the range keeps the option it is on, a
   chevron opens the rest
   (fit-range). Nothing goes to a second row before every step is spent. */

const stores = vi.hoisted(() => ({
  auth: null as null | Record<string, unknown>,
  app: null as null | Record<string, unknown>
}))
const locale = vi.hoisted(() => ({ code: 'zh', set: null as null | ((c: string) => Promise<void>) }))
const route = vi.hoisted(() => ({ name: 'Usage', path: '/admin/usage', meta: { titleKey: 'nav.usage' } as Record<string, unknown>, params: {} }))

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key) })
}))
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }), RouterLink: { props: ['to'], template: '<a><slot /></a>' } }))
vi.mock('@/stores', () => ({
  useAuthStore: () => stores.auth,
  useAppStore: () => stores.app,
  useOnboardingStore: () => ({ replay: vi.fn() }),
  useSubscriptionStore: () => ({ hasActiveSubscriptions: false })
}))
vi.mock('@/stores/adminSettings', () => ({ useAdminSettingsStore: () => ({ customMenuItems: [] }) }))
vi.mock('@/router/title', () => ({ resolveRouteMetaKeys: (r: { meta: Record<string, string> }) => ({ titleKey: r.meta.titleKey, descriptionKey: r.meta.descriptionKey }) }))
vi.mock('@/utils/featureFlags', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/utils/featureFlags')>()
  return { ...real, isFeatureFlagEnabled: (f: unknown) => f === real.FeatureFlags.modelPlaza }
})
vi.mock('@/components/common/AnnouncementBell.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/common/SubscriptionProgressMini.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/common/LocaleSwitcher.vue', () => ({ default: { render: () => h('button', { class: 'tool tool--lang' }, 'ZH') } }))
vi.mock('@/i18n', async () => {
  const { ref: vref } = await import('vue')
  const current = vref(locale.code)
  locale.set = async (c: string) => void (current.value = c)
  return {
    availableLocales: [
      { code: 'en', name: 'English', flag: '' },
      { code: 'zh', name: '中文', flag: '' }
    ],
    getLocale: () => current.value,
    setLocale: vi.fn((c: string) => locale.set!(c))
  }
})

import AppHeader from '../AppHeader.vue'
import PageBar from '../PageBar.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'

const here = dirname(fileURLToPath(import.meta.url))
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

function setupStores() {
  stores.auth = reactive({
    user: { id: 1, username: 'operator', email: 'op@example.com', role: 'admin', balance: 12.5, frozen_balance: 2 },
    isAdmin: true,
    isSimpleMode: false,
    logout: vi.fn()
  })
  stores.app = reactive({ contactInfo: '', docUrl: 'https://docs.example.com', cachedPublicSettings: {}, toggleMobileSidebar: vi.fn() })
}

const range = ref('today')
const stamp = ref<string | { time: string; label: string }>('21:40')
const OPTIONS = [
  { value: 'today', label: 'Today' },
  { value: 'd7', label: '7 days' },
  { value: 'custom', label: 'Custom' }
]
const onRange = vi.fn((v: string) => (range.value = v))
const onRangeClick = vi.fn()

/** The layout's part: the shared bar state, the header, and a page whose bar holds a range, a stamp and refresh. */
function mountShell(bar = createShellBar()) {
  const Page = defineComponent({
    setup() {
      return () =>
        h(PageBar, { stamp: stamp.value, autoRefresh: false }, {
          scope: () =>
            h(UiSegmented, { modelValue: range.value, options: OPTIONS, size: 'sm', ariaLabel: 'Range', 'onUpdate:modelValue': onRange, onClick: onRangeClick })
        })
    }
  })
  const Shell = defineComponent({
    setup() {
      provide(SHELL_BAR_KEY, bar)
      return () => h('div', [h(AppHeader), h('main', [h(Page)])])
    }
  })
  return mount(Shell, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a><slot /></a>' } } } })
}

/** The page bar fits once its own classes reach `need` (the tools bar's included): everything before overflows. */
function fitsAt(need: string) {
  const reached = () => !!document.querySelector(`.cbar.${need}`)
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('cbar__main') ? (reached() ? 300 : 360) : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('cbar__main') ? 300 : 0
  })
}

async function settle() {
  await flushPromises()
  await new Promise((r) => setTimeout(r, 40))
  await flushPromises()
  await nextTick()
}

const mounted: Array<{ unmount: () => void }> = []
beforeEach(() => {
  setupStores()
  range.value = 'today'
  stamp.value = '21:40'
  onRange.mockClear()
  onRangeClick.mockClear()
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => (queueMicrotask(() => cb(0)), 1))
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('the top bars fold in the approved order (round 19, item 5)', () => {
  it('tries the steps in order, each adding to the last, and keeps one row until every step is spent', async () => {
    const seen: string[] = []
    // Nothing fits: the bar climbs every level.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') ? 999 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') ? 300 : 0
    })
    // The header runs the chips' fit hook once at each level it tries: it records them.
    const bar = createShellBar()
    bar.state.fitChips = async () => {
      const fits = (sel: string) => [...(document.querySelector(sel)?.classList ?? [])].filter((c) => c.startsWith('fit')).join(' ')
      seen.push(`${fits('.cbar')} | ${fits('.tbar')}`)
    }
    const w = mountShell(bar)
    mounted.push(w)
    await settle()
    const steps = [...new Set(seen)]
    // page bar | tools bar
    expect(steps).toEqual([
      ' | ',
      'fit-1 | ',
      'fit-1 fit-2 | ',
      'fit-1 fit-2 fit-who | fit-who',
      'fit-1 fit-2 fit-who fit-words | fit-who fit-words',
      'fit-1 fit-2 fit-who fit-words fit-3 | fit-who fit-words',
      'fit-1 fit-2 fit-who fit-words fit-3 fit-6 | fit-who fit-words',
      'fit-1 fit-2 fit-who fit-words fit-3 fit-6 fit-tools | fit-who fit-words fit-tools',
      'fit-1 fit-2 fit-who fit-words fit-3 fit-6 fit-tools fit-range | fit-who fit-words fit-tools',
      // (review: past every approved step, before a second row, the gaps between the groups narrow, then the words still
      // on buttons go too: the page's other buttons first, its primary action last)
      'fit-1 fit-2 fit-who fit-words fit-3 fit-6 fit-tools fit-range fit-tight | fit-who fit-words fit-tools',
      'fit-1 fit-2 fit-who fit-words fit-3 fit-6 fit-tools fit-range fit-tight fit-labels | fit-who fit-words fit-tools',
      'fit-1 fit-2 fit-who fit-words fit-3 fit-6 fit-tools fit-range fit-tight fit-labels fit-primary | fit-who fit-words fit-tools',
      // (past every step only: a title too long for the bar takes its own row; nothing is cut with an ellipsis)
      'fit-1 fit-2 fit-who fit-words fit-3 fit-6 fit-tools fit-range fit-tight fit-labels fit-primary fit-title | fit-who fit-words fit-tools'
    ])
    // The second row of round 15–18 (fit-wrap) is gone.
    expect(seen.join(' ')).not.toContain('fit-wrap')
    expect(w.get('.bars').classes()).not.toContain('is-wrapped')
  })

  // Two halves of step 3: the account button's square first, so the dashboard at 1640, which folded only that in
  // round 18, looks exactly as it did (the owner was told widths from 1640 up stay unchanged).
  it('folds the account button alone first, keeping the tools\' words', async () => {
    fitsAt('fit-who')
    const w = mountShell()
    mounted.push(w)
    await settle()
    expect(w.get('.cbar').attributes('data-fit')).toBe('3')
    expect(w.get('.tbar').classes()).toContain('fit-who')
    expect(w.get('.tbar').classes()).not.toContain('fit-words')
    // The bar still shows the balance whole (with its frozen amount), so from 1440px the account menu does not repeat it.
    await w.get('[data-test="open-user-menu"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('.user-menu__balance')!.classList.contains('min-[1440px]:hidden')).toBe(true)
  })

  it('folds the tools bar with the page bar: words at step 3, docs / plaza / language / appearance at step 5', async () => {
    fitsAt('fit-words')
    const w = mountShell()
    mounted.push(w)
    await settle()
    expect(w.get('.cbar').attributes('data-fit')).toBe('4')
    expect(w.get('.tbar').classes()).toEqual(expect.arrayContaining(['fit-who', 'fit-words']))
    expect(w.get('.tbar').classes()).not.toContain('fit-tools')
    // Their names stay on the buttons when their words fold.
    expect(w.get('[data-test="open-command-palette"]').attributes('aria-label')).toBe('commandPalette.open')
    expect(w.get('.tool--docs').attributes('aria-label')).toBe('nav.docs')
    expect(w.get('.tool--plaza').attributes('aria-label')).toBe('nav.modelPlaza')
    expect(w.get('[data-test="open-appearance"]').classes()).toContain('tool--appearance')
    // The frozen amount left the bar with the words: the account menu shows the balance at every width.
    await w.get('[data-test="open-user-menu"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('.user-menu__balance')!.classList.contains('min-[1440px]:hidden')).toBe(false)
  })

  // Review (round 19): focus on the appearance button fell to the page's body when a narrower window folded it away.
  it('moves focus from a tool that folds into the account menu to the account button', async () => {
    let need = ''
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const fits = !need || !!document.querySelector(`.cbar.${need}`)
      return this.classList.contains('cbar__main') ? (fits ? 300 : 360) : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') ? 300 : 0
    })
    const w = mountShell()
    mounted.push(w)
    await settle()
    expect(w.get('.tbar').classes()).not.toContain('fit-tools')
    ;(w.get('[data-test="open-appearance"]').element as HTMLElement).focus()

    // The window narrows: the bar refits (here: its stamp changes) and only fits once the tools have folded.
    need = 'fit-tools'
    stamp.value = { time: '21:41', label: 'updated' }
    await settle()
    expect(w.get('.tbar').classes()).toContain('fit-tools')
    expect(document.activeElement).toBe(w.get('[data-test="open-user-menu"]').element)
  })

  // Step 5 in two halves (round 19): "updated at" goes first; the tools stay in the bar while that is room enough.
  it('hides "updated at" before the tools leave the bar (fit-6 before fit-tools)', async () => {
    fitsAt('fit-6')
    const w = mountShell()
    mounted.push(w)
    await settle()
    expect(w.get('.cbar').attributes('data-fit')).toBe('6')
    expect(w.get('.cbar').classes()).toContain('fit-6')
    expect(w.get('.tbar').classes()).not.toContain('fit-tools')
    expect(w.find('.tool--docs').exists()).toBe(true)
  })

  it('keeps the range whole while the tools can still give way (fit-tools before fit-range)', async () => {
    fitsAt('fit-tools')
    const w = mountShell()
    mounted.push(w)
    await settle()
    expect(w.get('.cbar').attributes('data-fit')).toBe('7')
    expect(w.get('.tbar').classes()).toContain('fit-tools')
    expect(w.get('.cbar').classes()).toContain('fit-6')
    expect(w.find('[data-test="seg-fold"]').exists()).toBe(false)
    expect(w.findAll('.cbar__scope .seg__opt').length).toBe(3)
    expect(w.find('.bars__title').exists()).toBe(false)
  })

  it('folds the range last into the option it is on and a menu of them all; a pick presses that option', async () => {
    fitsAt('fit-range')
    const w = mountShell()
    mounted.push(w)
    await settle()
    expect(w.get('.cbar').attributes('data-fit')).toBe('8')
    expect(w.find('.bars__title').exists()).toBe(false)
    const fold = w.get('.cbar__scope [data-test="seg-fold"]')
    expect(fold.text()).toBe('Today')
    expect(fold.attributes('aria-haspopup')).toBe('menu')
    expect(fold.attributes('aria-expanded')).toBe('false')
    expect(fold.attributes('aria-label')).toBe('Range: Today')
    // The options stay in the page (a page's popover can anchor on one), out of the tab order and the reading order.
    const seg = w.get('.cbar__scope .seg')
    expect(seg.classes()).toContain('seg--folded')
    expect(seg.attributes('role')).toBeUndefined()
    for (const opt of seg.findAll('.seg__opt[role="radio"]')) {
      expect(opt.attributes('tabindex')).toBe('-1')
      expect(opt.attributes('aria-hidden')).toBe('true')
    }

    await fold.trigger('click')
    await flushPromises()
    expect(fold.attributes('aria-expanded')).toBe('true')
    const items = [...document.body.querySelectorAll<HTMLButtonElement>('.pop .menu__item')]
    expect(items.map((b) => b.textContent?.trim())).toEqual(['Today', '7 days', 'Custom'])
    expect(items.map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(items.every((b) => b.getAttribute('role') === 'menuitemradio')).toBe(true)

    items[1].click()
    await flushPromises()
    expect(onRange).toHaveBeenCalledWith('d7')
    // The page's own click handler on the control saw a real press on the option.
    expect(onRangeClick).toHaveBeenCalled()
    const targets = onRangeClick.mock.calls.map((c) => (c[0] as MouseEvent).target)
    expect(targets).toContain(seg.get('.seg__opt[data-value="d7"]').element)
    expect(fold.attributes('aria-expanded')).toBe('false')
    expect(w.get('[data-test="seg-fold"]').text()).toBe('7 days')
  })

  it('opens the folded range from the keyboard with the arrow keys', async () => {
    fitsAt('fit-range')
    const w = mountShell()
    mounted.push(w)
    await settle()
    const fold = w.get('[data-test="seg-fold"]')
    await fold.trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(fold.attributes('aria-expanded')).toBe('true')
  })

  it('gives the range back whole once there is room again', async () => {
    let room = 300
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') ? (document.querySelector('.cbar.fit-range') ? 300 : 360) : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') ? room : 0
    })
    const w = mountShell()
    mounted.push(w)
    await settle()
    expect(w.find('[data-test="seg-fold"]').exists()).toBe(true)
    room = 400
    // (a new stamp label: the content changed, the bar starts over from the unfolded level)
    stamp.value = { time: '21:40', label: 'Synced' }
    await settle()
    expect(w.get('.cbar').attributes('data-fit')).toBe('0')
    expect(w.find('[data-test="seg-fold"]').exists()).toBe(false)
    expect(w.get('.cbar__scope .seg').attributes('role')).toBe('radiogroup')
  })
})

describe('the account menu holds what the tools bar folded (round 19, item 5)', () => {
  it('shows docs, model plaza, appearance and the language choices only once they left the bar', async () => {
    fitsAt('fit-who')
    const w = mountShell()
    mounted.push(w)
    await settle()
    await w.get('[data-test="open-user-menu"]').trigger('click')
    await flushPromises()
    const menu = () => document.body.querySelector('[data-test="user-menu"]')!
    expect(menu().querySelector('[data-test="menu-folded-docs"]')).toBeNull()
    expect(menu().querySelector('[data-test="menu-folded-language"]')).toBeNull()
    w.unmount()
    mounted.length = 0
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => (queueMicrotask(() => cb(0)), 1))

    fitsAt('fit-tools')
    const w2 = mountShell()
    mounted.push(w2)
    await settle()
    await w2.get('[data-test="open-user-menu"]').trigger('click')
    await flushPromises()
    const m = menu()
    expect(m.querySelector('[data-test="menu-folded-docs"]')?.getAttribute('href')).toContain('https://docs.example.com')
    expect(m.querySelector('[data-test="menu-folded-plaza"]')?.textContent).toContain('nav.modelPlaza')
    expect(m.querySelector('[data-test="menu-folded-appearance"]')?.getAttribute('role')).toBe('menuitem')
    const lang = m.querySelector('[data-test="menu-folded-language"]')!
    expect(lang.getAttribute('role')).toBe('group')
    expect(lang.getAttribute('aria-label')).toBe('nav.language')
    const choices = [...lang.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
    expect(choices.map((c) => [c.textContent?.trim(), c.getAttribute('aria-checked')])).toEqual([
      ['English', 'false'],
      ['中文', 'true']
    ])
    choices[0].click()
    await flushPromises()
    expect(choices[0].getAttribute('aria-checked')).toBe('true')
    expect(choices[0].classList.contains('is-checked')).toBe(true)
  })

  it('opens the appearance panel from the menu, hanging from the account button', async () => {
    fitsAt('fit-tools')
    const w = mountShell()
    mounted.push(w)
    await settle()
    const avatar = w.get('[data-test="open-user-menu"]')
    await avatar.trigger('click')
    await flushPromises()
    ;(document.body.querySelector('[data-test="menu-folded-appearance"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(avatar.attributes('aria-expanded')).toBe('false')
    const panel = document.body.querySelector('[data-test="appearance-panel"]')
    expect(panel).not.toBeNull()
    // Focus went back to the account button as the menu closed (the panel may take it from there).
    const active = document.activeElement
    expect(active === avatar.element || !!panel!.closest('.pop')?.contains(active)).toBe(true)
  })
})

describe('a segmented control outside the page bar never folds (round 19)', () => {
  it('stays a radio group even with the bar folded', async () => {
    const state = createShellBar()
    state.state.rangeFolded = true
    const w = mount(
      defineComponent({
        setup() {
          provide(SHELL_BAR_KEY, state)
          return () => h(UiSegmented, { modelValue: 'today', options: OPTIONS, ariaLabel: 'Range' })
        }
      }),
      { attachTo: document.body, global: { stubs: { Icon: true } } }
    )
    mounted.push(w)
    await nextTick()
    expect(w.find('[data-test="seg-fold"]').exists()).toBe(false)
    expect(w.get('.seg').attributes('role')).toBe('radiogroup')
  })
})

describe('the fold styles (round 19)', () => {
  const shell = strip(readFileSync(resolve(here, '../../../styles/theme/shell.css'), 'utf8'))
  const app = strip(readFileSync(resolve(here, '../../../styles/theme/app.css'), 'utf8'))

  it("folds the tools' words at fit-words and turns search, docs and plaza into 34px icon buttons", () => {
    expect(shell).toMatch(/\.tbar\.fit-words :is\(\.kbd, \.tool__text, \.tool__frozen\) \{ display: none; \}/)
    expect(shell).toMatch(/\.tbar\.fit-words :is\(\.tool--search, \.tool--docs, \.tool--plaza\) \{ width: 34px; padding: 0; justify-content: center; \}/)
    // fit-who folds the account button alone.
    expect(shell).not.toMatch(/\.tbar\.fit-who :is\(\.kbd/)
  })

  it('takes docs, plaza, language and appearance off the tools bar at fit-tools', () => {
    expect(shell).toMatch(/\.tbar\.fit-tools :is\(\.tool--docs, \.tool--plaza, \.tool--lang, \.tool--appearance\) \{ display: none; \}/)
  })

  // Review (round 19): the approved bar keeps the title, the primary action and the range whole. Step 4 folds the
  // other buttons only; a folded label stays the button's accessible name (display: none left an unnamed icon).
  it('folds secondary buttons at step 4, the primary action only past every approved step, all with their names', () => {
    expect(shell).toMatch(/\.cbar\.fit-3 \.cbar__actions \.btn--foldable:not\(\.btn--primary\),/)
    expect(shell).not.toMatch(/\.cbar\.fit-3 \.cbar__actions \.btn--foldable \.btn__label/)
    expect(shell).toMatch(/\.cbar\.fit-primary \.cbar__actions \.btn--primary:not\(\.btn--icon\):has\(> svg\) \.btn__label,/)
    const hidden = /\.btn__label,\s*\.cbar__bulk\.is-tight \.btn--foldable \.btn__label \{([^}]*)\}/.exec(shell)
    expect(hidden?.[1]).toMatch(/clip-path: inset\(50%\)/)
    expect(hidden?.[1]).not.toMatch(/display:\s*none/)
  })

  // Review (round 19): the Chinese user dashboard at 821px and 1024px was 5–10px short of room for "create API key";
  // narrower gaps between the bar's groups come before any more words fold.
  it("narrows the gaps between the bar's groups before the buttons fold their words", () => {
    // (the step's place in the ladder: the fit sequence test above)
    expect(shell).toMatch(/\.cbar\.fit-tight \.cbar__main \{ column-gap: 8px; \}/)
  })

  // Review (round 19): a folded range's longer hidden option ran past the bar's end (absolutely placed at its own
  // width), and the bar took that for overflow (the English channel monitor at 821px went to a title row).
  it("holds the folded range's hidden options to the folded button's box", () => {
    const seg = strip(readFileSync(resolve(here, '../../ui/UiSegmented.vue'), 'utf8'))
    const rule = /\.seg--folded > \.seg__opt:not\(\.seg__fold\) \{([^}]*)\}/.exec(seg)?.[1] ?? ''
    expect(rule).toMatch(/left: 2px;/)
    expect(rule).toMatch(/right: 2px;/)
    expect(rule).toMatch(/overflow: hidden;/)
  })

  it('has no second row for the page bar any more (fit-wrap) and no !important in the folds', () => {
    expect(app).not.toMatch(/fit-wrap|is-wrapped/)
    expect(shell).not.toMatch(/fit-wrap|is-wrapped/)
    expect(shell.match(/\.tbar\.fit-[^{]+\{[^}]*\}/g)!.join('\n')).not.toContain('!important')
  })
})
