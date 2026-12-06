/**
 * Round 20 triage 2: the accounts page's rows are "completing" from a load of another result set (the first load,
 * another page, filter or order) until the sources that follow it (quality summary, today's figures, balances, usage
 * windows) have landed, written or failed, or for COMPLETE_CAP_MS at most. The table pauses no row for being out of view
 * meanwhile (DataTable's pauseHold). A refresh of the same rows (a revalidating reload) does not hold anything.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'

const { list, summary, today } = vi.hoisted(() => ({ list: vi.fn(), summary: vi.fn(), today: vi.fn() }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      list,
      getBatchTodayStats: today,
      getUpstreamBalances: vi.fn().mockResolvedValue({ items: [] }),
      getBatchUsage: vi.fn().mockResolvedValue({ usage: {}, errors: {} })
    }
  }
}))
vi.mock('@/api/admin/schedQuality', () => ({ backendSummary: summary }))

import { COMPLETE_CAP_MS, useAccountsLiveTable } from '../useAccountsLiveTable'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const rows = (from: number) => [from, from + 1, from + 2].map((id) => ({ id, name: `acc-${id}`, platform: 'openai', type: 'oauth', status: 'active' }))
const answer = (ids: number[]) => ({ at: '', stale: false, global_enabled: true, accounts: ids.map((account_id) => ({ account_id })) })

let scope = effectScope()
let page = 1
function live(wants: Partial<Record<'quality' | 'today' | 'balance' | 'usage', boolean>> = {}) {
  scope = effectScope()
  return scope.run(() =>
    useAccountsLiveTable({
      page: () => ({ page, pageSize: 3 }),
      filters: () => ({ platform: '', status: '', group: '', sched_quality: '', type: '', privacy_mode: '', iq_status: '', group_category: '', search: '' }),
      sort: () => ({ sort_by: 'name', sort_order: 'asc' }),
      wants: { quality: () => !!wants.quality, today: () => !!wants.today, balance: () => !!wants.balance, usage: () => !!wants.usage },
      matches: () => true
    })
  )!
}
const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
  page = 1
  list.mockImplementation(async (p: number) => ({ items: rows(p * 10), total: 30, pages: 3 }))
  today.mockResolvedValue({ stats: {} })
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  list.mockReset()
  summary.mockReset()
  today.mockReset()
})

describe('useAccountsLiveTable: completing (triage 2)', () => {
  it('holds from the first load until every follow-up has landed; a refresh of the same rows holds nothing', async () => {
    const quality = deferred<ReturnType<typeof answer>>()
    summary.mockReturnValueOnce(quality.promise)
    const accounts = live({ quality: true, today: true })
    expect(accounts.completing.value).toBe(false)
    const loading = accounts.table.reload()
    expect(accounts.completing.value).toBe(true)
    await loading
    await settle()
    // Today's figures are in; the quality summary is not.
    expect(today).toHaveBeenCalledTimes(1)
    expect(accounts.completing.value).toBe(true)
    quality.resolve(answer([10, 11, 12]))
    await settle()
    expect(accounts.completing.value).toBe(false)
    // A refresh of the same rows: nothing held, also while its follow-ups run.
    summary.mockReturnValue(new Promise(() => {}))
    const refresh = accounts.table.reload({ revalidate: true })
    expect(accounts.completing.value).toBe(false)
    await refresh
    await settle()
    expect(accounts.completing.value).toBe(false)
  })

  it('holds again for another page, and counts a failed follow-up as landed', async () => {
    summary.mockResolvedValueOnce(answer([10, 11, 12]))
    const accounts = live({ quality: true })
    await accounts.table.reload()
    await settle()
    expect(accounts.completing.value).toBe(false)
    page = 2
    const failed = deferred<never>()
    summary.mockReturnValueOnce(failed.promise)
    await accounts.table.reload()
    expect(accounts.completing.value).toBe(true)
    failed.reject(new Error('summary failed'))
    await settle()
    expect(accounts.completing.value).toBe(false)
  })

  it('lets go after COMPLETE_CAP_MS when a follow-up never answers', async () => {
    summary.mockReturnValue(new Promise(() => {}))
    const accounts = live({ quality: true })
    await accounts.table.reload()
    await settle()
    expect(accounts.completing.value).toBe(true)
    await vi.advanceTimersByTimeAsync(COMPLETE_CAP_MS - 10)
    expect(accounts.completing.value).toBe(true)
    await vi.advanceTimersByTimeAsync(20)
    await settle()
    expect(accounts.completing.value).toBe(false)
  })
})
