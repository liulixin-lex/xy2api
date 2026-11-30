import type { MonitorTimelinePoint } from '@/api/channelMonitor'
import { monitorBand, type MonitorBand } from '@/components/admin/monitor/monitorStatus'

/**
 * The probe record's blocks (round 11, the owner's third reference): the last checks, oldest on the left so the right
 * end is "now"; slots before the first check are padded on the left. Each check carries its state twice, as the
 * colour (--probe-*) and as the height (STRIP_HEIGHT, monitorDesk.css: the reference's slow block is the shorter,
 * paler one), so a slow or failed check reads without the colour.
 */
export interface StripBar {
  band: MonitorBand
  point: MonitorTimelinePoint | null
}

/** A block's height as a share of the strip (monitorDesk.css draws the same values; a slot not yet checked is a full,
    very pale block). */
export const STRIP_HEIGHT: Record<MonitorBand, number> = { ok: 1, warn: 0.6, err: 0.35, none: 1 }

/** A card's blocks: at least this wide, this far apart (px; monitorDesk.css draws the same gap). */
export const STRIP_BLOCK = { min: 12, gap: 4 } as const

/**
 * How many blocks a strip of this width holds at the least block width and the gap (a card shows the newest that fit;
 * the detail shows them all). Never more than `length`, never fewer than one; with no width yet (not laid out, or a
 * test) the whole length.
 */
export function stripCapacity(width: number, length: number): number {
  if (!(width > 0)) return length
  const fit = Math.floor((width + STRIP_BLOCK.gap) / (STRIP_BLOCK.min + STRIP_BLOCK.gap))
  return Math.max(1, Math.min(length, fit))
}

export function monitorStrip(buckets: readonly MonitorTimelinePoint[] | null | undefined, length = 60): StripBar[] {
  // The API sends the newest first.
  const real = [...(buckets ?? [])].slice(0, length).reverse()
  const pad = Math.max(0, length - real.length)
  const bars: StripBar[] = Array.from({ length: pad }, () => ({ band: 'none' as const, point: null }))
  for (const point of real) bars.push({ band: monitorBand(point.status), point })
  return bars
}

/* One observer for every strip on the page (a page of cards would otherwise make one each): it reports each strip's
   content width to that strip's own callback. Without ResizeObserver (tests) nothing is watched and a strip keeps its
   whole length. */
const widthWatchers = new WeakMap<Element, (width: number) => void>()
let widthObserver: ResizeObserver | null = null

export function watchStripWidth(el: Element, onWidth: (width: number) => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  widthObserver ??= new ResizeObserver((entries) => {
    for (const entry of entries) {
      const box = entry.contentBoxSize?.[0]
      widthWatchers.get(entry.target)?.(box ? box.inlineSize : entry.contentRect.width)
    }
  })
  widthWatchers.set(el, onWidth)
  widthObserver.observe(el)
  return () => {
    widthObserver?.unobserve(el)
    widthWatchers.delete(el)
  }
}
