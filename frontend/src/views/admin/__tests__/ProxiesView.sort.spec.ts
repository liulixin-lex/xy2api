import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import type { MenuItem } from '@/components/ui/types'
import ProxiesView from '../ProxiesView.vue'
import { PageBarStub, SegmentedStub, SelectStub } from './paperDeskStubs'

const { listProxies, getAllWithCount } = vi.hoisted(() => ({ listProxies: vi.fn(), getAllWithCount: vi.fn() }))

vi.mock('@/api/admin', () => ({ adminAPI: { proxies: { list: listProxies, getAllWithCount } } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const mountView = () =>
  shallowMount(ProxiesView, {
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: { template: '<div><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>' },
        DataTable: { name: 'DataTable', props: ['data', 'columns', 'sort'], emits: ['sort'], template: '<div />' },
        UiSegmented: SegmentedStub,
        Select: SelectStub
      }
    }
  })

let wrapper: ReturnType<typeof mountView>

beforeEach(() => {
  vi.clearAllMocks()
  getAllWithCount.mockResolvedValue([])
  listProxies.mockResolvedValue({ items: [], total: 0, pages: 0 })
})
afterEach(() => wrapper?.unmount())

/** The "more actions" menu (the tool row's and a phone's "⋯" open the same one). */
const toolsMenu = () => wrapper.findAllComponents({ name: 'UiMenu' }).find((menu) => (menu.props('items') as MenuItem[]).some((item) => item.key.startsWith('sort-created')))

describe('proxy list order by creation time (3H-18)', () => {
  it('offers created-time ascending / descending in "more actions", with the old request parameters', async () => {
    wrapper = mountView()
    await flushPromises()
    const menu = toolsMenu()
    expect(menu, 'no created-time order in "more actions"').toBeTruthy()
    const items = () => (toolsMenu()!.props('items') as MenuItem[]).filter((item) => item.key.startsWith('sort-created'))
    expect(items().map((item) => [item.key, item.checked])).toEqual([['sort-created-asc', false], ['sort-created-desc', false]])

    menu!.vm.$emit('select', items()[0])
    await flushPromises()
    expect(listProxies.mock.lastCall?.[0]).toBe(1)
    expect(listProxies.mock.lastCall?.[2]).toMatchObject({ sort_by: 'created_at', sort_order: 'asc' })
    expect(items().map((item) => item.checked)).toEqual([true, false])
    // The table shows the page's order (no column carries it), the tool row names it.
    expect(wrapper.findComponent({ name: 'DataTable' }).props('sort')).toEqual({ key: 'created_at', order: 'asc' })
    expect(wrapper.findComponent({ name: 'ListToolRow' }).props('sortHint')).toEqual({ label: 'admin.proxies.columns.createdAt', order: 'asc' })

    toolsMenu()!.vm.$emit('select', items()[1])
    await flushPromises()
    expect(listProxies.mock.lastCall?.[2]).toMatchObject({ sort_by: 'created_at', sort_order: 'desc' })

    // A header's sort takes over from it.
    wrapper.findComponent({ name: 'DataTable' }).vm.$emit('sort', 'name', 'asc')
    await flushPromises()
    expect(listProxies.mock.lastCall?.[2]).toMatchObject({ sort_by: 'name', sort_order: 'asc' })
    expect(items().map((item) => item.checked)).toEqual([false, false])
  })
})
