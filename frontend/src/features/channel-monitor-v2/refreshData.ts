import { shallowReactive } from 'vue'
import type { MonitorMatrixBucket } from '@/api/channelMonitorV2'
import { sameValue } from '@/composables/useLiveTable'
import { yieldToMain } from '@/composables/useRefreshScheduler'

/** Replace only changed fields of a keyed row. Optional fields can disappear on the next response. */
export function patchFields<T extends object>(current: T, next: T) {
  for (const key of Object.keys(current) as (keyof T)[]) {
    if (!Object.prototype.hasOwnProperty.call(next, key)) delete current[key]
  }
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (!sameValue(current[key], next[key])) current[key] = next[key]
  }
}

/** A rolling window shares its overlapping buckets even when the first one expires. */
export function shareBuckets(previous: MonitorMatrixBucket[], next: MonitorMatrixBucket[]) {
  const byTime = new Map(previous.map(bucket => [bucket.bucket_start, bucket]))
  const buckets = next.map(bucket => {
    const old = byTime.get(bucket.bucket_start)
    return old && sameValue(old, bucket) ? old : bucket
  })
  return buckets.length === previous.length && buckets.every((bucket, i) => bucket === previous[i]) ? previous : buckets
}

/** Each row owns shallow reactive fields. Preserve the list itself when membership and order are unchanged. */
export async function reconcileRows<T extends object>(
  previous: T[], incoming: T[], key: (row: T) => string | number,
  current: () => boolean, patch: (row: T, next: T) => void = patchFields,
): Promise<T[]> {
  if (!previous.length) return incoming.map(row => shallowReactive(row))
  const byKey = new Map(previous.map(row => [key(row), row]))
  const rows: T[] = []
  let deadline = performance.now() + 5
  for (const value of incoming) {
    if (performance.now() >= deadline) {
      await yieldToMain()
      if (!current()) return previous
      deadline = performance.now() + 5
    }
    const row = byKey.get(key(value))
    if (row) patch(row, value)
    rows.push(row ?? shallowReactive(value))
  }
  return rows.length === previous.length && rows.every((row, i) => row === previous[i]) ? previous : rows
}
