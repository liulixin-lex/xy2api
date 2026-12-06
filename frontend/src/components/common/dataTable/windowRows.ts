/*
 * The rows a windowed table renders, worked out from the virtualizer's items (round 20). Pure functions: the component
 * hands them what the virtualizer and the switch know, and renders the list they return.
 */

export type RowItem = { gap?: false; index: number; row: any; measure: boolean; place: { index: number }; hidden?: boolean }
export type GapItem = { gap: true; pad?: boolean; key: string; height: number }
export type RenderRow = RowItem | GapItem

export const PAD_TOP_KEY = '\u0000pad:top'
export const PAD_BOTTOM_KEY = '\u0000pad:bottom'

type Virtual = { index: number; start: number; end: number }

/**
 * The window's rows in record order.
 * - A row mounted away from the window (the focused one, kept by the pin) has a spacer for the rows between them; the
 *   row before a spacer lays out `trim` shorter (no row line below it), so the spacer takes that back.
 * - During the switch from the full render, the rows still kept mounted outside the window (`keep`, both ends
 *   included) come in their places, hidden and not measured, so no row moves in the DOM.
 */
export function buildRenderRows(
  data: readonly any[],
  items: readonly Virtual[],
  keep: { lo: number; hi: number } | null,
  trim: number,
  placeOf: (row: any, index: number) => { index: number }
): RenderRow[] {
  const out: RenderRow[] = []
  let prev: Virtual | null = null
  let next = keep ? Math.max(0, keep.lo) : 0
  const hiddenUpTo = (last: number) => {
    if (!keep) return
    for (const end = Math.min(keep.hi, last, data.length - 1); next <= end; next++) {
      out.push({ index: next, row: data[next], measure: false, place: placeOf(data[next], next), hidden: true })
    }
  }
  for (const item of items) {
    hiddenUpTo(item.index - 1)
    if (prev && item.index !== prev.index + 1) out.push({ gap: true, key: `\u0000gap:${prev.index}`, height: item.start - prev.end + trim })
    const row = data[item.index]
    out.push({ index: item.index, row, measure: true, place: placeOf(row, item.index) })
    prev = item
    next = Math.max(next, item.index + 1)
  }
  hiddenUpTo(data.length - 1)
  return out
}

/**
 * The top and bottom spacers as keyed items of the same list as the rows (round 20 x2): as `v-if` rows beside the
 * list, a render in which one came and the other went made Vue match one's placeholder to the other's and move every
 * mounted row past it, and the focused row lost its focus (Firefox: Shift+Tab from the pager ended on the body).
 */
export function withPads(rows: RenderRow[], top: number, bottom: number): RenderRow[] {
  if (!(top > 0) && !(bottom > 0)) return rows
  const list: RenderRow[] = top > 0 ? [{ gap: true, pad: true, key: PAD_TOP_KEY, height: top }, ...rows] : [...rows]
  if (bottom > 0) list.push({ gap: true, pad: true, key: PAD_BOTTOM_KEY, height: bottom })
  return list
}

/** A record's offset in the window's layout: the sizes of the records before it (`sizeOf`), or null when absent. */
export function offsetOfKey(data: readonly any[], key: string, keyOf: (row: any, index: number) => string | number, sizeOf: (raw: string | number) => number): number | null {
  let sum = 0
  for (let i = 0; i < data.length; i++) {
    const raw = keyOf(data[i], i)
    if (String(raw) === key) return sum
    sum += sizeOf(raw)
  }
  return null
}

/**
 * One step of unmounting the rows the switch keeps outside the window: up to `size` rows, from the side with more of
 * them first. Returns the range still kept (null: none), or `done` when nothing is left outside the window.
 */
export function shrinkStep(keep: { lo: number; hi: number }, span: [number, number] | null, size: number) {
  const above = span ? Math.max(0, Math.min(span[0], keep.hi + 1) - keep.lo) : keep.hi - keep.lo + 1
  const below = span ? Math.max(0, keep.hi - Math.max(span[1], keep.lo - 1)) : 0
  if (!above && !below) return { done: true as const, keep: null, taken: 0 }
  let lo = keep.lo
  let hi = keep.hi
  let left = size
  for (const side of below >= above ? (['below', 'above'] as const) : (['above', 'below'] as const)) {
    const take = Math.min(left, side === 'below' ? below : above)
    if (side === 'below') hi -= take
    else lo += take
    left -= take
  }
  return { done: false as const, keep: lo > hi ? null : { lo, hi }, taken: size - left }
}

/** New records came in above the old ones: every retained row is the same prefix of the old order (a tail may go). */
export function isPrepend<T>(current: readonly T[], previous: readonly T[]) {
  if (!previous.length) return false
  const added = current.indexOf(previous[0])
  if (added <= 0 || current.length - added > previous.length) return false
  const old = new Set(previous)
  return current.every((key, i) => (i < added ? !old.has(key) : key === previous[i - added]))
}

/**
 * Where the list's bottom edge goes when a refresh took every row in view off the page (decision 2: the reader stays at
 * the list's end, no jump to its top; the page's new last rows are what shows): where it was when that was in view, else
 * the view's bottom, so the new last rows come into view rather than records from higher up the page.
 */
export function listEnd(bottomWas: number, viewBottom: number) {
  return Math.min(bottomWas, viewBottom)
}

/** The next row the table lays out (the rows the switch hides, data-dt-hidden, are not laid out). */
export function nextLaidOut(element: Element) {
  let next = element.nextElementSibling as HTMLElement | null
  while (next && next.hasAttribute('data-dt-hidden')) next = next.nextElementSibling as HTMLElement | null
  return next
}
