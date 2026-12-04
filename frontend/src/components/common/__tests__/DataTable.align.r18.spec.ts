/**
 * Round 18 (G3): one alignment per column. `Column.align` drives the header cell, the header's inner row and every
 * body cell; without it the column's classes do (text-right / text-center in `class`, then in `headerClass` — until
 * round 18 a column that set only headerClass had its label stuck at the left of its header). A right-aligned sortable
 * column has its arrow on the label's left, so the label's right edge is the figures' right edge (measured: 20px off on
 * 13 columns, the users' balance 11px); any other column keeps the arrow after its label.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import DataTable from '../DataTable.vue'
import type { Column } from '../types'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

const rows = [{ id: 1, name: 'alpha', amount: 12, share: 0.5, mark: '✓' }]
const mountWith = (columns: Column[]) => mount(DataTable, { props: { columns, data: rows, rowKey: 'id' } })
const headOf = (wrapper: ReturnType<typeof mountWith>, label: string) => wrapper.findAll('thead th').find((th) => th.text() === label)!

describe('DataTable alignment (round 18, G3)', () => {
  it('puts a right-aligned column’s header cell, its inner row and its body cells on the right', () => {
    const wrapper = mountWith([
      { key: 'name', label: 'Name' },
      { key: 'amount', label: 'Amount', align: 'right' },
      { key: 'mark', label: 'Mark', align: 'center' }
    ])
    const amount = headOf(wrapper, 'Amount')
    expect(amount.classes()).toContain('text-right')
    expect(amount.get('div').classes()).toContain('justify-end')
    const mark = headOf(wrapper, 'Mark')
    expect(mark.classes()).toContain('text-center')
    expect(mark.get('div').classes()).toContain('justify-center')
    const name = headOf(wrapper, 'Name')
    expect(name.classes()).toContain('text-left')
    expect(name.get('div').classes()).toContain('justify-start')
    const tds = wrapper.findAll('tbody tr td').filter((td) => !td.classes().includes('dt-filler'))
    expect(tds.map((td) => (td.classes().includes('text-right') ? 'R' : td.classes().includes('text-center') ? 'C' : '-'))).toEqual(['-', 'R', 'C'])
  })

  it('still reads the alignment from `class`, and from `headerClass` alone (its label no longer stuck on the left)', () => {
    const wrapper = mountWith([
      { key: 'amount', label: 'Amount', class: 'text-right' },
      { key: 'share', label: 'Share', headerClass: 'text-right' }
    ])
    expect(headOf(wrapper, 'Amount').get('div').classes()).toContain('justify-end')
    const share = headOf(wrapper, 'Share')
    expect(share.classes()).toContain('text-right')
    expect(share.get('div').classes()).toContain('justify-end')
  })

  it('keeps a former flex actions column’s name and buttons together at the row’s end', () => {
    const wrapper = mountWith([
      { key: 'name', label: 'Name' },
      { key: 'actions', label: 'Actions', flex: true }
    ])
    const head = headOf(wrapper, 'Actions')
    expect(head.classes()).toContain('text-right')
    expect(head.get('div').classes()).toContain('justify-end')
    const cell = wrapper.findAll('tbody tr td').filter((td) => !td.classes().includes('dt-filler'))[1]
    expect(cell.classes()).toContain('text-right')
  })

  it('puts the sort arrow on the label’s left in a right-aligned column, after it elsewhere', () => {
    const wrapper = mountWith([
      { key: 'name', label: 'Name', sortable: true },
      { key: 'amount', label: 'Amount', sortable: true, align: 'right' },
      { key: 'share', label: 'Share', sortable: true, class: 'text-right' }
    ])
    expect(headOf(wrapper, 'Name').get('button.dt-sort').classes()).not.toContain('dt-sort-lead')
    expect(headOf(wrapper, 'Amount').get('button.dt-sort').classes()).toContain('dt-sort-lead')
    expect(headOf(wrapper, 'Share').get('button.dt-sort').classes()).toContain('dt-sort-lead')
    // The arrow takes its place by flex order; the spacing is a gap, so it is the same on either side.
    const source = readFileSync(resolve(__dirname, '../DataTable.vue'), 'utf8')
    expect(source).toMatch(/\.dt-sort-lead > \.sort-indicator \{\s*order: -1;\s*\}/)
    expect(headOf(wrapper, 'Amount').get('button.dt-sort').classes()).toEqual(expect.arrayContaining(['flex', 'gap-1']))
    expect(headOf(wrapper, 'Amount').get('button.dt-sort').classes()).not.toContain('space-x-1')
  })

  it('keeps the header cell’s own alignment over the table page’s left-aligned headers', () => {
    const source = readFileSync(resolve(__dirname, '../DataTable.vue'), 'utf8')
    expect(source).toMatch(/\.table-wrapper th\.text-right \{\s*text-align: right;\s*\}/)
    expect(source).toMatch(/\.table-wrapper th\.text-center \{\s*text-align: center;\s*\}/)
  })
})
