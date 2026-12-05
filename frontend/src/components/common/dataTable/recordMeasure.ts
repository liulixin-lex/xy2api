import { computed, toRaw, type ComputedRef } from 'vue'

/*
 * What a document-windowed table knows about each record without its row on the page (round 20). The window mounts the
 * rows near the viewport only, so the columns, the spacers and the reader's place come from these measures: every
 * record of the page is measured once, off screen, and again only when what it renders or its layout changes.
 */
export type RecordMeasure = {
  /** The record's content signature when it was measured (recordSig). */
  sig: string
  /** The width generation it was measured in (columns, wide or phone layout, fonts, zoom). */
  gen: number
  /** What its height was measured against (heightSignature). */
  hsig: string
  /** Its row's border-box height as a middle row of the table, at the live column widths. */
  h: number
  /** Per column: the cell's min-content and max-content widths, wrap boxes uncapped, without the fit's gap. */
  min: number[]
  max: number[]
  /** Per wrapped column key: the box's one-line width (the fit's wrapNeeds). */
  wraps: Map<string, number>
  /** A phone: its frozen identity takes more than two lines (measureIdentity). */
  idTall: boolean
  /** Measured from its rendered row (the full render before the switch), at this width signature. */
  wsig?: string
}

/** A record's fields to `depth`, objects past it by identity: what it renders, as far as its fields go. */
const sigIds = new WeakMap<object, number>()
let sigNext = 0
export function shallowSig(value: unknown, depth: number): string {
  if (value === null || typeof value !== 'object') return String(value)
  if (depth <= 0) {
    let id = sigIds.get(value as object)
    if (id === undefined) sigIds.set(value as object, (id = ++sigNext))
    return `#${id}`
  }
  const parts: string[] = []
  for (const key of Object.keys(value as object)) parts.push(key, shallowSig((value as Record<string, unknown>)[key], depth - 1))
  return parts.join('\u0001')
}

/*
 * A record's signature is a computed of its own, kept by its raw record (round 20 perfC): it is taken again only when a
 * field it read changed, so a refresh signs its new records and re-checks the others by version instead of signing all
 * of them (shallowSig over 100 records was 10–25 ms of a refresh at 4–6x). A watcher of the signatures tracks the
 * computeds and, through them, every field. The rows are shallow-reactive: a nested value is replaced, never edited in
 * place, for a change to be seen (the usage records arrive whole from each answer).
 */
export function createRecordSig(extra: () => ((row: any) => string) | undefined) {
  const computeds = new WeakMap<object, ComputedRef<string>>()
  return (row: any): string => {
    if (row === null || typeof row !== 'object') return String(row)
    const raw = toRaw(row)
    let sig = computeds.get(raw)
    if (!sig) {
      sig = computed(() => {
        const more = extra()
        return shallowSig(row, 2) + (more ? `\u0002${more(row)}` : '')
      })
      computeds.set(raw, sig)
    }
    return sig.value
  }
}

/**
 * The sizing rows' records: per column the record widest by min-content and the one widest by max-content on the page
 * (null where none is measured). A record not yet measured again for a new layout counts with its last measure, the
 * best known until then; a record that left the page leaves its column to the runner-up with no new measuring.
 */
export function pickSizer(data: readonly any[], measureOf: (row: any, index: number) => RecordMeasure | undefined, count: number) {
  const minRow: any[] = new Array(count).fill(null)
  const maxRow: any[] = new Array(count).fill(null)
  const minWidth = new Array(count).fill(-1)
  const maxWidth = new Array(count).fill(-1)
  let idTall = false
  data.forEach((row, index) => {
    const m = measureOf(row, index)
    if (!m) return
    if (m.idTall) idTall = true
    for (let col = 0; col < count; col++) {
      if (m.min[col] > minWidth[col]) {
        minWidth[col] = m.min[col]
        minRow[col] = row
      }
      if (m.max[col] > maxWidth[col]) {
        maxWidth[col] = m.max[col]
        maxRow[col] = row
      }
    }
  })
  return { minRow, maxRow, idTall }
}

/** The sizing rows already hold these records (a sizing row is drawn again only when a column's record changes). */
export function sameSizer(before: readonly any[][], minRow: readonly any[], maxRow: readonly any[]) {
  return (
    before.length === 2 &&
    before[0].length === minRow.length &&
    before[0].every((row, col) => row === minRow[col]) &&
    before[1].every((row, col) => row === maxRow[col])
  )
}

/** The median of the heights (a never-measured record's estimate). */
export function medianHeight(heights: Iterable<number>): number {
  const sorted = [...heights].sort((a, b) => a - b)
  return sorted.length ? sorted[sorted.length >> 1] : 0
}
