import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

// Round 19 (R4): rows are keyed by their record (rowKey) and nothing else. Round 11's reuseRows (a row element per place,
// the new records written into it) is retired: a refresh that brought records on top rewrote every row and moved the
// rows being read. A record keeps its row element through a sort, a page and records arriving above it, so what a row
// opened or holds (focus, an open layer's opener) stays with its record.
const columns = [{ key: 'name', label: 'Name' }, { key: 'act', label: 'Act' }]
const rows = (...ids: number[]) => ids.map((id) => ({ id, name: `row-${id}` }))
const slots = { 'cell-act': `<template #cell-act="{ row }"><button :data-id="row.id">{{ row.name }}</button></template>` }

afterEach(() => {
  document.body.innerHTML = ''
})

const trs = () => [...document.querySelectorAll<HTMLTableRowElement>('tbody tr')]

describe('DataTable rows keyed by record (round 19)', () => {
  it('keeps a record in its own row element through a sort', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(1, 2, 3) }, slots, attachTo: document.body })
    const byId = new Map(trs().map((tr) => [tr.dataset.rowId, tr]))
    await w.setProps({ data: rows(3, 1, 2) })
    expect(trs().map((tr) => tr.dataset.rowId)).toEqual(['3', '1', '2'])
    trs().forEach((tr) => expect(tr).toBe(byId.get(tr.dataset.rowId)))
    w.unmount()
  })

  it('inserts records that arrive on top above the rows already there, which stay as they are', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(1, 2, 3) }, slots, attachTo: document.body })
    const before = trs()
    const records: MutationRecord[] = []
    const observer = new MutationObserver((list) => records.push(...list))
    observer.observe(document.querySelector('tbody')!, { childList: true, subtree: true, characterData: true })
    await w.setProps({ data: rows(5, 4, 1, 2, 3) })
    records.push(...observer.takeRecords())
    observer.disconnect()
    expect(trs().map((tr) => tr.dataset.rowId)).toEqual(['5', '4', '1', '2', '3'])
    expect(trs().slice(2)).toEqual(before)
    // Only the two new rows went in; nothing inside the rows already on screen was written.
    expect(records.flatMap((r) => [...r.addedNodes]).filter((n) => n instanceof HTMLTableRowElement)).toHaveLength(2)
    expect(records.filter((r) => before.some((tr) => tr.contains(r.target)))).toHaveLength(0)
    // Their places moved down by two (data-index is the place in the sorted data, for the windowing and swipe select).
    expect(trs().map((tr) => tr.dataset.index)).toEqual(['0', '1', '2', '3', '4'])
    w.unmount()
  })

  it('gives a new page new rows: no element of a record that left shows another record', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(1, 2, 3) }, slots, attachTo: document.body })
    const before = trs()
    await w.setProps({ data: rows(7, 8) })
    expect(trs().map((tr) => tr.dataset.rowId)).toEqual(['7', '8'])
    trs().forEach((tr) => expect(before).not.toContain(tr))
    expect(trs().map((tr) => tr.textContent)).toEqual(['row-7row-7', 'row-8row-8'])
    w.unmount()
  })

  it('takes no reuseRows prop any more (the attribute is not a row mode)', () => {
    expect(Object.keys((DataTable as { props?: Record<string, unknown> }).props ?? {})).not.toContain('reuseRows')
  })

  it('keeps a focused control focused when records arrive above its row', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(1, 2, 3) }, slots, attachTo: document.body })
    const third = document.querySelector<HTMLButtonElement>('button[data-id="3"]')!
    third.focus()
    await w.setProps({ data: rows(5, 4, 1, 2, 3) })
    await nextTick()
    expect(document.activeElement).toBe(third)
    expect(third.closest('tr')!.dataset.rowId).toBe('3')
    // Its record leaves the page: its row goes, and the focus with it (never onto another record's control).
    await w.setProps({ data: rows(5, 4, 1, 2) })
    await nextTick()
    expect(third.isConnected).toBe(false)
    expect(document.querySelector<HTMLElement>('tbody')!.contains(document.activeElement)).toBe(false)
    w.unmount()
  })
})
