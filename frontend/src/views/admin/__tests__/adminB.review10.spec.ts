import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { ref } from 'vue'
import AnnouncementsView from '../AnnouncementsView.vue'
import PromoCodesView from '../PromoCodesView.vue'

const api = vi.hoisted(() => ({
  announcements: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  promo: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  groups: { getAll: vi.fn() },
}))
vi.mock('@/api/admin', () => ({ adminAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<object>('vue-i18n')),
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key), locale: ref('zh') }),
}))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
enableAutoUnmount(afterEach)

const DataTable = {
  props: ['columns', 'data'],
  template: `<table><thead><tr><th v-for="c in columns" :key="c.key" :data-col="c.key">{{ c.label }}</th></tr></thead>
    <tbody><tr v-for="row in data" :key="row.id"><td v-for="c in columns" :key="c.key" :data-col="c.key"><slot :name="'cell-' + c.key" :row="row" :value="row[c.key]" /></td></tr></tbody></table>`,
}
const stubs = { AppLayout: { template: '<main><slot/></main>' }, TablePageLayout: { template: '<div><slot name="table"/></div>' }, PageBar: true, Pagination: true, ListToolRow: true, DataTable }
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, page_size: 20, pages: 1 })

describe('admin B pages (review 10): a row repeats no label and no value', () => {
  it('announcements: the header names start and end, each row writes only the two times', async () => {
    api.announcements.list.mockResolvedValue(page([{ id: 1, title: 'T', content: '', status: 'active', notify_mode: 'silent', targeting: {}, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }]))
    api.groups.getAll.mockResolvedValue([])
    const w = mount(AnnouncementsView, { global: { plugins: [createPinia()], stubs: { ...stubs, AnnouncementDrawer: true, AnnouncementReadStatusDialog: true, AnnouncementPopup: true, BaseDialog: true, ConfirmDialog: true, UiMenu: true } } })
    await flushPromises()
    expect(w.get('th[data-col="timeRange"]').text()).toBe('admin.annDesk.window')
    const cell = w.get('[data-test="ann-window"]')
    expect(cell.text()).not.toContain('admin.annDesk.starts')
    expect(cell.text()).not.toContain('admin.annDesk.ends')
    expect(cell.findAll('span').map((s) => s.text())).toEqual(['admin.announcements.timeImmediate', 'admin.announcements.timeNever'])
  })

  it('promo codes: an unlimited code says ∞ once, a limited one what is left; the bonus in the paid green', async () => {
    api.promo.list.mockResolvedValue(page([
      { id: 1, code: 'A', bonus_amount: 5, max_uses: 0, used_count: 12, status: 'active', expires_at: null, notes: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' },
      { id: 2, code: 'B', bonus_amount: 0, max_uses: 20, used_count: 3, status: 'active', expires_at: null, notes: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' },
    ]))
    const w = mount(PromoCodesView, { global: { plugins: [createPinia()], stubs: { ...stubs, PromoDrawer: true, BaseDialog: true, ConfirmDialog: true, UiMenu: true } } })
    await flushPromises()
    const usage = w.findAll('[data-test="promo-usage"]')
    expect(usage[0].text()).toBe('12 / ∞')
    expect(usage[1].text()).toBe('3 / 20admin.promoDesk.remaining(17)')
    const bonus = w.findAll('td[data-col="bonus_amount"] span')
    expect(bonus[0].classes()).toContain('amt-paid')
    expect(bonus[1].classes()).not.toContain('amt-paid')
  })
})
