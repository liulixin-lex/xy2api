import type { MonitorTimelinePoint } from '@/api/channelMonitor'
import { monitorBand, type MonitorBand } from '@/components/admin/monitor/monitorStatus'

/** How many checks a strip holds: the API's last 60 (a row's panel header names the record "近 60 次记录"). */
export const STRIP_LENGTH = 60

/**
 * The probe record's blocks (round 11, the owner's third reference): the last checks, oldest on the left so the right
 * end is "now"; slots before the first check are padded on the left. Each check carries its state twice, as the colour
 * (--probe-*) and as the height (STRIP_HEIGHT), so a slow or failed check reads without the colour. Round 17 (layout
 * 「A」) drew every block one height; round 18 (the owner chose layout 「B」, which has them) brings the heights back.
 */
export interface StripBar {
  band: MonitorBand
  point: MonitorTimelinePoint | null
}

/** A block's height as a share of the strip (monitorDesk.css draws the same values, by data-state; a slot not yet
    checked is a full, very pale block). */
export const STRIP_HEIGHT: Record<MonitorBand, number> = { ok: 1, warn: 0.6, err: 0.35, none: 1 }

export function monitorStrip(buckets: readonly MonitorTimelinePoint[] | null | undefined, length = STRIP_LENGTH): StripBar[] {
  // The API sends the newest first.
  const real = [...(buckets ?? [])].slice(0, length).reverse()
  const pad = Math.max(0, length - real.length)
  const bars: StripBar[] = Array.from({ length: pad }, () => ({ band: 'none' as const, point: null }))
  for (const point of real) bars.push({ band: monitorBand(point.status), point })
  return bars
}
