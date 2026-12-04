import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { getActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminAccessStore } from '@/stores/adminAccess'
import type { MeAccess } from '@/types/adminAccess'
import ChannelsView from '@/views/admin/ChannelsView.vue'

const { listChannels, getGroups } = vi.hoisted(() => ({ listChannels: vi.fn(), getGroups: vi.fn() }))

vi.mock('@/api/admin', () => ({
  adminAPI: {
    channels: { list: listChannels, update: vi.fn() },
    groups: { getAll: getGroups },
    settings: { getWebSearchEmulationConfig: vi.fn().mockResolvedValue({ enabled: false }) },
  },
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'en' } }),
}))

const LONG = 'A synthetic channel kept for the integration tests of the pricing rules, with notes long enough to fold away'

// A phone: below 768px (and not a desktop).
const phoneMedia = ((query: string) => ({
  matches: query !== '(min-width: 768px)' && query !== '(min-width: 1024px)',
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
})) as unknown as typeof window.matchMedia

const DrawerStub = defineComponent({
  props: { open: Boolean, channel: { type: Object, default: null } },
  template: '<div v-if="open" data-test="drawer">{{ channel && channel.name }}</div>',
})

let originalMatchMedia: typeof window.matchMedia
beforeEach(() => {
  originalMatchMedia = window.matchMedia
  window.matchMedia = phoneMedia
  getActivePinia()!.state.value.auth = { user: { id: 1, role: 'admin' }, runMode: 'standard' }
  const access = useAdminAccessStore()
  access.access = { role: 'admin', is_super_admin: true, modules: { channels: 'manage' }, flags: [], settings: {} as MeAccess['settings'], custom_menu_items: [] }
  access.loaded = true
  getGroups.mockResolvedValue([])
  listChannels.mockResolvedValue({
    items: [
      { id: 1, name: 'Synthetic long', description: LONG, status: 'active', group_ids: [], model_pricing: [] },
      { id: 2, name: 'Synthetic short', description: 'Short note', status: 'active', group_ids: [], model_pricing: [] },
    ],
    total: 2,
  })
})
afterEach(() => {
  window.matchMedia = originalMatchMedia
  document.body.innerHTML = ''
})

const mountView = () =>
  mount(ChannelsView, {
    attachTo: document.body,
    global: {
      plugins: [getActivePinia()!],
      stubs: {
        AppLayout: defineComponent({ template: '<main><slot /></main>' }),
        TablePageLayout: defineComponent({ template: '<section><slot name="filters" /><slot name="table" /><slot name="pagination" /></section>' }),
        ChannelDrawer: DrawerStub,
        Pagination: true,
        ConfirmDialog: true,
        Icon: true,
        PlatformIcon: true,
      },
    },
  })

/** A tap: the touch pointer's press, then the click the browser sends after it. */
async function tap(el: Element) {
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true }))
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await flushPromises()
}
const rowOf = (name: string) => [...document.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(name))!

describe('ChannelsView phone columns', () => {
  it('keeps both long and short descriptions outside the identity, with their own saved column', async () => {
    localStorage.removeItem('admin-channels-hidden-columns-phone')
    const wrapper = mountView()
    await flushPromises()
    expect(rowOf('Synthetic long').querySelector('.cv-name')?.textContent).toBe('Synthetic long')
    expect(wrapper.find('td .cv-desc').exists()).toBe(false)
    await wrapper.get('[data-test="channel-columns"]').trigger('click')
    await flushPromises()
    const choice = document.querySelector<HTMLInputElement>('[data-test="channel-columns-description"] input')!
    choice.click()
    await flushPromises()
    expect(wrapper.findAll('td .cv-desc').map(cell => cell.text())).toEqual([LONG, 'Short note'])
    expect(rowOf('Synthetic short').querySelector('.cv-name')?.textContent).toBe('Synthetic short')
    expect(JSON.parse(localStorage.getItem('admin-channels-hidden-columns-phone')!)).toEqual([])
    wrapper.unmount()
    localStorage.removeItem('admin-channels-hidden-columns-phone')
  })

  it.each(['Synthetic long', 'Synthetic short'])('opens the normal drawer from the name of %s', async name => {
    const wrapper = mountView()
    await flushPromises()
    await tap(rowOf(name).querySelector('.cv-name')!)
    expect(wrapper.get('[data-test="drawer"]').text()).toBe(name)
    wrapper.unmount()
  })
})
