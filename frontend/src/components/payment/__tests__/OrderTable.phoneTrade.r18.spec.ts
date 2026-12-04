import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computed } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import OrderTable from '../OrderTable.vue'

/*
 * Round 18 (review R-render #5, the /orders sweep): at 412px the frozen first cell was 148px and clipped the 21-character
 * trade number "sub2_20261202LQGBC4Oh" (scroll 162 > client 148). On a phone the order-number column is the frozen
 * identity, wider for this table (154–200px), and the number breaks after its '_' (BreakText slug), inside the code only
 * as a last resort: never clipped.
 */
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})
vi.mock('@/composables/useTableViewport', () => ({ usePhoneViewport: () => computed(() => true) }))

const DataTableStub = {
  name: 'DataTable',
  props: { data: Array, columns: Array },
  template: '<div><div v-for="row in data" :key="row.id"><slot name="cell-out_trade_no" :row="row" :value="row.out_trade_no" /></div></div>',
}

const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../OrderTable.vue'), 'utf8')

describe('OrderTable trade number on a phone', () => {
  it('leads with the trade number, wrapping at its natural breaks inside the frozen identity cell', () => {
    const wrapper = mount(OrderTable, {
      props: { orders: [{ id: 7, out_trade_no: 'sub2_20261202LQGBC4Oh', order_type: 'balance', status: 'PAID', created_at: '2026-12-02T00:00:00Z' }] as never, loading: false },
      global: { stubs: { DataTable: DataTableStub } },
    })
    const columns = wrapper.getComponent(DataTableStub).props('columns') as { key: string; wrap?: number }[]
    expect(columns[0].key).toBe('out_trade_no')
    expect(columns[0].wrap).toBe(192)
    const cell = wrapper.get('[data-test="order-trade"]')
    // the whole number, never sliced
    expect(cell.text().replace(/\u200b/g, '')).toBe('sub2_20261202LQGBC4Oh')
  })

  it('widens the phone identity cell for this table and lets the code break only as a last resort, only on a phone', () => {
    const phone = source.match(/@media \(max-width: 767px\) \{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(phone).toMatch(/\.order-table\.dt-layout-table \{ --table-identity-width: clamp\(154px, 47vw, 200px\); \}/)
    expect(phone).toMatch(/\.order-trade :deep\(\.bt-seg\) \{[^}]*overflow-wrap: anywhere;/)
    expect(source).toMatch(/kind="slug" class="order-trade/)
  })
})
