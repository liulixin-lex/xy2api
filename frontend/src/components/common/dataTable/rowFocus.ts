/*
 * Round 20 (decision 2): a refresh that takes away the row holding keyboard focus. The owner's rule: focus moves to the
 * same control on the list's last row; without one, to the table itself. Focus is never left on the page's body (where
 * the next Tab would start from the top of the page).
 */

/** Where focus was in a row: the row's record, and the control as its cell and its place among that cell's controls. */
export type RowFocus = { key: string; cell: number; nth: number; self: boolean }

const CONTROLS = 'a[href], button, input, select, textarea, [tabindex]'

/** The focused row of `body` (a direct child with a record key), and where in it focus is; null when none. */
export function captureRowFocus(body: HTMLElement | null): RowFocus | null {
  const active = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)
  if (!body || !active || !body.contains(active)) return null
  const tr = active.closest('tr[data-row-id]') as HTMLElement | null
  if (!tr || tr.parentElement !== body || tr.dataset.rowId === undefined) return null
  if (active === tr) return { key: tr.dataset.rowId, cell: -1, nth: -1, self: true }
  const td = active.closest('td')
  const cell = td && td.parentElement === tr ? Array.prototype.indexOf.call(tr.children, td) : -1
  if (cell < 0) return null
  const nth = Array.from(td!.querySelectorAll(CONTROLS)).indexOf(active)
  return { key: tr.dataset.rowId, cell, nth, self: false }
}

/** The same control in `tr` (same cell, same place among its controls), if it can take focus. */
export function sameControl(tr: HTMLElement, focus: RowFocus): HTMLElement | null {
  if (focus.self) return tr.tabIndex >= 0 ? tr : null
  const td = tr.children[focus.cell] as HTMLElement | undefined
  const control = td?.querySelectorAll<HTMLElement>(CONTROLS)[focus.nth]
  if (!control || control.matches(':disabled') || control.getClientRects().length === 0) return null
  return control
}

/** Focus lost with its element: on the body (or nowhere), not moved anywhere by anyone else. */
export const focusWasDropped = () =>
  typeof document !== 'undefined' && (document.activeElement === null || document.activeElement === document.body)

/**
 * Moves focus to the same control on the last row, else to the table, without scrolling (decision 2: the reader stays
 * where they are). The table takes focus as a whole (tabindex -1: one programmatic stop, no new Tab stop).
 */
export function moveFocusToLast(lastRow: HTMLElement | null, table: HTMLElement | null, focus: RowFocus) {
  const target = (lastRow && sameControl(lastRow, focus)) || null
  if (target) {
    target.focus({ preventScroll: true })
    return 'row' as const
  }
  if (!table) return null
  if (!table.hasAttribute('tabindex')) table.setAttribute('tabindex', '-1')
  table.focus({ preventScroll: true })
  return 'table' as const
}
