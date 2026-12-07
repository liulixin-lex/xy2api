import type { MonitorTimelinePoint } from '@/api/channelMonitor'
import { monitorBand, type MonitorBand } from '@/components/admin/monitor/monitorStatus'

/** How many checks a strip holds: the API's last 60 (a row's panel header names the record "近 60 次记录"). */
export const STRIP_LENGTH = 60

/**
 * The probe record's blocks (round 11, the owner's third reference): the last checks, oldest on the left so the right
 * end is "now"; slots before the first check are padded on the left. Every block is one height (round 22: rounds 11
 * and 18 drew slow at 60 % and failed at 35 %, and each one tore a notch in the band); the state reads as the colour,
 * and without it in the tip card, the strip's aria-valuetext and the row's state icon.
 */
export interface StripBar {
  band: MonitorBand
  point: MonitorTimelinePoint | null
}

export function monitorStrip(buckets: readonly MonitorTimelinePoint[] | null | undefined, length = STRIP_LENGTH): StripBar[] {
  // The API sends the newest first.
  const real = [...(buckets ?? [])].slice(0, length).reverse()
  const pad = Math.max(0, length - real.length)
  const bars: StripBar[] = Array.from({ length: pad }, () => ({ band: 'none' as const, point: null }))
  for (const point of real) bars.push({ band: monitorBand(point.status), point })
  return bars
}
