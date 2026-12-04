/**
 * Round 18 (owner decision 5 「乙」, G7): the trend's reading row keeps its size while the cursor moves over the chart.
 *
 * - Every part sits in a slot as wide as the widest thing it can show over the whole view — all the view's buckets, not
 *   the one being read (ReadSlot.vue). The row's figures are tabular, so a text's width is its "shape": the text with
 *   every digit written as 0. The slot stacks one invisible ghost per distinct shape under the visible text.
 * - The row has a fixed height (one line on a desktop, two on a phone). When its parts do not fit those lines, the
 *   lowest-priority parts (`data-rp`, lowest first) are hidden (`data-off`). That is decided from the row's width and
 *   those fixed slots only — when the row is laid out anew (its width, the data, the metric), never on a hover — so
 *   moving across the chart never shows or hides a part.
 */
import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

/** A text's width class among tabular figures: every digit as 0. */
export const shapeOf = (s: string) => s.replace(/[0-9]/g, '0')

/**
 * The distinct shapes of the texts a slot can show (empty and missing ones left out). Past `cap` shapes (labels of a
 * long range in a language with month names) only the longest are kept: a slot needs its widest, not every one.
 */
export function shapesOf(texts: Iterable<string | null | undefined>, cap = 40): string[] {
  const seen = new Set<string>()
  for (const t of texts) if (t) seen.add(shapeOf(t))
  const all = Array.from(seen)
  return all.length > cap ? all.sort((a, b) => b.length - a.length).slice(0, cap) : all
}

/**
 * Hides the row's lowest-priority parts until the rest fit its fixed lines; returns the hidden parts' keys (`data-rk`).
 * A part is out when it starts on a line below the row's last one, or runs past its right edge. A row that is not
 * laid out (hidden, or a test without layout) is left whole. `[data-rp-more]` (the button listing what was hidden)
 * shows only while something with a `part:` key is hidden.
 */
export function fitRow(row: HTMLElement): string[] {
  const parts = Array.from(row.querySelectorAll<HTMLElement>('[data-rp]'))
  const more = row.querySelector<HTMLElement>('[data-rp-more]')
  for (const p of parts) p.removeAttribute('data-off')
  more?.setAttribute('data-off', '')
  if (!row.getBoundingClientRect().width) return []
  const over = () => {
    const b = row.getBoundingClientRect()
    for (const el of row.querySelectorAll<HTMLElement>(':scope > *, [data-rp], [data-rp-more]')) {
      if (el.closest('[data-off]')) continue
      const r = el.getBoundingClientRect()
      if (!r.width && !r.height) continue // display: contents (the token parts' group)
      if (r.top >= b.bottom - 1 || r.right > b.right + 0.5) return true
    }
    return false
  }
  if (!over()) return []
  const order = parts
    .map((el, i) => ({ el, i, p: Number(el.dataset.rp) || 0 }))
    .sort((a, b) => a.p - b.p || b.i - a.i)
  const hidden: string[] = []
  for (const { el } of order) {
    el.setAttribute('data-off', '')
    hidden.push(el.dataset.rk ?? '')
    if (more && hidden.some((k) => k.startsWith('part:'))) more.removeAttribute('data-off')
    if (!over()) break
  }
  return hidden
}

/**
 * Keeps a reading row fitted: on mount, when the fonts arrive, when its width changes (not its height) and when
 * `layout` changes (the parts or their slots: the metric, the data). Returns the hidden parts' keys.
 */
export function useReadFit(row: Ref<HTMLElement | null>, layout: () => unknown) {
  const hidden = ref<string[]>([])
  const run = () => {
    const el = row.value
    if (!el || !el.isConnected) return
    const h = fitRow(el)
    if (h.join('|') !== hidden.value.join('|')) hidden.value = h
  }
  let lastW = -1
  let ro: ResizeObserver | null = null
  watch(layout, () => void nextTick(run), { flush: 'post' })
  watch(row, (el, old) => {
    if (old) ro?.unobserve(old)
    if (el) {
      lastW = -1
      ro?.observe(el)
      void nextTick(run)
    }
  })
  onMounted(() => {
    run()
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const w = entries[entries.length - 1]?.contentRect.width ?? 0
        if (Math.abs(w - lastW) < 0.5) return
        lastW = w
        run()
      })
      if (row.value) ro.observe(row.value)
    }
    void document.fonts?.ready.then(run)
  })
  onBeforeUnmount(() => ro?.disconnect())
  return { hidden, refit: run }
}
