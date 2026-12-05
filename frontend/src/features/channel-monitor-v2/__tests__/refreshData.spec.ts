import { describe, expect, it } from 'vitest'
import type { MonitorMatrixBucket } from '@/api/channelMonitorV2'
import { reconcileRows, shareBuckets } from '../refreshData'

describe('monitor refresh', () => {
  it('keeps row and field identity across a reorder, drops old fields and publishes new members', async () => {
    type Row = { id: number; metrics: { value: number }; label?: string }
    const incoming: Row[] = [{ id: 1, metrics: { value: 10 }, label: 'old' }, { id: 2, metrics: { value: 20 } }]
    const key = (row: Row) => row.id
    const current = () => true
    const first = await reconcileRows([], incoming, key, current)
    expect(await reconcileRows(first, structuredClone(incoming), key, current)).toBe(first)
    const stableMetrics = first[0].metrics
    const changed = await reconcileRows(first, [
      { id: 2, metrics: { value: 21 } }, { id: 1, metrics: { value: 10 } }, { id: 3, metrics: { value: 30 } },
    ], key, current)
    expect(changed.map(key)).toEqual([2, 1, 3])
    expect(changed[0]).toBe(first[1])
    expect(changed[0].metrics.value).toBe(21)
    expect(changed[1]).toBe(first[0])
    expect(changed[1]).not.toHaveProperty('label')
    expect(changed[1].metrics).toBe(stableMetrics)
    expect((await reconcileRows(changed, [changed[2]], key, current)).map(key)).toEqual([3])
  })

  it('shares the overlapping part of a rolling series and replaces a corrected bucket', () => {
    const bucket = (time: string, value: number) => ({
      bucket_start: time, metrics: { request_count: value }, health: { score: 99 },
    }) as MonitorMatrixBucket
    const previous = [bucket('01', 10), bucket('02', 12), bucket('03', 14)]
    expect(shareBuckets(previous, structuredClone(previous))).toBe(previous)
    const next = shareBuckets(previous, [bucket('02', 12), bucket('03', 17), bucket('04', 1)])
    expect(next[0]).toBe(previous[1])
    expect(next[1]).not.toBe(previous[2])
    expect(next.map(b => b.metrics.request_count)).toEqual([12, 17, 1])
  })
})
