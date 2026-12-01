import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import RedeemView from '../RedeemView.vue'
import { PageBarStub } from './accountsViewStubs'

const { list } = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    redeem: { list, generate: vi.fn(), delete: vi.fn(), batchDelete: vi.fn(), batchUpdate: vi.fn(), exportCodes: vi.fn() },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
  }
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn() }) }))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn() }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const DataTable = {
  props: ['columns', 'data'],
  template: '<div><div v-for="row in data" :key="row.id" data-test="row"><slot name="cell-type" :row="row" :value="row.type" /></div></div>'
}
const row = (id: number, type: string) => ({ id, code: `CODE-${id}`, type, value: 1, status: 'unused', used_by: null, used_at: null, created_at: '2026-01-01T00:00:00Z', expires_at: null })

// Review 11 (P3, F0): a code's type is a tag in its hue (balance teal and subscription violet, as on the orders and the
// user's redeem history).
describe('redeem code types (review 11)', () => {
  it('tags each type in its hue', async () => {
    list.mockResolvedValue({ items: [row(1, 'balance'), row(2, 'concurrency'), row(3, 'subscription'), row(4, 'invitation'), row(5, 'admin_balance')], total: 5, page: 1, page_size: 20, pages: 1 })
    const w = mount(RedeemView, {
      global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, PageBar: PageBarStub, TablePageLayout: { template: '<div><slot name="table" /></div>' }, DataTable, Pagination: true, RedeemDrawer: true, BaseDialog: true, ConfirmDialog: true } }
    })
    await flushPromises()
    const tags = w.findAll('[data-test="redeem-type"]')
    expect(tags.map((t) => t.classes())).toEqual(Array(5).fill(['cat-tag']))
    expect(tags.map((t) => t.attributes('data-cat'))).toEqual(['3', '1', '2', '4', '3'])
  })
})
