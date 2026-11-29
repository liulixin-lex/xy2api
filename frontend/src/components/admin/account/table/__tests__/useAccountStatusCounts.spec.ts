import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import { flushPromises } from '@vue/test-utils'

const { countAccounts, getStats } = vi.hoisted(() => ({ countAccounts: vi.fn(), getStats: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { accounts: { countAccounts }, dashboard: { getStats } } }))

import { STRIP_STATUSES, countFilters, useAccountStatusCounts } from '../useAccountStatusCounts'

const TOTALS: Record<string, number> = { active: 32, error: 2, rate_limited: 2, temp_unschedulable: 0, unschedulable: 0, inactive: 0, disabled: 2 }
/** Every status under the other filters (the "all" count, asked without a status). */
const ALL = 38
/** The seven statuses and the count without a status. */
const RUN = STRIP_STATUSES.length + 1

describe('useAccountStatusCounts', () => {
  let scope: ReturnType<typeof effectScope>
  beforeEach(() => {
    vi.useFakeTimers()
    countAccounts.mockReset().mockImplementation(async (filters: { status?: string }) => (filters.status ? TOTALS[filters.status] : ALL))
    getStats.mockReset().mockResolvedValue({ overload_accounts: 1 })
    scope = effectScope()
  })
  afterEach(() => {
    scope.stop()
    vi.useRealTimers()
  })

  it('leaves the status out of the filters a count is asked with', () => {
    expect(countFilters({ status: 'error', platform: 'openai', search: '', group: '3' })).toEqual({ platform: 'openai', group: '3' })
  })

  it('counts each status under the other filters and reads the overload apart', async () => {
    const filters = reactive({ platform: 'openai', status: 'error' })
    const state = scope.run(() => useAccountStatusCounts({ filters: () => filters, live: () => true, canReadOverload: () => true }))!
    state.refresh()
    await flushPromises()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)
    expect(countAccounts.mock.calls.map((call) => call[0])).toEqual([...STRIP_STATUSES.map((status) => ({ platform: 'openai', status })), { platform: 'openai' }])
    expect(state.counts.value).toEqual(TOTALS)
    // "All" while a status is the filter: every status under the other filters, never the chosen status's total.
    expect(state.all.value).toBe(ALL)
    expect(state.overload.value).toBe(1)
  })

  it('counts again once a filter settles, not for the status alone, and keeps a failed count', async () => {
    const filters = reactive({ platform: '', status: '' })
    const state = scope.run(() => useAccountStatusCounts({ filters: () => filters, live: () => true, canReadOverload: () => false }))!
    state.refresh()
    await flushPromises()
    countAccounts.mockClear()
    filters.status = 'error'
    await nextTick()
    vi.advanceTimersByTime(400)
    await flushPromises()
    expect(countAccounts).not.toHaveBeenCalled()

    countAccounts.mockImplementation(async (f: { status: string }) => {
      if (f.status === 'active') throw new Error('down')
      return TOTALS[f.status]
    })
    filters.platform = 'openai'
    await nextTick()
    vi.advanceTimersByTime(299)
    expect(countAccounts).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)
    // New filters: a count that failed reads "—" (null), never the old filters' number.
    expect(state.counts.value.active).toBeNull()
    expect(state.counts.value.error).toBe(2)
    // No dashboard access: no overload request.
    expect(getStats).not.toHaveBeenCalled()
    expect(state.overload.value).toBeNull()
  })

  it('refreshes every 30 s while live, and not while paused', async () => {
    let live = true
    scope.run(() => useAccountStatusCounts({ filters: () => ({}), live: () => live, canReadOverload: () => true }))
    vi.advanceTimersByTime(30_000)
    await flushPromises()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)
    live = false
    vi.advanceTimersByTime(30_000)
    await flushPromises()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)
  })
})
