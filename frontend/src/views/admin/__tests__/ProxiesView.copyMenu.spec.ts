import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { getActivePinia } from 'pinia'
import { useAdminAccessStore } from '@/stores/adminAccess'
import type { MeAccess } from '@/types/adminAccess'
import ProxiesView from '../ProxiesView.vue'

const { list, getAllWithCount } = vi.hoisted(() => ({ list: vi.fn(), getAllWithCount: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { proxies: { list, getAllWithCount } } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...await vi.importActual<typeof import('vue-i18n')>('vue-i18n'),
  useI18n: () => ({ t: (key: string) => key })
}))

const mountView = () => shallowMount(ProxiesView, {
  attachTo: document.body,
  global: { stubs: {
    AppLayout: { template: '<div><slot /></div>' },
    TablePageLayout: { template: '<div><slot name="table" /></div>' },
    DataTable: { props: ['data'], template: '<div v-for="row in data" :key="row.id" data-test="address"><slot name="cell-address" :row="row" /></div>' },
    UiMenu: false,
    UiPopover: false,
    Teleport: false
  } }
})

const size = { innerWidth: window.innerWidth, innerHeight: window.innerHeight }
let wrapper: ReturnType<typeof mountView>
beforeEach(() => {
  getActivePinia()!.state.value.auth = { user: { id: 7, role: 'operator' }, runMode: 'standard' }
  const access = useAdminAccessStore()
  access.access = {
    role: 'operator',
    is_super_admin: false,
    modules: { proxies: 'manage' },
    flags: [],
    settings: {} as MeAccess['settings'],
    custom_menu_items: []
  }
  access.loaded = true
  list.mockResolvedValue({
    items: [{ id: 9, name: 'a', protocol: 'http', host: 'proxy.example', port: 8080, username: 'u', password: 'p', status: 'active' }],
    total: 1,
    pages: 1
  })
  getAllWithCount.mockResolvedValue([])
  Object.assign(window, { innerWidth: 390, innerHeight: 844 })
})
afterEach(() => {
  wrapper?.unmount()
  Object.assign(window, size)
  vi.restoreAllMocks()
})

// 3F: the copy-format menu is the kit's UiMenu (a popover under the copy button kept on screen, a bottom sheet on a
// phone); its placement is UiPopover's. Here: it opens on a right click with one item per format and closes on a
// pick.
describe('ProxiesView copy-format menu', () => {
  it('opens on a right click with one item per format and closes on a pick', async () => {
    wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-test="address"] button').trigger('contextmenu')
    await flushPromises()

    const items = [...document.querySelectorAll<HTMLButtonElement>('.menu__item')]
    expect(items).toHaveLength(3)
    items[2].click()
    await flushPromises()
    expect(document.querySelector('.menu__item')).toBeNull()
  })

  // Round 11 D1 (less noise): the copy and show-password buttons are the row's quiet tools (shown on the row's hover or
  // focus with a mouse, rowTools.css); the copy button stays shown while its format menu is open.
  it('marks the address and password buttons as quiet row tools, the copy one held open with its menu', async () => {
    wrapper = mountView()
    await flushPromises()
    const [copy, reveal] = wrapper.findAll('[data-test="address"] button')
    expect(copy.classes()).toContain('row-tool')
    expect(reveal.classes()).toContain('row-tool')
    expect(copy.classes()).not.toContain('is-open')
    await copy.trigger('contextmenu')
    await flushPromises()
    expect(wrapper.get('[data-test="address"] button').classes()).toContain('is-open')
  })
})

