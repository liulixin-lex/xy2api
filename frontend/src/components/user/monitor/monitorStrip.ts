import type { MonitorTimelinePoint } from '@/api/channelMonitor'
import { monitorBand, type MonitorBand } from '@/components/admin/monitor/monitorStatus'

/** How many checks a strip holds: the API's last 60 (a row's panel names its left end "60 checks ago"). */
export const STRIP_LENGTH = 60

/**
 * The probe record's blocks (round 11, the owner's third reference): the last checks, oldest on the left so the right
 * end is "now"; slots before the first check are padded on the left. Each check's state is its colour (--probe-*).
 * Round 17 (the owner's layout 「A」): every block is the same height; round 11's shorter slow and failed blocks
 * (STRIP_HEIGHT) are gone.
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
