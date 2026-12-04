import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { getActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminAccessStore } from '@/stores/adminAccess'
import type { MeAccess } from '@/types/adminAccess'
import ChannelsView from '@/views/admin/ChannelsView.vue'

/* Round 18 (G1, G2, G3): from 768px the pricing list writes one field a column — the name, its description (its own
   column, wrapping inside 320px), the platforms, and the three counts right-aligned (groups, pricing entries, the models
   they price); no column takes the spare width (no flex). */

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

// A desktop: every min-width query matches.
const phoneMedia = ((query: string) => ({
  matches: query.includes('min-width'),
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
      { id: 1, name: 'Synthetic long', description: LONG, status: 'active', group_ids: [4, 5], model_pricing: [{ platform: 'openai', models: ['gpt-5.1', 'gpt-5.1-codex'] }, { platform: 'openai', models: ['gpt-image-1'] }] },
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

describe('ChannelsView pricing list columns (round 18)', () => {
  it('writes the description in its own column and the counts apart, right-aligned, with no flex column', async () => {
    const wrapper = mountView()
    await flushPromises()
    const columns = wrapper.findComponent({ name: 'DataTable' }).props('columns') as Array<{ key: string; align?: string; flex?: boolean; wrap?: number }>
    const keys = columns.map((c) => c.key)
    expect(keys.slice(0, 2)).toEqual(['name', 'description'])
    expect(keys).toEqual(expect.arrayContaining(['group_count', 'pricing_count', 'model_count']))
    expect(keys.indexOf('pricing_count') + 1).toBe(keys.indexOf('model_count'))
    for (const key of ['group_count', 'pricing_count', 'model_count']) expect(columns.find((c) => c.key === key)!.align).toBe('right')
    expect(columns.some((c) => c.flex)).toBe(false)
    expect(columns.find((c) => c.key === 'description')!.wrap).toBe(320)
    const long = [...document.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes('Synthetic long'))!
    const nameCell = long.querySelector('td')!
    expect(nameCell.textContent).not.toContain('A synthetic channel') // the description is not under the name
    expect(long.textContent).toContain(LONG)
    const cells = [...long.querySelectorAll('td')].map((td) => (td.textContent ?? '').replace(/\u200b/g, '').trim())
    const at = (key: string) => cells[keys.indexOf(key)]
    expect(at('pricing_count')).toBe('2')
    expect(at('model_count')).toBe('3')
  })
})
