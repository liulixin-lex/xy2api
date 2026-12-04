/**
 * Round 19 (P1, the owner: "刷新和滚动流畅丝滑，毫无卡顿"; the plan: "data may update often, but the screen only changes
 * what changed"): rows are keyed by record, and a row's place reaches it in a holder kept per record, so records arriving
 * above the rows render the new rows only. Round 18 handed each row its place as a number: one new record on top
 * rendered every row on the page again (100 rows of cells on a usage refresh). The rows' data-index (their place, for
 * the swipe select) still follows.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, shallowReactive } from 'vue'

import DataTable from '../DataTable.vue'
import DataTableRow from '../DataTableRow'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

type Setup = (props: unknown, ctx: unknown) => () => unknown
const row = DataTableRow as unknown as { setup: Setup }
const realSetup = row.setup
let renders: unknown[] = []

afterEach(() => {
  row.setup = realSetup
  document.body.innerHTML = ''
})

/** Counts each row's renders (by its record). */
function countRenders() {
  renders = []
  row.setup = (props, ctx) => {
    const render = realSetup(props, ctx)
    return () => {
      renders.push((props as { row: unknown }).row)
      return render()
    }
  }
}

const trs = () => [...document.querySelectorAll<HTMLTableRowElement>('tbody tr[data-row-id]')]

describe('DataTable renders only the rows that changed (round 19)', () => {
  it('renders only the new rows when records arrive above the others, and keeps every data-index right', async () => {
    countRenders()
    const columns = [{ key: 'name', label: 'Name' }, { key: 'n', label: 'N' }]
    const records = Array.from({ length: 50 }, (_, i) => shallowReactive({ id: i + 1, name: `row-${i + 1}`, n: i }))
    const rowClass = vi.fn(() => 'r')
    const w = mount(DataTable, { props: { columns, data: records, rowKey: 'id', rowClass }, attachTo: document.body })
    await nextTick()
    expect(renders).toHaveLength(50)
    renders = []
    const fresh = [shallowReactive({ id: 101, name: 'new-1', n: 0 }), shallowReactive({ id: 102, name: 'new-2', n: 0 })]
    await w.setProps({ data: [...fresh, ...records] })
    expect(renders).toEqual(fresh)
    expect(trs().map((tr) => tr.dataset.index)).toEqual(Array.from({ length: 52 }, (_, i) => String(i)))
    expect(trs()[2].dataset.rowId).toBe('1')
    // A record that changes renders its own row only.
    renders = []
    records[3].name = 'renamed'
    await nextTick()
    expect(renders).toEqual([records[3]])
    // The same records again: nothing renders.
    renders = []
    await w.setProps({ data: [...fresh, ...records] })
    expect(renders).toHaveLength(0)
    // A row's classes and its check box still get its current place.
    expect(rowClass).toHaveBeenCalledWith(records[3], 5)
    w.unmount()
  })

  it('moves the first-row class on prepend, rendering only the new row and the row whose class changes', async () => {
    countRenders()
    const columns = [{ key: 'name', label: 'Name' }]
    const records = [{ id: 1, name: 'a' }, { id: 2, name: 'b' }]
    const rowClass = (_record: unknown, index: number) => ({ first: index === 0 })
    const w = mount(DataTable, { props: { columns, data: records, rowClass }, attachTo: document.body })
    const fresh = { id: 3, name: 'c' }
    renders = []
    await w.setProps({ data: [fresh, ...records] })
    expect(trs().filter((tr) => tr.classList.contains('first')).map((tr) => tr.dataset.rowId)).toEqual(['3'])
    expect(renders).toHaveLength(2)
    expect(renders).toEqual(expect.arrayContaining([fresh, records[0]]))
    w.unmount()
  })

  it('emits a check box toggle with the row\'s current place after records arrived above it', async () => {
    const columns = [{ key: 'name', label: 'Name' }]
    const records = [{ id: 1, name: 'a' }, { id: 2, name: 'b' }]
    const w = mount(DataTable, { props: { columns, data: records, rowKey: 'id', selectable: true, selectedKeys: [] }, attachTo: document.body })
    await nextTick()
    await w.setProps({ data: [{ id: 9, name: 'z' }, ...records] })
    const box = trs()[2].querySelector<HTMLInputElement>('input[type="checkbox"]')!
    box.checked = true
    box.dispatchEvent(new Event('change'))
    expect(w.emitted('update:selectedKeys')?.at(-1)).toEqual([[2]])
    w.unmount()
  })
})
