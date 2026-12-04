import { nextTick, onBeforeUnmount, onMounted, watch, type Ref, type WatchSource } from 'vue'

/** The most extra room a gap between two data columns takes (DataTable's GAP_MAX). */
export const OPS_GAP_MAX = 40

/**
 * G2 for the ops board's own tables (round 18, as DataTable): every data column is as wide as its content (ops.css,
 * `.ops-tbl--fit`: the header cells 1px wide in the table's sizing), and the room they leave in the box goes first to
 * the gaps between data columns — evenly, at most OPS_GAP_MAX each, as extra side padding (--ops-gap-half a side) —
 * and the rest to the blank (th.ops-fill, the one column without a width) before the actions (th.ops-act) or at the
 * row's end. The gap is worked out from what the layout already shows (the room is the blank plus the gaps now
 * applied), so reading it again gives the same answer and applying it moves nothing else. A table wider than its box,
 * or a phone (its own stacked layout), gets no extra gap.
 */
export interface OpsFitShape {
  /** The table in the box (default `table.ops-tbl--fit`) */
  table?: string
  /** Its blank header cell (default `th.ops-fill`) */
  fill?: string
  /** Header cells that are not data columns besides the blank (default `.ops-act`, the actions) */
  skip?: string
}

export function opsGapFor(box: HTMLElement, current: number, shape: OpsFitShape = {}): number {
  const fillSel = shape.fill ?? 'th.ops-fill'
  const skipSel = shape.skip ?? '.ops-act'
  const table = box.querySelector<HTMLElement>(shape.table ?? 'table.ops-tbl--fit')
  const filler = table?.querySelector<HTMLElement>(`:scope > thead > tr > ${fillSel}`)
  if (!table || !filler) return 0
  if (typeof window.matchMedia === 'function' && !window.matchMedia('(min-width: 768px)').matches) return 0
  if (!table.querySelector(':scope > tbody > tr')) return 0
  const heads = [...table.querySelectorAll<HTMLElement>(':scope > thead > tr > th')].filter((th) => !th.matches(fillSel) && !th.matches(skipSel))
  const gaps = Math.max(0, heads.length - 1)
  if (gaps === 0) return 0
  const tableWidth = table.getBoundingClientRect().width
  const need = tableWidth - filler.getBoundingClientRect().width - gaps * current
  const spare = Math.min(tableWidth, box.clientWidth) - need
  if (!(spare > 0)) return 0
  const next = Math.min(OPS_GAP_MAX, Math.floor((spare / gaps) * 2) / 2)
  // Half a pixel either way is the same gap: a rounding in the layout does not move every column.
  return Math.abs(next - current) <= 0.5 && gaps * current <= spare + 0.01 ? current : next
}

/** Keeps --ops-gap-half on the box up to date: on a resize of the box and whenever `sources` change (rows, columns). */
export function useOpsTableFit(box: Ref<HTMLElement | null>, sources: WatchSource[], shape: OpsFitShape = {}) {
  let current = 0
  let observer: ResizeObserver | null = null
  let observed: HTMLElement | null = null
  const fit = () => {
    const el = box.value
    if (!el) return
    if (observed !== el) {
      // A new box (the table came back after an empty state) starts without a gap of its own.
      if (observer) {
        if (observed) observer.unobserve(observed)
        observer.observe(el)
      }
      observed = el
      current = 0
    }
    const next = opsGapFor(el, current, shape)
    if (next === current) return
    current = next
    el.style.setProperty('--ops-gap-half', `${next / 2}px`)
  }
  onMounted(() => {
    if (typeof ResizeObserver === 'function') observer = new ResizeObserver(() => fit())
    void document.fonts?.ready.then(fit)
    fit()
  })
  watch([box, ...sources], () => void nextTick(fit), { flush: 'post' })
  onBeforeUnmount(() => observer?.disconnect())
  return { fit }
}
