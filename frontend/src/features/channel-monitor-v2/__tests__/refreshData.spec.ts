import { describe, expect, it, vi } from 'vitest'
import type { MonitorMatrixBucket } from '@/api/channelMonitorV2'
import * as scheduler from '@/composables/useRefreshScheduler'
import { reconcileRows, shareBuckets } from '../refreshData'

describe('monitor refresh', () => {
  it('keeps row and field identity across a reorder, drops old fields and publishes new members', async () => {
    type Row = { id: number; metrics: { value: number }; label?: string }
    const incoming: Row[] = [{ id: 1, metrics: { value: 10 }, label: 'old' }, { id: 2, metrics: { value: 20 } }]
    const key = (row: Row) => row.id
    let displayed: Row[] = []
    const refresh = (items: Row[]) => reconcileRows(displayed, items, key, () => true, rows => { displayed = rows })
    await refresh(incoming)
    const first = displayed
    await refresh(structuredClone(incoming))
    expect(displayed).toBe(first)
    const stableMetrics = first[0].metrics
    await refresh([
      { id: 2, metrics: { value: 21 } }, { id: 1, metrics: { value: 10 } }, { id: 3, metrics: { value: 30 } },
    ])
    const changed = displayed
    expect(changed.map(key)).toEqual([2, 1, 3])
    expect(changed[0]).toBe(first[1])
    expect(changed[0].metrics.value).toBe(21)
    expect(changed[1]).toBe(first[0])
    expect(changed[1]).not.toHaveProperty('label')
    expect(changed[1].metrics).toBe(stableMetrics)
    await refresh([changed[2]])
    expect(displayed.map(key)).toEqual([3])
  })

  it('discards changed fields, deletions and membership when superseded at a yield', async () => {
    const displayed = [{ id: 1, label: 'first', value: 10 }, { id: 2, label: 'second', value: 20 }]
    const before = structuredClone(displayed)
    const publish = vi.fn()
    let active = true
    const current = vi.fn(() => active)
    let now = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const yieldTask = vi.spyOn(scheduler, 'yieldToMain').mockImplementation(async () => {
      expect(displayed).toEqual(before)
      active = false
    })
    try {
      await reconcileRows<{ id: number; value: number; label?: string }>(
        displayed, [{ id: 2, value: 99 }, { id: 3, value: 30 }], row => row.id, current, publish,
        (_row, next) => { now = 6; return next },
      )
      expect(yieldTask).toHaveBeenCalledOnce()
      expect(current).toHaveReturnedWith(false)
      expect(publish).not.toHaveBeenCalled()
      expect(displayed).toEqual(before)
    } finally {
      clock.mockRestore()
      yieldTask.mockRestore()
    }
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
