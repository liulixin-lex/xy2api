/**
 * Round 10 test helper: audits a rendered account form (form.afd) against the row classes it must carry.
 *
 * The form used to be laid out by :has() selectors that guessed rows from the markup; the production build rewrote
 * those selector lists and a switch row's description collapsed to one character per line. Rows are now marked in the
 * markup. This audit walks the real DOM, finds every element shaped like a row by the old guesses, and reports any
 * that lacks its class, any class on an element that is not a row, and the double match that caused the bug (the left
 * block of a switch row taken for a field row of its own).
 */

const isEl = (node: Element | null | undefined): node is HTMLElement => !!node && node.nodeType === 1
const kids = (el: Element) => Array.from(el.children)
const has = (el: Element, cls: string) => el.classList.contains(cls)
const gridCols = (el: Element | null) => !!el && Array.from(el.classList).some((c) => /(^|:)grid-cols-/.test(c))
const isLabel = (el: Element | undefined) => !!el && has(el, 'input-label')
/** The label, or round 10's label-and-ⓘ line (.afd-key) holding it. */
const isKey = (el: Element | undefined) => !!el && (isLabel(el) || (has(el, 'afd-key') && isLabel(el.firstElementChild ?? undefined)))
const isSwitchControl = (el: Element | undefined) =>
  !!el && (has(el, 'afd-switch') || has(el, 'tgl') || (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'checkbox'))

export type RowKind = 'row' | 'head' | 'switch' | 'pick'

/** What the element is by its shape (the old :has() guesses, with the .afd-key wrapper), or null. */
export function shapeOf(el: Element): RowKind | null {
  const first = el.firstElementChild ?? undefined
  if (!first) return null
  const parent = el.parentElement
  if (el.tagName === 'DIV' && has(el, 'flex') && has(el, 'justify-between') && first.tagName === 'DIV' && isKey(first.firstElementChild ?? undefined)) {
    const all = kids(el)
    return isSwitchControl(all[all.length - 1]) ? 'switch' : 'pick'
  }
  if (gridCols(parent)) return null
  const leftOfSwitch = !!parent && parent.firstElementChild === el && shapeOf(parent) !== null && has(parent, 'justify-between')
  if (leftOfSwitch) return null
  if ((el.tagName === 'DIV' || el.tagName === 'LABEL') && !has(el, 'flex') && !has(el, 'afd-key') && isLabel(first)) return 'row'
  const fc = first
  if (
    el.tagName === 'DIV' && !has(el, 'flex') && fc.tagName === 'DIV' &&
    ((has(fc, 'flex') && !has(fc, 'justify-between')) || has(fc, 'mb-1') || has(fc, 'mb-1.5') || has(fc, 'mb-2')) &&
    fc.firstElementChild?.tagName === 'LABEL' && isLabel(fc.firstElementChild)
  ) return 'head'
  return null
}

/** What the element's classes say it is, or null. */
export function classOf(el: Element): RowKind | null {
  if (!has(el, 'afd-row')) return null
  if (has(el, 'afd-row--pick')) return 'pick'
  if (has(el, 'afd-row--switch')) return 'switch'
  if (has(el, 'afd-row--head')) return 'head'
  return 'row'
}

export interface RowAudit {
  rows: number
  /** Shaped like a row, class missing or wrong. */
  missing: string[]
  /** Row class on an element not shaped like a row. */
  stray: string[]
  /** A switch row whose left block is itself marked as a row (the production bug). */
  nested: string[]
}

function describe(el: Element): string {
  const label = el.querySelector('.input-label')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
  return `${el.tagName.toLowerCase()}.${Array.from(el.classList).join('.')} [${label.slice(0, 40)}]`
}

export function auditRows(form: Element): RowAudit {
  const out: RowAudit = { rows: 0, missing: [], stray: [], nested: [] }
  for (const el of Array.from(form.querySelectorAll('*'))) {
    if (!isEl(el)) continue
    const shape = shapeOf(el)
    const cls = classOf(el)
    if (cls) out.rows += 1
    if (shape && shape !== cls) out.missing.push(`${shape} ≠ ${cls ?? 'none'}: ${describe(el)}`)
    if (cls && !shape) out.stray.push(`${cls}: ${describe(el)}`)
    if (cls && (cls === 'switch' || cls === 'pick') && el.firstElementChild && has(el.firstElementChild, 'afd-row')) out.nested.push(describe(el))
  }
  return out
}
