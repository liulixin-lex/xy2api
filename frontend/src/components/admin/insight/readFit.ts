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
import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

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
type PartSize = { key: string; width: number; start: number; end: number }
type PartSizes = Map<HTMLElement, PartSize>
const px = (value: string) => parseFloat(value) || 0

export function fitRow(row: HTMLElement, sizes: PartSizes = new Map()): string[] {
  const parts = Array.from(row.querySelectorAll<HTMLElement>(':scope > *, [data-rp], [data-rp-more]')).filter(el => !el.matches('.tparts'))
  const more = row.querySelector<HTMLElement>('[data-rp-more]')
  const box = row.getBoundingClientRect()
  if (!box.width) {
    for (const el of parts) el.toggleAttribute('data-off', el === more)
    return []
  }
  // Round 19: reveal only unmeasured parts together. Read their natural widths once,
  // then simulate the flex lines, including the negative margins around touch targets.
  const missing = parts.map(el => {
    const ghosts = Array.from(el.querySelectorAll('[data-g]'), g => g.getAttribute('data-g'))
    const key = JSON.stringify([el.textContent, ...ghosts])
    return { el, key }
  }).filter(({ el, key }) => sizes.get(el)?.key !== key)
  missing.forEach(({ el }) => el.removeAttribute('data-off'))
  for (const { el, key } of missing) {
    const width = el.getBoundingClientRect().width
    const style = getComputedStyle(el)
    sizes.set(el, { key, width, start: px(style.marginLeft), end: px(style.marginRight) })
  }
  for (const el of sizes.keys()) if (!row.contains(el)) sizes.delete(el)
  const style = getComputedStyle(row)
  const gap = px(style.columnGap)
  const lines = Math.max(1, Math.round(box.height / (px(style.getPropertyValue('--rd-line')) || box.height)))
  const omitted = new Set<HTMLElement>()
  if (more) omitted.add(more)
  const fits = () => {
    let used = 0
    let line = 1
    for (const el of parts) {
      const { width, start, end } = sizes.get(el)!
      if (!width || omitted.has(el)) continue
      const outer = start + width + end
      if (used && used + gap + outer > box.width + 0.01) {
        used = 0
        line++
      }
      if (used) used += gap
      if (line > lines || used + start + width > box.width + 0.5) return false
      used += outer
    }
    return true
  }
  const order = parts.filter(el => el.hasAttribute('data-rp')).reverse()
    .sort((a, b) => Number(a.dataset.rp) - Number(b.dataset.rp))
  const hidden: string[] = []
  for (const el of order) {
    if (fits()) break
    omitted.add(el)
    const key = el.dataset.rk ?? ''
    hidden.push(key)
    if (more && key.startsWith('part:')) omitted.delete(more)
  }
  for (const el of parts) {
    if (el.hasAttribute('data-off') !== omitted.has(el)) el.toggleAttribute('data-off', omitted.has(el))
  }
  return hidden
}

export function useReadFit(row: Ref<HTMLElement | null>, layout: () => unknown) {
  const hidden = ref<string[]>([])
  const sizes: PartSizes = new Map()
  const run = () => {
    if (!row.value?.isConnected) return
    const h = fitRow(row.value, sizes)
    if (h.join('|') !== hidden.value.join('|')) hidden.value = h
  }
  const reset = () => {
    sizes.clear()
    run()
  }
  let lastW = -1
  let ro: ResizeObserver | undefined
  // New API objects often describe exactly the same tabular slots.
  watch(() => JSON.stringify(layout()), run, { flush: 'post' })
  watch(row, (el, old) => {
    if (old) ro?.unobserve(old)
    if (el) {
      lastW = -1
      ro?.observe(el)
      reset()
    }
  }, { flush: 'post' })
  const pointer = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null
  onMounted(() => {
    run()
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(([entry]) => {
        const width = entry.contentRect.width
        if (Math.abs(lastW - width) < 0.5) return
        lastW = width
        run()
      })
      if (row.value) ro.observe(row.value)
    }
    pointer?.addEventListener?.('change', reset)
    document.fonts?.addEventListener?.('loadingdone', reset)
    void document.fonts?.ready.then(reset)
  })
  onBeforeUnmount(() => {
    ro?.disconnect()
    pointer?.removeEventListener?.('change', reset)
    document.fonts?.removeEventListener?.('loadingdone', reset)
  })
  return { hidden, refit: reset }
}
