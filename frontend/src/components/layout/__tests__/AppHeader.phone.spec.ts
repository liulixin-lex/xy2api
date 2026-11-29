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

/** A viewport where the phone shell is on: the desktop's min-width query answers no. */
function phoneViewport() {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: !/max-width:\s*820px/.test(query),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }) as unknown as MediaQueryList)
}
afterEach(() => vi.restoreAllMocks())

describe('the floating bar on a phone', () => {
  it('keeps the avatar alone among the tools', async () => {
    phoneViewport()
    const w = mountShell(() => null)
    mounted.push(w)
    await flushPromises()
    const tools = w.get('.tbar')
    expect(tools.find('[data-test="open-user-menu"]').exists()).toBe(true)
    expect(tools.find('[data-test="open-command-palette"]').exists()).toBe(false)
    expect(tools.find('[data-test="header-balance"]').exists()).toBe(false)
    expect(tools.find('[data-test="open-appearance"]').exists()).toBe(false)
  })

  it('folds to one line and opens in place from its arrow or the range; Esc and a press outside fold it', async () => {
    phoneViewport()
    const w = mountShell(() =>
      h(PageBar, { autoRefresh: false, stamp: '09:41' }, { scope: () => h('div', { class: 'the-scope' }, 'today'), actions: () => h('button', { class: 'btn btn--secondary' }, 'act') })
    )
    mounted.push(w)
    await flushPromises()
    const bar = () => w.get('.cbar')
    expect(bar().classes()).not.toContain('m-open')
    await w.get('[data-test="bar-expand"]').trigger('click')
    expect(bar().classes()).toContain('m-open')
    expect(w.get('[data-test="bar-expand"]').attributes('aria-expanded')).toBe('true')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(bar().classes()).not.toContain('m-open')

    // folded, a press on the range opens the bar and does not reach the range
    const picked = vi.fn()
    w.get('.the-scope').element.addEventListener('click', picked)
    await w.get('.the-scope').trigger('click')
    expect(bar().classes()).toContain('m-open')
    expect(picked).not.toHaveBeenCalled()

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await nextTick()
    expect(bar().classes()).not.toContain('m-open')
  })

  it('drops the bulk bar into the dock on the bottom edge; the bar keeps its own content', async () => {
    phoneViewport()
    const bulk = ref(false)
    const w = mountShell(() => h(PageBar, { bulk: bulk.value }, { bulk: () => h('div', { class: 'the-bulk' }, 'selected') }))
    mounted.push(w)
    await flushPromises()
    const dock = () => document.querySelector<HTMLElement>('[data-test="bulk-dock"]')!
    expect(dock()).not.toBeNull()
    expect(dock().classList.contains('is-on')).toBe(false)
    bulk.value = true
    await flushPromises()
    expect(dock().classList.contains('is-on')).toBe(true)
    expect(dock().querySelector('.the-bulk')).not.toBeNull()
    expect(w.find('.cbar .cbar__bulk').exists()).toBe(false)
    expect(w.get('.cbar__main').attributes('inert')).toBeUndefined()
  })

  // Review 2D-13: the dock sits on its own root, away from the bars that carry the page's metric.
  it("writes the page's normalised metric on the dock as it changes", async () => {
    phoneViewport()
    const { effectScope } = await import('vue')
    const { useShellMetric } = await import('@/composables/useShellMetric')
    const metric = ref('tokens')
    const scope = effectScope()
    scope.run(() => useShellMetric(metric))
    const w = mountShell(() => h(PageBar, { bulk: true }, { bulk: () => h('div', 'selected') }))
    mounted.push(w)
    await flushPromises()
    const dock = () => document.querySelector<HTMLElement>('[data-test="bulk-dock"]')!
    expect(dock().dataset.metric).toBe('token')
    metric.value = 'cost'
    await flushPromises()
    expect(dock().dataset.metric).toBe('cost')
    metric.value = 'cache'
    await flushPromises()
    expect(dock().dataset.metric).toBe('cache')
    scope.stop()
  })
})

/** A viewport whose width can change while mounted: every (min-width: Npx) query answers for it and hears the change. */
function liveViewport(start: number) {
  let width = start
  const lists: Array<{ mql: MediaQueryList; fns: Set<(e: { matches: boolean; media: string }) => void> }> = []
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? 0)
    // the shell's own query: not all and (max-width: N) — wider than N
    const notMax = /^not all and \(max-width:\s*([\d.]+)px\)$/.exec(query)
    const fns = new Set<(e: { matches: boolean; media: string }) => void>()
    const mql = {
      media: query,
      get matches() {
        return notMax ? width > Number(notMax[1]) : width >= min
      },
      onchange: null,
      addListener: (fn: never) => fns.add(fn),
      removeListener: (fn: never) => fns.delete(fn),
      addEventListener: (_: string, fn: never) => fns.add(fn),
      removeEventListener: (_: string, fn: never) => fns.delete(fn),
      dispatchEvent: () => true
    } as unknown as MediaQueryList
    lists.push({ mql, fns })
    return mql
  })
  return (next: number) => {
    width = next
    for (const { mql, fns } of lists) fns.forEach((fn) => fn({ matches: mql.matches, media: mql.media }))
  }
}

