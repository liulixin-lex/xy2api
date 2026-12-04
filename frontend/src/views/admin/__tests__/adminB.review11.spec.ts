import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import type { Column } from '@/components/common/types'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { ref } from 'vue'
import AnnouncementsView from '../AnnouncementsView.vue'
import PromoCodesView from '../PromoCodesView.vue'
import RedeemView from '../RedeemView.vue'

const api = vi.hoisted(() => ({
  announcements: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  promo: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  redeem: { list: vi.fn(), generate: vi.fn(), delete: vi.fn(), batchDelete: vi.fn(), batchUpdate: vi.fn(), exportCodes: vi.fn() },
  groups: { getAll: vi.fn() },
}))
vi.mock('@/api/admin', () => ({ adminAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<object>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: ref('zh') }),
}))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn() }) }))
enableAutoUnmount(afterEach)

const DataTable = {
  props: ['columns', 'data'],
  template: `<table><tbody><tr v-for="row in data" :key="row.id"><td v-for="c in columns" :key="c.key" :data-col="c.key"><slot :name="'cell-' + c.key" :row="row" :value="row[c.key]" /></td></tr></tbody></table>`,
}
const stubs = { AppLayout: { template: '<main><slot/></main>' }, TablePageLayout: { template: '<div><slot name="table"/></div>' }, PageBar: true, Pagination: true, ListToolRow: { template: '<div><slot name="tools"/></div>' }, DataTable, BaseDialog: true, ConfirmDialog: true, UiMenu: true }
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, page_size: 20, pages: 1 })
/** A row action's word, when it carries one. */
const words = (cell: ReturnType<ReturnType<typeof mount>['get']>) => cell.findAll('button.ld-op').map((b) => [b.classes().includes('cd-op--stack'), b.find('.cd-op__w').exists() ? b.get('.cd-op__w').text() : null])

// Review 11 (after the owner's reference list): a row's actions are their icon with their word, and a code reads as a
// small mono tag on a soft ground.
describe('admin B pages (review 11): actions with their words, codes as tags', () => {
  it('redeem codes', async () => {
    api.redeem.list.mockResolvedValue(page([{ id: 1, code: 'CODE-1', type: 'balance', value: 1, status: 'unused', used_by: 12, user: { email: 'tester@example.org' }, used_at: '2026-01-02T00:00:00Z', notes: 'example note', created_at: '2026-01-01T00:00:00Z', expires_at: null }]))
    api.groups.getAll.mockResolvedValue([])
    const w = mount(RedeemView, { global: { plugins: [createPinia()], stubs: { ...stubs, RedeemDrawer: true } } })
    await flushPromises()
    const keys = () => w.findAll('td[data-col]').map(cell => cell.attributes('data-col'))
    expect(keys()).toEqual(['select', 'code', 'type', 'value', 'status', 'used_by', 'used_at', 'expires_at', 'notes', 'actions'])
    const picker = w.getComponent(ListColumnSettings)
    picker.vm.$emit('toggle', 'id')
    picker.vm.$emit('toggle', 'group')
    await flushPromises()
    expect(keys()).toEqual(['select', 'code', 'id', 'type', 'value', 'group', 'status', 'used_by', 'used_at', 'expires_at', 'notes', 'actions'])
    expect(w.get('td[data-col="code"]').text()).toBe('CODE-1')
    expect(w.get('td[data-col="id"]').text()).toBe('1')
    expect(w.get('td[data-col="used_by"]').text()).toBe('tester@example.org')
    expect(w.get('td[data-col="used_at"]').text()).toMatch(/\d{2}:\d{2}/)
    expect(w.get('td[data-col="notes"]').text()).toBe('example note')
    expect(JSON.parse(localStorage.getItem('redeem-hidden-columns')!)).toEqual([])
    expect(w.getComponent(DataTable).props('columns')).toContainEqual(expect.objectContaining({ key: 'value', align: 'right' }))
    picker.vm.$emit('reset')
    expect(words(w.get('td[data-col="actions"]'))).toEqual([[true, 'common.edit'], [true, 'common.delete']])
    expect(w.get('td[data-col="code"] .cd-code').classes()).toContain('cd-code--pill')
  })

  it('promo codes', async () => {
    localStorage.setItem('promo-hidden-columns', JSON.stringify(['notes']))
    api.promo.list.mockResolvedValue(page([{ id: 1, code: 'NEWYEAR', bonus_amount: 5, max_uses: 10, used_count: 1, status: 'active', expires_at: null, notes: '', created_at: '2026-01-01T00:00:00Z' }]))
    const w = mount(PromoCodesView, { global: { plugins: [createPinia()], stubs: { ...stubs, PromoDrawer: true } } })
    await flushPromises()
    expect(w.findAll('td[data-col]').map(cell => cell.attributes('data-col'))).toEqual(['code', 'id', 'bonus_amount', 'usage', 'status', 'expires_at', 'created_at', 'actions'])
    expect(w.get('td[data-col="code"]').text()).toBe('NEWYEAR')
    const columns = w.getComponent(DataTable).props('columns') as Column[]
    expect(columns.filter(column => column.align === 'right').map(column => column.key)).toEqual(['bonus_amount', 'usage', 'actions'])
    w.getComponent(ListColumnSettings).vm.$emit('reset')
    await flushPromises()
    expect(w.find('td[data-col="id"]').exists()).toBe(false)
    expect(w.find('td[data-col="notes"]').exists()).toBe(true)
    expect(words(w.get('td[data-col="actions"]'))).toEqual([[true, 'common.edit'], [true, 'common.more']])
    expect(w.get('td[data-col="code"] .cd-code').classes()).toContain('cd-code--pill')
  })

  it('announcements', async () => {
    api.announcements.list.mockResolvedValue(page([{ id: 1, title: 'T', content: '', status: 'active', notify_mode: 'silent', targeting: {}, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }]))
    api.groups.getAll.mockResolvedValue([])
    const w = mount(AnnouncementsView, { global: { plugins: [createPinia()], stubs: { ...stubs, AnnouncementDrawer: true, AnnouncementReadStatusDialog: true, AnnouncementPopup: true } } })
    await flushPromises()
    expect(w.findAll('td[data-col]').map(cell => cell.attributes('data-col'))).toEqual(['title', 'status', 'notify_mode', 'targeting', 'timeRange', 'created_at', 'actions'])
    w.getComponent(ListColumnSettings).vm.$emit('toggle', 'id')
    await flushPromises()
    expect(w.get('td[data-col="title"]').text()).toBe('T')
    expect(w.get('td[data-col="id"]').text()).toBe('1')
    w.getComponent(ListColumnSettings).vm.$emit('reset')
    expect(words(w.get('td[data-col="actions"]'))).toEqual([[true, 'common.edit'], [true, 'common.more']])
  })
})
