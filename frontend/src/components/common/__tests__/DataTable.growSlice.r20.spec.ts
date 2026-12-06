import { describe, expect, it } from 'vitest'

import { GROW_BUDGET_MS, nextGrowSlice } from '../dataTable/useRowGrowth'

// Round 20 triage (2026-12-06): Gd's growth slices on a table whose own layout is far over the budget. With 31 columns
// at 4x CPU a one-row slice cost 140 ms at 17 drawn rows and 690 ms at 96: sized in proportion, the growth went one row
// a slice, 82 slices and 33 s of the main thread. Such a table doubles its drawn rows each slice until a slice is no
// long task.
const rows = (r: number, cost: number, drawn: number, bound = false) => nextGrowSlice(r, cost, drawn, bound)

describe('nextGrowSlice', () => {
  it('sizes the next slice in proportion while a slice fits the budget (at most 16 rows)', () => {
    expect(rows(2, 10, 20)).toEqual({ rows: 6, layoutBound: false })
    expect(rows(4, 4, 20)).toEqual({ rows: 16, layoutBound: false })
    expect(rows(2, GROW_BUDGET_MS, 20)).toEqual({ rows: 2, layoutBound: false })
  })

  it('keeps one row a slice while a small slice is a long task under 100 ms (a moment of load, a mid-size table)', () => {
    expect(rows(1, 45, 40)).toEqual({ rows: 1, layoutBound: false })
    expect(rows(1, 99, 40)).toEqual({ rows: 1, layoutBound: false })
    expect(rows(8, 140, 40)).toEqual({ rows: 1, layoutBound: false })
  })

  it('doubles the drawn rows once a slice of one or two rows costs 100 ms, and goes on doubling while slices are long tasks', () => {
    expect(rows(2, 138, 19)).toEqual({ rows: 19, layoutBound: true })
    expect(rows(19, 330, 38, true)).toEqual({ rows: 38, layoutBound: true })
    expect(rows(38, 650, 76, true)).toEqual({ rows: 76, layoutBound: true })
  })

  it('goes back to slices in proportion once a slice is no long task (other columns, a lighter page)', () => {
    expect(rows(16, 40, 60, true)).toEqual({ rows: 12, layoutBound: false })
  })
})
