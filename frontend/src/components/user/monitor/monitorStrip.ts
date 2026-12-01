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

export function monitorStrip(buckets: readonly MonitorTimelinePoint[] | null | undefined, length = 60): StripBar[] {
  // The API sends the newest first.
  const real = [...(buckets ?? [])].slice(0, length).reverse()
  const pad = Math.max(0, length - real.length)
  const bars: StripBar[] = Array.from({ length: pad }, () => ({ band: 'none' as const, point: null }))
  for (const point of real) bars.push({ band: monitorBand(point.status), point })
  return bars
}
