import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { getActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminAccessStore } from '@/stores/adminAccess'
import type { MeAccess } from '@/types/adminAccess'
import ChannelsView from '@/views/admin/ChannelsView.vue'

/* Review 11 (G1 #2): on a phone a channel whose description is long shows it in the name's tip, opened by a tap on the
   name. The tap went on to the row, which opened the drawer over the tip (focus into the drawer, the page inert, the
   tip unseen). A tap on the name now only reads the description; a tap anywhere else on the row still opens the drawer. */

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

describe('ChannelsView on a phone: a long description is read from the name, not the drawer (review 11, G1 #2)', () => {
  it('shows the description on a tap on the name and leaves the drawer shut', async () => {
    const wrapper = mountView()
    await flushPromises()
    const name = rowOf('Synthetic long').querySelector('[data-test="table-identity"]')!
    expect(name.querySelector('.cv-desc-mark')).not.toBeNull()
    await tap(name)
    expect(wrapper.find('[data-test="drawer"]').exists()).toBe(false)
    const tip = document.getElementById('sq-tip')!
    expect(tip.hidden).toBe(false)
    expect(tip.textContent).toContain(LONG)
    wrapper.unmount()
  })

  it('still opens the drawer from the rest of the row, and from a name with no tip', async () => {
    const wrapper = mountView()
    await flushPromises()
    const row = rowOf('Synthetic long')
    const other = [...row.querySelectorAll('td')].find((td) => !td.querySelector('[data-test="table-identity"]') && !td.querySelector('button, label'))!
    await tap(other)
    expect(wrapper.get('[data-test="drawer"]').text()).toBe('Synthetic long')
    wrapper.unmount()

    const again = mountView()
    await flushPromises()
    await tap(rowOf('Synthetic short').querySelector('[data-test="table-identity"]')!)
    expect(again.get('[data-test="drawer"]').text()).toBe('Synthetic short')
    again.unmount()
  })
})
