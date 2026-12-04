/**
 * Round 19 fix pass (A2, A4): what the page does when it comes back (visible, online, resumed) and what an automatic
 * load that lands while the page is away may start.
 * - A failed job keeps its back-off and the server's Retry-After through a hide and show: it catches up once its time
 *   has come (or came while hidden), never sooner; a deterministic 4xx waits for the next load or refresh.
 * - The network coming back retries at once a job that failed for want of it (no answer at all).
 * - A scheduler created while offline starts offline.
 * - The live table's failed active load follows the same rules; the follow-ups of an automatic load that lands while
 *   the tab is hidden wait until it shows (and then run once), a manual load's run at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import { CATCH_UP_STAGGER_MS, useRefreshScheduler, type RefreshScheduler } from '../useRefreshScheduler'
import { useLiveTable, type LivePage, type LiveTableOptions } from '../useLiveTable'

interface Row { id: number; name: string }
const row = (id: number): Row => ({ id, name: `r-${id}` })
const page = (...items: Row[]): LivePage<Row> => ({ items, total: items.length })

let hidden = false
const setHidden = (value: boolean) => {
  hidden = value
  document.dispatchEvent(new Event('visibilitychange'))
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let scope = effectScope()
function make(): RefreshScheduler {
  scope = effectScope()
  return scope.run(() => useRefreshScheduler())!
}
function engine(options: Partial<LiveTableOptions<Row>> & Pick<LiveTableOptions<Row>, 'fetchPage'>) {
  scope = effectScope()
  return scope.run(() => useLiveTable<Row>({ getId: (r) => r.id, membershipIntervalMs: 0, ...options }))!
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('scheduler: coming back honours the wait a failure set', () => {
  it('keeps a 429 parked for its Retry-After through a hide and show', async () => {
    const s = make()
    const run = vi.fn(async () => {
      if (run.mock.calls.length === 1) throw { status: 429, retryAfterMs: 60_000 }
    })
    const job = s.add({ intervalMs: 3000, run })
    s.want(job)
    await vi.advanceTimersByTimeAsync(1000)
    setHidden(true)
    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(58_998)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2)
    expect(run).toHaveBeenCalledTimes(2)
    expect(s.failing.value).toBe(false)
  })

  it('waits out a back-off it is inside of, and catches up at once on a retry that came due while hidden', async () => {
    const s = make()
    const run = vi.fn(async () => {
      if (run.mock.calls.length <= 2) throw { status: 503 }
    })
    const job = s.add({ intervalMs: 0, run })
    s.want(job)
    await vi.advanceTimersByTimeAsync(1000) // failed: retry 3 s after it
    setHidden(true)
    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(run).toHaveBeenCalledTimes(2) // on its back-off; failed again: 6 s
    setHidden(true)
    await vi.advanceTimersByTimeAsync(60_000) // the retry comes due while hidden: nothing runs
    expect(run).toHaveBeenCalledTimes(2)
    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(3) // once, at once
    await vi.advanceTimersByTimeAsync(60_000)
    expect(run).toHaveBeenCalledTimes(3)
  })

  it('leaves a deterministic 4xx parked when the tab shows again; asking runs it', async () => {
    const s = make()
    const run = vi.fn(async () => {
      if (run.mock.calls.length === 1) throw { status: 403 }
    })
    const job = s.add({ intervalMs: 3000, run })
    s.want(job)
    await vi.advanceTimersByTimeAsync(0)
    setHidden(true)
    await vi.advanceTimersByTimeAsync(600_000)
    setHidden(false)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(run).toHaveBeenCalledTimes(1)
    s.want(job)
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('retries at once a job that failed for want of the network when it is back, but not a server error', async () => {
    const s = make()
    const net = vi.fn(async () => {
      if (net.mock.calls.length === 1) throw new Error('Network Error')
    })
    const server = vi.fn(async () => {
      if (server.mock.calls.length === 1) throw { status: 503 }
    })
    const a = s.add({ intervalMs: 30_000, run: net })
    const b = s.add({ intervalMs: 30_000, run: server })
    s.want(a)
    s.want(b)
    await vi.advanceTimersByTimeAsync(0)
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(CATCH_UP_STAGGER_MS * 2)
    expect([net.mock.calls.length, server.mock.calls.length]).toEqual([2, 1])
  })

  it('starts offline when created while the browser is offline, and runs once the network is back', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const s = make()
    expect(s.offline.value).toBe(true)
    const run = vi.fn(async () => {})
    s.want(s.add({ intervalMs: 3000, run }))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(run).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('live table: the active load and its follow-ups', () => {
  it('keeps a failed load parked for its Retry-After through a hide and show', async () => {
    const fetchPage = vi.fn(async () => {
      if (fetchPage.mock.calls.length === 1) throw { status: 429, retryAfterMs: 60_000 }
      return page(row(1))
    })
    const table = engine({ fetchPage })
    await table.reload().catch(() => {})
    await vi.advanceTimersByTimeAsync(1000)
    setHidden(true)
    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchPage).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(fetchPage).toHaveBeenCalledTimes(2)
    expect(table.ids.value).toEqual([1])
  })

  it('retries a load whose retry came due while hidden once it shows; a deterministic 4xx waits for the next load', async () => {
    let failure: unknown = { status: 503 }
    const fetchPage = vi.fn(async () => {
      if (failure) throw failure
      return page(row(1))
    })
    const table = engine({ fetchPage })
    await table.reload().catch(() => {})
    setHidden(true)
    await vi.advanceTimersByTimeAsync(10_000) // the 3 s retry came due while hidden: it asked nothing
    expect(fetchPage).toHaveBeenCalledTimes(1)
    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchPage).toHaveBeenCalledTimes(2)

    failure = { status: 403 }
    await table.reload().catch(() => {})
    expect(fetchPage).toHaveBeenCalledTimes(3)
    setHidden(true)
    setHidden(false)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(fetchPage).toHaveBeenCalledTimes(3)
    failure = null
    await table.reload()
    expect(table.ids.value).toEqual([1])
  })

  it('holds the follow-ups of an automatic load that lands while hidden until the tab shows, then runs them once', async () => {
    const retry = deferred<LivePage<Row>>()
    const task = vi.fn(async () => undefined)
    const fetchPage = vi.fn().mockRejectedValueOnce({ status: 503 }).mockReturnValueOnce(retry.promise)
    const table = engine({ fetchPage, tasks: [{ name: 'detail', intervalMs: 30_000, run: task }] })
    await table.reload().catch(() => {})
    await vi.advanceTimersByTimeAsync(3000) // the engine's own retry
    expect(fetchPage).toHaveBeenCalledTimes(2)
    setHidden(true)
    retry.resolve(page(row(1)))
    await vi.advanceTimersByTimeAsync(600_000)
    expect(table.ids.value).toEqual([1])
    expect(task).not.toHaveBeenCalled()
    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(task).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(29_000)
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('runs them on return even while paused: they belong to the load', async () => {
    const retry = deferred<LivePage<Row>>()
    const task = vi.fn(async () => undefined)
    const fetchPage = vi.fn().mockRejectedValueOnce({ status: 503 }).mockReturnValueOnce(retry.promise)
    const table = engine({ fetchPage, tasks: [{ name: 'detail', intervalMs: 30_000, run: task }] })
    await table.reload().catch(() => {})
    await vi.advanceTimersByTimeAsync(3000)
    table.pause()
    setHidden(true)
    retry.resolve(page(row(1)))
    await vi.advanceTimersByTimeAsync(0)
    expect(task).not.toHaveBeenCalled()
    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(task).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(120_000) // paused: no beat
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('still runs the follow-ups of a manual load at once, wherever it lands', async () => {
    const answer = deferred<LivePage<Row>>()
    const task = vi.fn(async () => undefined)
    const table = engine({ fetchPage: () => answer.promise, tasks: [{ name: 'detail', intervalMs: 30_000, run: task }] })
    const loading = table.reload()
    setHidden(true)
    answer.resolve(page(row(1)))
    await loading
    await vi.advanceTimersByTimeAsync(0)
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('says when the last membership check failed: the rows on screen are the last good read', async () => {
    let fail = false
    const fetchPage = vi.fn(async () => {
      if (fail) throw { status: 502 }
      return page(row(1))
    })
    const table = engine({ fetchPage, membershipIntervalMs: 5000 })
    await table.reload()
    expect(table.checkFailed.value).toBe(false)
    fail = true
    await vi.advanceTimersByTimeAsync(5000)
    expect([table.checkFailed.value, table.ids.value]).toEqual([true, [1]])
    fail = false
    await vi.advanceTimersByTimeAsync(6000) // its back-off: max(beat, 3 s)
    expect(table.checkFailed.value).toBe(false)
  })
})
