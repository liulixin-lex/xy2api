import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { getActivePinia } from 'pinia'
import { useAdminAccessStore } from '@/stores/adminAccess'
import type { MeAccess } from '@/types/adminAccess'
import ProxiesView from '../ProxiesView.vue'

const { list, getAllWithCount, copyToClipboard } = vi.hoisted(() => ({ list: vi.fn(), getAllWithCount: vi.fn(), copyToClipboard: vi.fn() }))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard }) }))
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
    items: [{ id: 9, name: 'a', protocol: 'http', host: 'proxy.example', port: 8080, username: 'u', password: 'sample-secret', status: 'active' }],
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
    expect(items.map(item => item.dataset.key)).toEqual(['url', 'authenticated-address', 'address'])
    expect(items[0].textContent).toContain('u:••••••@proxy.example:8080')
    expect(items.map(item => item.outerHTML).join('')).not.toContain('sample-secret')
    items[0].click()
    await flushPromises()
    expect(copyToClipboard).toHaveBeenCalledWith('http://u:sample-secret@proxy.example:8080', expect.any(Object))
    expect(document.querySelector('.menu__item')).toBeNull()
  })

  it('shows only the address and its copy tool, keeping the tool visible while the menu is open', async () => {
    wrapper = mountView()
    await flushPromises()
    const address = wrapper.get('[data-test="address"]')
    expect(address.text()).toBe('proxy.example:8080')
    expect(address.findAll('button')).toHaveLength(1)
    const copy = address.get('button')
    expect(copy.classes()).toContain('row-tool')
    expect(copy.classes()).not.toContain('is-open')
    await copy.trigger('contextmenu')
    await flushPromises()
    expect(wrapper.get('[data-test="address"] button').classes()).toContain('is-open')
  })
})

