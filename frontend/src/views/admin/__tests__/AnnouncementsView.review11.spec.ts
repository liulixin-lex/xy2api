import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

import AnnouncementsView from '../AnnouncementsView.vue'
import { PageBarStub } from './accountsViewStubs'

const { list } = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    announcements: { list, create: vi.fn(), update: vi.fn(), delete: vi.fn(), getReadStatus: vi.fn() },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
  }
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn() }) }))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const DataTable = {
  props: ['columns', 'data'],
  template: '<div><div v-for="row in data" :key="row.id" data-test="row"><slot name="cell-notify_mode" :row="row" :value="row.notify_mode" /></div></div>'
}
const PaginationStub = { props: ['page', 'total', 'pageSize'], template: '<div data-test="pager" :data-size="pageSize" />' }
const item = (id: number, notify_mode: string) => ({ id, title: `notice ${id}`, content: '', status: 'active', notify_mode, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' })

const mountView = () =>
  mount(AnnouncementsView, {
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: { template: '<div><slot name="table" /><slot name="pagination" /></div>' },
        DataTable,
        Pagination: PaginationStub,
        ListToolRow: true,
        BaseDialog: true,
        ConfirmDialog: true,
        AnnouncementDrawer: true,
        AnnouncementReadStatusDialog: true,
        AnnouncementPopup: true
      }
    }
  })

describe('announcements list (review 11)', () => {
  // P3-03: a response carrying a page size the select does not offer (12 here) left the per-page select on
  // "请选择"; the page keeps the size it asked for.
  it('keeps the requested page size when the response carries another', async () => {
    list.mockResolvedValue({ items: [item(1, 'popup')], total: 84, page: 1, page_size: 12, pages: 7 })
    const w = mountView()
    await flushPromises()
    const asked = list.mock.calls[0][1]
    expect(asked).not.toBe(12)
    const pagers = w.findAll('[data-test="pager"]')
    expect(pagers.length).toBeGreaterThan(0)
    for (const pager of pagers) expect(pager.attributes('data-size')).toBe(String(asked))
  })

  // P3-05: the delivery is a tag in its hue, a popup and a silent notice apart at a glance.
  it('tags popup and silent notices in their hues', async () => {
    list.mockResolvedValue({ items: [item(1, 'popup'), item(2, 'silent')], total: 2, page: 1, page_size: 20, pages: 1 })
    const w = mountView()
    await flushPromises()
    const tags = w.findAll('[data-test="ann-notify"]')
    expect(tags.map((t) => [t.classes(), t.attributes('data-cat')])).toEqual([[['cat-tag'], '2'], [['cat-tag'], '1']])
  })
})
