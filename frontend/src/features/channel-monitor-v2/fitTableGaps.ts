import { nextTick, onBeforeUnmount, onMounted, watch, type Ref, type WatchSource } from 'vue'

/** The most extra room a gap between two data columns takes (DataTable's GAP_MAX). */
export const GAP_MAX = 40

/**
 * G2 for the V2 page's own tables (round 18, as DataTable): every column is as wide as its content (statusV2.css), and
 * the room they leave in the box goes first to the gaps between data columns — evenly, at most GAP_MAX each, as extra
 * side padding (--v2-gap-half a side) — and the rest to the blank at the row's end (th.v2-fill, the one column without
 * a width). The gap is worked out from what the layout already shows (the room is the blank plus the gaps now applied),
 * so reading it again gives the same answer and applying it moves nothing else. A table wider than its box (a phone)
 * gets no extra gap and scrolls sideways.
 */
export function gapFor(box: HTMLElement, current: number): number {
  const table = box.querySelector<HTMLElement>('table')
  const filler = table?.querySelector<HTMLElement>(':scope > thead > tr > th.v2-fill')
  if (!table || !filler) return 0
  const dataColumns = table.querySelectorAll(':scope > thead > tr > th').length - 1
  const gaps = Math.max(0, dataColumns - 1)
  if (gaps === 0 || (typeof window.matchMedia === 'function' && !window.matchMedia('(min-width: 768px)').matches)) return 0
  const tableWidth = table.getBoundingClientRect().width
  const need = tableWidth - filler.getBoundingClientRect().width - gaps * current
  const spare = box.clientWidth - need
  if (!(spare > 0)) return 0
  const next = Math.min(GAP_MAX, Math.floor((spare / gaps) * 2) / 2)
  // Half a pixel either way is the same gap: a rounding in the layout does not move every column.
  return Math.abs(next - current) <= 0.5 && gaps * current <= spare + 0.01 ? current : next
}

/** Keeps --v2-gap-half on the box up to date: on a resize of the box and whenever `sources` change (rows, the tab). */
export function useFitTableGaps(box: Ref<HTMLElement | null>, sources: WatchSource[]) {
  let current = 0
  let observer: ResizeObserver | null = null
  const fit = () => {
    const el = box.value
    if (!el) return
    const next = gapFor(el, current)
    if (next === current) return
    current = next
    el.style.setProperty('--v2-gap-half', `${next / 2}px`)
  }
  onMounted(() => {
    if (typeof ResizeObserver === 'function' && box.value) {
      observer = new ResizeObserver(() => fit())
      observer.observe(box.value)
    }
    void document.fonts?.ready.then(fit)
    fit()
  })
  watch(sources, () => void nextTick(fit), { flush: 'post' })
  onBeforeUnmount(() => observer?.disconnect())
  return { fit }
}
