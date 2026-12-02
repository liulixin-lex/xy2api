import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, provide, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createShellBar, SHELL_BAR_KEY } from '../shellBar'

const stores = vi.hoisted(() => ({
  auth: null as null | Record<string, unknown>,
  app: null as null | Record<string, unknown>
}))
const route = vi.hoisted(() => ({ name: 'Accounts', path: '/admin/accounts', meta: { titleKey: 'nav.accounts', descriptionKey: 'nav.accountsDescription' } as Record<string, unknown>, params: {} }))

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
vi.mock('@/components/common/AnnouncementBell.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/common/SubscriptionProgressMini.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/common/LocaleSwitcher.vue', () => ({ default: { render: () => null } }))

import AppHeader from '../AppHeader.vue'
import PageBar from '../PageBar.vue'

function setupStores() {
  stores.auth = reactive({
    user: { id: 1, username: 'operator', email: 'op@example.com', role: 'admin', balance: 12.5, frozen_balance: 2 },
    isAdmin: true,
    isSimpleMode: false,
    logout: vi.fn()
  })
  stores.app = reactive({
    contactInfo: '',
    docUrl: '',
    cachedPublicSettings: {},
    toggleMobileSidebar: vi.fn()
  })
}

/** The layout's part: the shared bar state, the header, and a page with a PageBar. */
function mountShell(page: () => ReturnType<typeof h> | null) {
  const Shell = defineComponent({
    setup() {
      provide(SHELL_BAR_KEY, createShellBar())
      return () => h('div', [h(AppHeader), h('main', [page()])])
    }
  })
  return mount(Shell, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a><slot /></a>' } } } })
}

const mounted: Array<{ unmount: () => void }> = []
beforeEach(() => setupStores())
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('the floating bar', () => {
  it("shows the route's title on one line, with no subtitle line; the description is the title's tip", () => {
    const w = mountShell(() => null)
    mounted.push(w)
    const title = w.get('[data-test="page-title"]')
    expect(title.text()).toBe('nav.accounts')
    expect(title.classes()).not.toContain('truncate')
    // focusable so the description reaches keyboard users as its tip
    expect(title.attributes('tabindex')).toBe('0')
    expect(w.text()).not.toContain('nav.accountsDescription')
  })

  it('takes the title, the stamp, the scope, the actions and the refresh cluster from the page', async () => {
    const auto = ref(false)
    const onRefresh = vi.fn()
    const w = mountShell(() =>
      h(
        PageBar,
        { title: 'Usage', stamp: '21:40', autoRefresh: auto.value, 'onUpdate:autoRefresh': (v: boolean) => (auto.value = v), onRefresh },
        { scope: () => h('span', { class: 'probe-scope' }, 'Today'), actions: () => h('button', { class: 'probe-action' }, 'Add') }
      )
    )
    mounted.push(w)
    await flushPromises()
    expect(w.get('[data-test="page-title"]').text()).toBe('Usage')
    expect(w.get('[data-test="bar-stamp"]').text()).toContain('21:40')
    expect(w.get('.cbar__scope .probe-scope').text()).toBe('Today')
    expect(w.get('.cbar__actions .probe-action').text()).toBe('Add')

    await w.get('[data-test="bar-refresh"]').trigger('click')
    expect(onRefresh).toHaveBeenCalledTimes(1)
    await w.get('[data-test="bar-auto-refresh"]').trigger('click')
    expect(auto.value).toBe(true)
  })

  it('gives way step by step when a filter chip is clipped, though the bar itself does not overflow', async () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => (queueMicrotask(() => cb(0)), 1))
    const w = mountShell(() =>
      h(PageBar, { title: 'Usage', stamp: '21:40', autoRefresh: false }, { filters: () => h('span', { class: 'chip' }, 'Model claude-sonnet-4-8') })
    )
    mounted.push(w)
    await flushPromises()
    const cbar = w.get('.cbar').element
    expect(cbar.className).not.toContain('fit-1')
    // The chips clip by 20px until the stamp's label and the switch's label give their room (fit-2).
    const filters = w.get('.cbar__filters').element as HTMLElement
    Object.defineProperty(filters, 'clientWidth', { configurable: true, get: () => (cbar.classList.contains('fit-2') ? 200 : 180) })
    Object.defineProperty(filters, 'scrollWidth', { configurable: true, get: () => 200 })
    filters.appendChild(document.createElement('span'))
    await flushPromises()
    await nextTick()
    expect(cbar.className).toContain('fit-1')
    expect(cbar.className).toContain('fit-2')
    expect(cbar.className).not.toContain('fit-3')
    raf.mockRestore()
  })

  // Round 15: at 125/150% zoom on Windows a chip that fits read one pixel over on both scrollWidth and clientWidth (and
  // its ✕'s hit area poked 1px past it): the bar climbed every level for it and gave the title a row of its own (the
  // accounts page filtered to Gemini). Two pixels are rounding, not a cut chip.
  it('keeps the title in the bar when a chip ends within two pixels of the slot', async () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => (queueMicrotask(() => cb(0)), 1))
    const w = mountShell(() =>
      h(PageBar, { title: 'Accounts', stamp: '21:40', autoRefresh: false }, { filters: () => h('span', { class: 'chip' }, 'Platform Gemini') })
    )
    mounted.push(w)
    await flushPromises()
    const cbar = w.get('.cbar').element
    const filters = w.get('.cbar__filters').element as HTMLElement
    Object.defineProperty(filters, 'clientWidth', { configurable: true, get: () => 118 })
    Object.defineProperty(filters, 'scrollWidth', { configurable: true, get: () => 120 })
    filters.appendChild(document.createElement('span'))
    await flushPromises()
    await nextTick()
    expect(cbar.className).not.toMatch(/fit-/)
    expect(w.find('[data-test="page-title"]').exists()).toBe(true)
    expect(w.get('.bars').classes()).not.toContain('has-title-row')
    raf.mockRestore()
  })

  // Round 15: the bar drives the chips' own fit (shellBar fitChips) at each level it tries, so one layout gives one
  // answer and the chips fold into "+N" only once the bar has folded its own labels and stamp.
  it('runs the filter chips\' fit at each level it tries, and stops at the first level where they fit', async () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => (queueMicrotask(() => cb(0)), 1))
    const bar = createShellBar()
    const levels: string[] = []
    const Shell = defineComponent({
      setup() {
        provide(SHELL_BAR_KEY, bar)
        return () => h('div', [h(AppHeader), h('main', [h(PageBar, { title: 'Accounts', stamp: '21:40', autoRefresh: false }, { filters: () => h('span', { class: 'chip' }, 'Platform Gemini') })])])
      }
    })
    const w = mount(Shell, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a><slot /></a>' } } } })
    mounted.push(w)
    await flushPromises()
    const cbar = w.get('.cbar').element
    const filters = w.get('.cbar__filters').element as HTMLElement
    // The chips fit once the stamp's and the switch's labels have given their room (fit-2).
    Object.defineProperty(filters, 'clientWidth', { configurable: true, get: () => (cbar.classList.contains('fit-2') ? 200 : 150) })
    Object.defineProperty(filters, 'scrollWidth', { configurable: true, get: () => 200 })
    bar.state.fitChips = vi.fn(async () => {
      levels.push(cbar.getAttribute('data-fit') ?? '')
    })
    filters.appendChild(document.createElement('span'))
    await flushPromises()
    await nextTick()
    expect(levels).toEqual(['0', '1', '2'])
    expect(cbar.className).toContain('fit-2')
    expect(cbar.className).not.toContain('fit-3')
    raf.mockRestore()
  })

  it('leaves no refresh cluster, scope or actions for a page that sets none', () => {
    const w = mountShell(() => null)
    mounted.push(w)
    expect(w.find('[data-test="bar-refresh"]').exists()).toBe(false)
    expect(w.find('[data-test="bar-stamp"]').exists()).toBe(false)
    expect((w.get('.cbar__scope').element as HTMLElement).style.display).toBe('none')
  })

  it('shows a filters slot that a page adds after mount, though no prop of the bar changes', async () => {
    const chips = ref<string[]>([])
    const w = mountShell(() =>
      h(PageBar, { stamp: '21:40' }, chips.value.length ? { filters: () => h('span', { class: 'probe-chip' }, chips.value[0]) } : {})
    )
    mounted.push(w)
    await flushPromises()
    expect((w.get('.cbar__filters').element as HTMLElement).style.display).toBe('none')
    chips.value = ['Protocol SOCKS5']
    await flushPromises()
    expect((w.get('.cbar__filters').element as HTMLElement).style.display).toBe('')
    expect(w.get('.cbar__filters .probe-chip').text()).toBe('Protocol SOCKS5')
    chips.value = []
    await flushPromises()
    expect((w.get('.cbar__filters').element as HTMLElement).style.display).toBe('none')
  })

  it("swaps the bar's content for the bulk bar in place, and Esc clears the selection", async () => {
    const bulk = ref(true)
    const onClear = vi.fn(() => (bulk.value = false))
    const w = mountShell(() =>
      h(PageBar, { bulk: bulk.value, onClearBulk: onClear }, { bulk: () => h('span', { class: 'probe-bulk' }, '3 selected') })
    )
    mounted.push(w)
    await flushPromises()
    expect(w.get('.cbar').classes()).toContain('is-bulk')
    expect(w.get('.cbar__bulk .probe-bulk').exists()).toBe(true)
    // the bar's own content is out of the tab order while the bulk bar shows
    expect(w.get('.cbar__main').attributes('inert')).toBeDefined()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(onClear).toHaveBeenCalledTimes(1)
    expect(w.get('.cbar').classes()).not.toContain('is-bulk')
  })

  it('opens the balance details with a click (touch reaches them too)', async () => {
    const w = mountShell(() => null)
    mounted.push(w)
    await w.get('[data-test="header-balance"]').trigger('click')
    await flushPromises()
    const pop = document.body.querySelector('.pop .kv-pop')
    expect(pop?.textContent).toContain('$12.50')
    expect(pop?.textContent).toContain('$2.00')
    expect(pop?.textContent).toContain('$14.50')
  })

  it("keeps the account menu's entries, folding the search into it below 768px", async () => {
    const w = mountShell(() => null)
    mounted.push(w)
    await w.get('[data-test="open-user-menu"]').trigger('click')
    await flushPromises()
    const menu = document.body.querySelector('[data-test="user-menu"]')
    expect(menu).not.toBeNull()
    expect(menu!.querySelector('[data-test="menu-search"]')?.className).toContain('md:hidden')
    expect(menu!.textContent).toContain('nav.profile')
    expect(menu!.textContent).toContain('nav.apiKeys')
    expect(menu!.textContent).toContain('nav.logout')
    expect(menu!.textContent).toContain('op@example.com')
  })

  // Round 11 A0 M-07: under a coarse pointer every tool on the bar, the account button too, takes the same 40px hit area.
  it('gives the account button the same touch hit area as the other tools', () => {
    const w = mountShell(() => null)
    mounted.push(w)
    const tools = w.findAll('.header-tools > button.tool')
    expect(tools.length).toBeGreaterThan(2)
    for (const tool of tools) expect(tool.classes(), tool.attributes('aria-label')).toContain('header-hit')
  })

  // Review 1A-4: a title that does not fit beside the tools even with everything else folded takes a row of its own.
  it('moves the whole title to its own row under the bars when nothing else can give way', async () => {
    const width = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') && this.querySelector('.cbar__title') ? 500 : 100
    })
    const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') ? 200 : 0
    })
    try {
      const w = mountShell(() => null)
      mounted.push(w)
      await new Promise((r) => setTimeout(r, 40))
      await flushPromises()
      expect(w.find('.cbar__title').exists()).toBe(false)
      const title = w.get('.bars__title')
      expect(title.text()).toBe('nav.accounts')
      expect(title.attributes('data-test')).toBe('page-title')
      expect(w.get('.bars').classes()).toContain('has-title-row')
    } finally {
      width.mockRestore()
      client.mockRestore()
    }
  })

  it('keeps the title in the bar when it fits', async () => {
    const w = mountShell(() => null)
    mounted.push(w)
    await new Promise((r) => setTimeout(r, 40))
    await flushPromises()
    expect(w.find('.bars__title').exists()).toBe(false)
    expect(w.get('.cbar__title').text()).toBe('nav.accounts')
  })

  // Round 11 (M): a refresh (a new time in the stamp, the ring starting over) keeps the bar at the level it is folded to
  // while that still fits: one measure, instead of unfolding it and laying the page out once per level again.
  it('re-checks only its own fold level on a refresh, and starts over when the content changes', async () => {
    let reads = 0
    // The bar overflows unless at least the first fold step is on
    const width = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (!this.classList.contains('cbar__main')) return 0
      reads++
      return this.closest('.cbar')?.classList.contains('fit-1') ? 150 : 260
    })
    const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') ? 200 : 0
    })
    let bar!: ReturnType<typeof createShellBar>
    const Shell = defineComponent({
      setup() {
        bar = createShellBar()
        provide(SHELL_BAR_KEY, bar)
        return () => h('div', [h(AppHeader), h('main')])
      }
    })
    try {
      const w = mount(Shell, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a><slot /></a>' } } } })
      mounted.push(w)
      await new Promise((r) => setTimeout(r, 40))
      await flushPromises()
      expect(w.get('.cbar').classes()).toContain('fit-1')
      reads = 0
      bar.state.revision++
      await new Promise((r) => setTimeout(r, 40))
      await flushPromises()
      expect(reads).toBe(1)
      expect(w.get('.cbar').classes()).toContain('fit-1')
      reads = 0
      bar.state.title = 'A different title'
      await new Promise((r) => setTimeout(r, 40))
      await flushPromises()
      expect(reads).toBe(2)
      expect(w.get('.cbar').classes()).toContain('fit-1')
    } finally {
      width.mockRestore()
      client.mockRestore()
    }
  })

  // Round 11, F1: the refresh check read the bar's width in the animation frame of the change that caused it, which on
  // a list page is the frame that brings the new rows: the read laid the whole page out there and then (160–176ms at 4x
  // CPU on the admin usage page). It waits until that frame is out, when the layout is done and the read costs nothing.
  it('checks its fold level on a refresh after the frame is out, not inside it', async () => {
    let reads = 0
    const width = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('cbar__main')) reads++
      return 0
    })
    let bar!: ReturnType<typeof createShellBar>
    const Shell = defineComponent({
      setup() {
        bar = createShellBar()
        provide(SHELL_BAR_KEY, bar)
        return () => h('div', [h(AppHeader), h('main')])
      }
    })
    try {
      const w = mount(Shell, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a><slot /></a>' } } } })
      mounted.push(w)
      await new Promise((r) => setTimeout(r, 40))
      await flushPromises()
      const frames: FrameRequestCallback[] = []
      const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => (frames.push(cb), frames.length))
      try {
        reads = 0
        bar.state.revision++
        await nextTick()
        while (frames.length) frames.shift()!(0)
        expect(reads).toBe(0)
        await new Promise((r) => setTimeout(r, 0))
        expect(reads).toBe(1)
      } finally {
        raf.mockRestore()
      }
    } finally {
      width.mockRestore()
    }
  })

  // Round 11, F1: the bar watched its content through a getter that returned a new array on each run, so every update
  // of the page's bar (the same stamp and refresh handed again, as a list page does on each reload) refitted the bar from
  // the unfolded state, reading its width in the frame of the new rows (43–221ms at 4x CPU on the admin usage page).
  it('does not refit when the page hands the same content again', async () => {
    let reads = 0
    const width = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('cbar__main')) reads++
      return 0
    })
    let bar!: ReturnType<typeof createShellBar>
    const Shell = defineComponent({
      setup() {
        bar = createShellBar()
        provide(SHELL_BAR_KEY, bar)
        return () => h('div', [h(AppHeader), h('main')])
      }
    })
    try {
      const w = mount(Shell, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a><slot /></a>' } } } })
      mounted.push(w)
      bar.state.title = 'Usage'
      bar.state.stamp = { time: '21:40', label: 'Updated', tone: undefined } as never
      bar.state.refresh = { onRefresh: () => {}, autoRefresh: false } as never
      await new Promise((r) => setTimeout(r, 40))
      await flushPromises()
      reads = 0
      bar.state.stamp = { time: '21:40', label: 'Updated', tone: undefined } as never
      bar.state.refresh = { onRefresh: () => {}, autoRefresh: true } as never
      await new Promise((r) => setTimeout(r, 40))
      await flushPromises()
      expect(reads).toBe(0)
    } finally {
      width.mockRestore()
    }
  })
})