// Review 2D-7: a popover left open on the desktop came back by itself after a trip across 820px.
describe('crossing 820px with a tool popover open', () => {
  for (const tool of [
    { name: 'balance', button: '[data-test="header-balance"]', panel: '.kv-pop' },
    { name: 'appearance', button: '[data-test="open-appearance"]', panel: '[aria-label="nav.appearance"]' }
  ]) {
    it(`closes the ${tool.name} popover as the desktop tools go, focus on the avatar, and nothing opens on the way back`, async () => {
      const resize = liveViewport(1440)
      const w = mountShell(() => null)
      mounted.push(w)
      await flushPromises()
      const button = w.get(tool.button)
      ;(button.element as HTMLElement).focus()
      await button.trigger('click')
      await flushPromises()
      expect(button.attributes('aria-expanded')).toBe('true')
      expect(document.querySelector(`.pop${tool.panel}, .pop ${tool.panel}`)).not.toBeNull()

      resize(820)
      await flushPromises()
      expect(w.find(tool.button).exists()).toBe(false)
      expect(document.activeElement).toBe(w.get('[data-test="open-user-menu"]').element)

      resize(821)
      await flushPromises()
      expect(w.get(tool.button).attributes('aria-expanded')).toBe('false')
      await new Promise((r) => setTimeout(r, 250))
      expect(document.querySelector(`.pop${tool.panel}, .pop ${tool.panel}`)).toBeNull()
    })
  }
})

// Review 2D-4: the bar's Esc listener is older than a dialog mounted on first use, so one Esc closed the dialog and
// cleared the selection with it.
describe('Esc with the bulk bar on and a dialog opened from it', () => {
  it('closes the dialog first; only the next Esc clears the selection', async () => {
    const { default: BaseDialog } = await import('@/components/common/BaseDialog.vue')
    const show = ref(false)
    const cleared = vi.fn()
    const w = mountShell(() =>
      h('div', [
        h(PageBar, { bulk: true, onClearBulk: cleared }, { bulk: () => h('button', { class: 'bulk-edit' }, 'edit') }),
        // mounted on first open, as the page's bulk edit dialog is
        show.value ? h(BaseDialog, { show: true, title: 'Bulk edit', onClose: () => (show.value = false) }, () => 'form') : null
      ])
    )
    mounted.push(w)
    await flushPromises()
    show.value = true
    await flushPromises()
    expect(document.querySelector('[data-base-dialog]')).not.toBeNull()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(show.value).toBe(false)
    expect(cleared).not.toHaveBeenCalled()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(cleared).toHaveBeenCalledTimes(1)
  })
})

// Review 2D-5: on body, the dock was outside the page root the overlay stack gives focus back to.
describe('the bulk dock is page content', () => {
  it('sits in #app outside the column, and a dialog opened from it gives focus back to its button', async () => {
    phoneViewport()
    const { default: BaseDialog } = await import('@/components/common/BaseDialog.vue')
    const app = document.createElement('div')
    app.id = 'app'
    document.body.appendChild(app)
    const show = ref(false)
    const Shell = defineComponent({
      setup() {
        provide(SHELL_BAR_KEY, createShellBar())
        return () =>
          h('div', { class: 'main-col' }, [
            h(AppHeader),
            h('main', [
              h(PageBar, { bulk: true }, { bulk: () => h('button', { class: 'bulk-edit', 'data-test': 'bulk-edit', onClick: () => (show.value = true) }, 'edit') }),
              show.value ? h(BaseDialog, { show: true, title: 'Bulk edit', onClose: () => (show.value = false) }, () => 'form') : null
            ])
          ])
      }
    })
    const w = mount(Shell, { attachTo: app, global: { stubs: { Icon: true, RouterLink: { template: '<a><slot /></a>' } } } })
    mounted.push(w)
    await flushPromises()
    const dock = document.querySelector<HTMLElement>('[data-test="bulk-dock"]')!
    expect(dock.parentElement).toBe(app)
    expect(dock.closest('.main-col')).toBeNull()

    const edit = document.querySelector<HTMLButtonElement>('[data-test="bulk-edit"]')!
    edit.focus()
    edit.click()
    await flushPromises()
    // the page, dock included, is inert under the dialog
    expect(app.inert).toBe(true)
    document.querySelector<HTMLButtonElement>('[data-base-dialog] .dialog-close')!.click()
    await flushPromises()
    expect(app.inert).toBe(false)
    expect(document.activeElement).toBe(edit)
  })
})
