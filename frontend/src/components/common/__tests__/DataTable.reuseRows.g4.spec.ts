import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

// Round 11, G4: reuseRows keeps a row element per place. Off (the default), rows stay with their record.
const columns = [{ key: 'name', label: 'Name' }, { key: 'act', label: 'Act' }]
const rows = (...ids: number[]) => ids.map((id) => ({ id, name: `row-${id}` }))
const slots = { 'cell-act': `<template #cell-act="{ row }"><button :data-id="row.id">{{ row.name }}</button></template>` }

afterEach(() => {
  document.body.innerHTML = ''
})

const trs = () => [...document.querySelectorAll<HTMLTableRowElement>('tbody tr')]

describe('DataTable reuseRows', () => {
  it('is off by default: a re-sorted record keeps its own row element', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(1, 2, 3) }, slots, attachTo: document.body })
    const byId = new Map(trs().map((tr) => [tr.dataset.rowId, tr]))
    await w.setProps({ data: rows(3, 1, 2) })
    expect(trs().map((tr) => tr.dataset.rowId)).toEqual(['3', '1', '2'])
    trs().forEach((tr) => expect(tr).toBe(byId.get(tr.dataset.rowId)))
    w.unmount()
  })

  it('on: keeps the row elements in place and writes the new records into them', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(1, 2, 3), reuseRows: true }, slots, attachTo: document.body })
    const before = trs()
    await w.setProps({ data: rows(3, 1, 2) })
    expect(trs()).toEqual(before)
    expect(trs().map((tr) => [tr.dataset.rowId, tr.dataset.index, tr.textContent])).toEqual([
      ['3', '0', 'row-3row-3'], ['1', '1', 'row-1row-1'], ['2', '2', 'row-2row-2']
    ])
    await w.setProps({ data: rows(7, 8) })
    expect(trs()).toEqual(before.slice(0, 2))
    expect(trs().map((tr) => tr.dataset.rowId)).toEqual(['7', '8'])
    w.unmount()
  })

  it('on: a focused control whose row takes another record lets go of the focus; others keep it', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(1, 2, 3), reuseRows: true }, slots, attachTo: document.body })
    const third = document.querySelector<HTMLButtonElement>('button[data-id="3"]')!
    third.focus()
    // Record 3 stays in the third row: the focus stays.
    await w.setProps({ data: rows(2, 1, 3) })
    expect(document.activeElement).toBe(third)
    // The third row takes record 1: the focus goes.
    await w.setProps({ data: rows(2, 3, 1) })
    await nextTick()
    expect(trs()[2].contains(document.activeElement)).toBe(false)
    expect(document.activeElement).toBe(document.body)
    w.unmount()
  })
})
