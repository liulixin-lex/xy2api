import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { getActivePinia } from 'pinia'
import { useAdminAccessStore } from '@/stores/adminAccess'
import type { MeAccess } from '@/types/adminAccess'
import ProxiesView from '../ProxiesView.vue'
import { MenuStub, PageBarStub } from './paperDeskStubs'

const { list, getAllWithCount, batchDelete } = vi.hoisted(() => ({
  list: vi.fn(),
  getAllWithCount: vi.fn(),
  batchDelete: vi.fn()
}))
vi.mock('@/api/admin', () => ({ adminAPI: { proxies: { list, getAllWithCount, batchDelete } } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...await vi.importActual<typeof import('vue-i18n')>('vue-i18n'),
  useI18n: () => ({ t: (key: string) => key })
}))

const mountView = () => shallowMount(ProxiesView, {
  global: { stubs: {
    AppLayout: { template: '<div><slot /></div>' },
    PageBar: PageBarStub,
    UiBulkBar: { props: ['count'], emits: ['clear'], template: '<div><span>{{ count }}</span><button data-test="bulk-clear" @click="$emit(\'clear\')" /><slot /></div>' },
    UiMenu: MenuStub,
    PaperToolRow: { template: '<div><slot /><slot name="tools" /></div>' },
    TablePageLayout: { template: '<div><slot name="filters" /><slot name="table" /></div>' },
    DataTable: {
      props: ['data', 'selectedKeys'],
      emits: ['update:selectedKeys'],
      template: '<button data-test="pick" @click="$emit(\'update:selectedKeys\', data.map(row => row.id))">{{ selectedKeys.join(",") }}</button>'
    },
    ConfirmDialog: {
      props: ['show', 'title'],
      emits: ['confirm'],
      template: '<button v-if="show" :data-dialog="title" @click="$emit(\'confirm\')" />'
    }
  } }
})

let wrapper: ReturnType<typeof mountView>
beforeEach(() => {
  vi.clearAllMocks()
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
    items: [
      { id: 9, name: 'a', protocol: 'http', host: 'a.example', port: 80, status: 'active' },
      { id: 11, name: 'b', protocol: 'http', host: 'b.example', port: 80, status: 'active' }
    ],
    total: 2,
    pages: 1
  })
  getAllWithCount.mockResolvedValue([])
  batchDelete.mockResolvedValue({ deleted_ids: [9, 11], skipped: [] })
})
afterEach(() => wrapper?.unmount())

describe('ProxiesView selection', () => {
  it('deletes the rows picked in the shared table from the bulk bar', async () => {
    wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('[data-test="proxy-bulk-bar"]').exists()).toBe(false)

    await wrapper.get('[data-test="pick"]').trigger('click')
    expect(wrapper.get('[data-test="pick"]').text()).toBe('9,11')
    expect(wrapper.get('[data-test="proxy-bulk-bar"]').text()).toContain('2')

    await wrapper.get('[data-test="bulk-delete"]').trigger('click')
    await wrapper.get('[data-dialog="admin.proxies.batchDelete"]').trigger('click')
    await flushPromises()

    expect(batchDelete).toHaveBeenCalledWith([9, 11])
    expect(wrapper.get('[data-test="pick"]').text()).toBe('')
    expect(wrapper.find('[data-test="proxy-bulk-bar"]').exists()).toBe(false)
  })

  it('names the ticked rows in "More actions" and clears the pick from the bulk bar', async () => {
    wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-test="proxy-more-actions"]').trigger('click')
    expect(wrapper.get('[data-key="test"]').text()).toBe('admin.proxiesDesk.tools.testAll')

    await wrapper.get('[data-test="pick"]').trigger('click')
    expect(wrapper.get('[data-key="test"]').text()).toBe('admin.proxiesDesk.tools.testSelected')
    await wrapper.get('[data-test="bulk-clear"]').trigger('click')
    expect(wrapper.get('[data-test="pick"]').text()).toBe('')
  })
})
