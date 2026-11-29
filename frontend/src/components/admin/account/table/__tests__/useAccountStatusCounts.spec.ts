import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, reactive, ref } from 'vue'
import { flushPromises } from '@vue/test-utils'

const { countAccounts, getStats } = vi.hoisted(() => ({ countAccounts: vi.fn(), getStats: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { accounts: { countAccounts }, dashboard: { getStats } } }))

import { STRIP_STATUSES, countFilters, useAccountStatusCounts } from '../useAccountStatusCounts'
import { useLiveTable } from '@/composables/useLiveTable'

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
    const state = scope.run(() => useAccountStatusCounts({ filters: () => filters, canReadOverload: () => true, visible: () => true }))!
    state.refresh()
    await flushPromises()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)
    expect(countAccounts.mock.calls.map((call) => call[0])).toEqual([...STRIP_STATUSES.map((status) => ({ platform: 'openai', status })), { platform: 'openai' }])
    expect(state.counts.value).toEqual(TOTALS)
    // "All" while a status is the filter: every status under the other filters, never the chosen status's total.
    expect(state.all.value).toBe(ALL)
    expect(state.overload.value).toBe(1)
  })

  it("runs as the live table's task: after a load under new filters, not for a page turn within the beat", async () => {
    const filters = reactive({ platform: '', status: '' })
    const state = scope.run(() => useAccountStatusCounts({ filters: () => filters, canReadOverload: () => false, visible: () => true }))!
    const run = () => state.task.run(new AbortController().signal)
    expect(state.task.intervalMs).toBe(30_000)
    await run()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)

    // the same filters (a page turn, the status alone) within the beat: nothing new to count
    countAccounts.mockClear()
    filters.status = 'error'
    await run()
    expect(countAccounts).not.toHaveBeenCalled()

    // a filter: counted again; a count that failed reads "—" (null), never the old filters' number
    countAccounts.mockImplementation(async (f: { status?: string }) => {
      if (f.status === 'active') throw new Error('down')
      return f.status ? TOTALS[f.status] : ALL
    })
    filters.platform = 'openai'
    await run()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)
    expect(state.counts.value.active).toBeNull()
    expect(state.counts.value.error).toBe(2)
    // No dashboard access: no overload request.
    expect(getStats).not.toHaveBeenCalled()
    expect(state.overload.value).toBeNull()

    // the beat, the same filters: counted again
    countAccounts.mockClear()
    vi.advanceTimersByTime(30_000)
    await run()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)
  })

  it('drops an answer the live table aborted (a newer load started)', async () => {
    const state = scope.run(() => useAccountStatusCounts({ filters: () => ({}), canReadOverload: () => false, visible: () => true }))!
    const ctl = new AbortController()
    const pending = state.task.run(ctl.signal)
    ctl.abort()
    await pending
    expect(state.counts.value.active).toBeNull()
  })

  it('reads only while the strip is on screen; a read owed meanwhile is made once it is back', async () => {
    const visible = ref(false)
    const state = scope.run(() => useAccountStatusCounts({ filters: () => ({}), canReadOverload: () => true, visible: () => visible.value }))!
    await state.task.run(new AbortController().signal)
    state.refresh()
    await flushPromises()
    expect(countAccounts).not.toHaveBeenCalled()
    expect(getStats).not.toHaveBeenCalled()
    visible.value = true
    await flushPromises()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)
    expect(getStats).toHaveBeenCalledTimes(1)
    // nothing owed: coming back again reads nothing
    visible.value = false
    await flushPromises()
    visible.value = true
    await flushPromises()
    expect(countAccounts).toHaveBeenCalledTimes(RUN)
  })

  describe('with the live table (review 2D-1)', () => {
    /** Filter A has 20 active accounts, filter B 2. */
    const ACTIVE: Record<string, number> = { a: 20, b: 2 }
    function setup() {
      countAccounts.mockImplementation(async (f: { status?: string; group?: string }) => (f.status === 'active' ? ACTIVE[f.group ?? 'a'] : 0))
      const applied = ref<{ group: string }>({ group: 'a' })
      const state = scope.run(() => {
        const counts = useAccountStatusCounts({ filters: () => applied.value, canReadOverload: () => false, visible: () => true })
        const table = useLiveTable<{ id: number }>({
          getId: (row) => row.id,
          membershipIntervalMs: 0,
          fetchPage: async () => ({ items: [], total: ACTIVE[applied.value.group] }),
          tasks: [counts.task]
        })
        return { counts, table }
      })!
      return { applied, ...state }
    }

    it('reads the new filters at once while auto refresh is paused, and clears the old numbers first', async () => {
      const { applied, counts, table } = setup()
      await table.reload()
      await flushPromises()
      expect(counts.counts.value.active).toBe(20)
      expect(countAccounts).toHaveBeenCalledTimes(RUN)

      table.pause()
      applied.value = { group: 'b' }
      const loaded = table.reload()
      await Promise.resolve()
      await Promise.resolve()
      // the old filter's number is gone before the answer lands
      expect(counts.counts.value.active).toBeNull()
      await loaded
      await flushPromises()
      expect(table.total.value).toBe(2)
      expect(counts.counts.value.active).toBe(2)
      expect(countAccounts).toHaveBeenCalledTimes(RUN * 2)

      // the beat stays held while paused; a manual refresh reads again
      vi.advanceTimersByTime(60_000)
      await flushPromises()
      expect(countAccounts).toHaveBeenCalledTimes(RUN * 2)
      counts.refresh()
      await flushPromises()
      expect(countAccounts).toHaveBeenCalledTimes(RUN * 3)
    })

    it('sends one read for new filters while live: the task after the load waits for it', async () => {
      const { applied, counts, table } = setup()
      await table.reload()
      await flushPromises()
      countAccounts.mockClear()
      applied.value = { group: 'b' }
      await table.reload()
      await flushPromises()
      expect(counts.counts.value.active).toBe(2)
      expect(countAccounts).toHaveBeenCalledTimes(RUN)
      // then the 30 s beat, not the rows' 3 s one
      vi.advanceTimersByTime(3000)
      await flushPromises()
      expect(countAccounts).toHaveBeenCalledTimes(RUN)
      vi.advanceTimersByTime(30_000)
      await flushPromises()
      expect(countAccounts).toHaveBeenCalledTimes(RUN * 2)
    })

    it('owes the read while the tab is hidden and makes it once the tab is back', async () => {
      const { applied, counts, table } = setup()
      await table.reload()
      await flushPromises()
      countAccounts.mockClear()
      let hidden = true
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
      table.pause()
      applied.value = { group: 'b' }
      await flushPromises()
      expect(countAccounts).not.toHaveBeenCalled()
      expect(counts.counts.value.active).toBeNull()
      hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
      await flushPromises()
      expect(countAccounts).toHaveBeenCalledTimes(RUN)
      expect(counts.counts.value.active).toBe(2)
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    })
  })
})
