import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import {
  CATCH_UP_STAGGER_MS, SCROLL_HOLD_MAX_MS, backoffMs, createRefreshScheduler, isScrolling, noteScrollActivity, resourceKey,
  scrollSettled, useRefreshScheduler, useRequestSlot, type RefreshScheduler
} from '../useRefreshScheduler'
import { useLiveTable, type LivePage } from '../useLiveTable'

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
/** A scroll event now, as the user's wheel would send. */
const scroll = () => window.dispatchEvent(new Event('scroll'))

let scope = effectScope()
let scheduler: RefreshScheduler
function make() {
  scope = effectScope()
  scheduler = scope.run(() => useRefreshScheduler())!
  return scheduler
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

describe('request slot: one request per resource', () => {
  it('joins a request in flight for the same key', async () => {
    scope = effectScope()
    const slot = scope.run(() => useRequestSlot<number>())!
    const answer = deferred<number>()
    const fetch = vi.fn(() => answer.promise)
    const first = slot.run('stats|a', fetch)
    const second = slot.run('stats|a', fetch)
    expect(fetch).toHaveBeenCalledTimes(1)
    answer.resolve(7)
    expect(await first).toEqual({ value: 7 })
    expect(await second).toEqual({ value: 7 })
  })

  it('aborts the request for another key; its caller gets null and writes nothing', async () => {
    scope = effectScope()
    const slot = scope.run(() => useRequestSlot<string>())!
    const signals: AbortSignal[] = []
    const old = deferred<string>()
    const first = slot.run('stats|filter=a', (signal) => {
      signals.push(signal)
      return old.promise
    })
    const second = slot.run('stats|filter=b', async (signal) => {
      signals.push(signal)
      return 'b'
    })
    expect(signals[0].aborted).toBe(true)
    old.resolve('a') // the old filter's answer arrives late anyway
    expect(await first).toBeNull()
    expect(await second).toEqual({ value: 'b' })
  })

  it('rejects only for the current request, and aborts on scope dispose', async () => {
    scope = effectScope()
    const slot = scope.run(() => useRequestSlot<string>())!
    await expect(slot.run('k', async () => { throw new Error('down') })).rejects.toThrow('down')
    let seen: AbortSignal | null = null
    const pending = slot.run('k', (signal) => {
      seen = signal
      return new Promise<string>(() => {})
    })
    scope.stop()
    expect(seen!.aborted).toBe(true)
    void pending
  })

  it('gives the same key for the same query whatever the order and empty values', () => {
    expect(resourceKey('usage/stats', { b: 1, a: 'x', c: undefined, d: null, e: '' }, 3))
      .toBe(resourceKey('usage/stats', { a: 'x', b: 1 }, 3))
    expect(resourceKey('usage/stats', { a: 'x' }, 3)).not.toBe(resourceKey('usage/stats', { a: 'x' }, 4))
  })
})

describe('scheduler', () => {
  it('keeps one timer for the page, set to the next job due', async () => {
    const s = make()
    const a = vi.fn(async () => {})
    const b = vi.fn(async () => {})
    const ja = s.add({ intervalMs: 3000, run: a })
    const jb = s.add({ intervalMs: 5000, run: b })
    s.schedule(ja, 3000)
    s.schedule(jb, 5000)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(3000)
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 0])
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 1])
    await vi.advanceTimersByTimeAsync(1000) // a: 3000 after its end
    expect(a).toHaveBeenCalledTimes(2)
  })

  it('backs off with jitter, never sooner than Retry-After', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    expect(backoffMs(1)).toBe(3300)
    expect(backoffMs(2)).toBe(6600)
    expect(backoffMs(9)).toBe(33_000)
    expect(backoffMs(1, 20_000)).toBe(20_000)

    const s = make()
    const run = vi.fn(async () => {
      if (run.mock.calls.length === 1) throw { status: 503, retryAfterMs: 20_000 }
    })
    const job = s.add({ intervalMs: 3000, run })
    s.want(job)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.failing.value).toBe(true)
    await vi.advanceTimersByTimeAsync(19_999)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toHaveBeenCalledTimes(2)
    expect(s.failing.value).toBe(false)
  })

  it('does not retry a deterministic 4xx on a timer; asking again runs it', async () => {
    const s = make()
    const run = vi.fn(async () => {
      if (run.mock.calls.length === 1) throw { status: 403, message: 'forbidden' }
    })
    const job = s.add({ intervalMs: 3000, run })
    s.want(job)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(run).toHaveBeenCalledTimes(1)
    expect(s.failing.value).toBe(true)
    s.want(job)
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(2)
    expect(s.failing.value).toBe(false)
  })

  it('sends nothing while the tab is hidden and catches each due job up once, a few frames apart', async () => {
    const s = make()
    const runs = [vi.fn(async () => {}), vi.fn(async () => {}), vi.fn(async () => {})]
    const jobs = runs.map((run, i) => s.add({ intervalMs: 3000 + i * 1000, run }))
    jobs.forEach((job) => s.want(job))
    await vi.advanceTimersByTimeAsync(0)
    expect(runs.map((r) => r.mock.calls.length)).toEqual([1, 1, 1])

    setHidden(true)
    expect(vi.getTimerCount()).toBe(0) // nothing wakes a hidden page
    await vi.advanceTimersByTimeAsync(600_000)
    expect(runs.map((r) => r.mock.calls.length)).toEqual([1, 1, 1])

    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(runs.map((r) => r.mock.calls.length)).toEqual([2, 1, 1]) // the first at once
    await vi.advanceTimersByTimeAsync(CATCH_UP_STAGGER_MS)
    expect(runs.map((r) => r.mock.calls.length)).toEqual([2, 2, 1])
    await vi.advanceTimersByTimeAsync(CATCH_UP_STAGGER_MS)
    expect(runs.map((r) => r.mock.calls.length)).toEqual([2, 2, 2]) // one catch-up each
  })

  it('runs a forced job at once while paused or hidden; the beat waits', async () => {
    const s = make()
    const run = vi.fn(async () => {})
    const job = s.add({ intervalMs: 3000, run })
    s.pause()
    s.want(job)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(run).not.toHaveBeenCalled()
    s.want(job, true)
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(1)
    setHidden(true)
    s.want(job, true)
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('aborts runs in flight and stops its timer when the scope goes', async () => {
    const s = make()
    let seen: AbortSignal | null = null
    const job = s.add({ intervalMs: 3000, run: (signal) => { seen = signal; return new Promise(() => {}) } })
    const other = s.add({ intervalMs: 3000, run: async () => {} })
    s.want(job)
    s.schedule(other, 3000)
    scope.stop()
    expect(seen!.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('scroll-aware commit', () => {
  it('holds an automatic answer while the user scrolls and writes it when the scroll stops', async () => {
    make()
    scroll()
    expect(isScrolling()).toBe(true)
    const done = vi.fn()
    void scrollSettled().then(done)
    await vi.advanceTimersByTimeAsync(100)
    scroll() // still scrolling
    await vi.advanceTimersByTimeAsync(149)
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toHaveBeenCalled()
  })

  it('holds it at most a second while the scroll goes on', async () => {
    make()
    scroll()
    const done = vi.fn()
    void scrollSettled().then(done)
    for (let t = 0; t < SCROLL_HOLD_MAX_MS - 100; t += 100) {
      await vi.advanceTimersByTimeAsync(100)
      noteScrollActivity()
    }
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(done).toHaveBeenCalled()
  })

  it('gives a forced run its answer at once, an automatic one after the scroll', async () => {
    const s = make()
    const order: string[] = []
    const job = s.add({ intervalMs: 3000, run: async (_signal, ctx) => { await ctx.settled(); order.push(ctx.auto ? 'auto' : 'forced') } })
    scroll()
    s.want(job, true)
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['forced'])
    s.schedule(job, 0)
    await vi.advanceTimersByTimeAsync(1)
    scroll()
    await vi.advanceTimersByTimeAsync(100)
    expect(order).toEqual(['forced'])
    await vi.advanceTimersByTimeAsync(200)
    expect(order).toEqual(['forced', 'auto'])
  })

  it('in the live table, keeps a beat\'s rows off the screen while scrolling; a reload writes at once', async () => {
    scope = effectScope()
    interface R { id: number; n: number }
    let n = 1
    const fetchPage = vi.fn(async (): Promise<LivePage<R>> => ({ items: [{ id: 1, n }], total: 1 }))
    const table = scope.run(() => useLiveTable<R>({
      getId: (r) => r.id,
      fetchPage,
      membershipIntervalMs: 0,
      sources: [{ intervalMs: 3000, complete: true, fetch: async () => [[1, { id: 1, n }]] }]
    }))!
    await table.reload()
    await vi.advanceTimersByTimeAsync(0) // the source run that completes the load
    n = 2
    await vi.advanceTimersByTimeAsync(2900)
    for (let i = 0; i < 4; i++) {
      scroll() // 2900 … 3050: the beat's answer arrives at 3000, mid-scroll
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(table.record(1)!.n).toBe(1)
    await vi.advanceTimersByTimeAsync(99)
    expect(table.record(1)!.n).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(table.record(1)!.n).toBe(2) // written once the scroll stopped (150 ms quiet)

    n = 3
    scroll()
    await table.reload() // the user's own load: at once, mid-scroll too
    expect(table.record(1)!.n).toBe(3)
  })
})

describe('createRefreshScheduler', () => {
  it('waits while the owner holds the jobs, and runs them when driven', async () => {
    let holding = true
    const s = createRefreshScheduler({ holds: () => holding })
    const run = vi.fn(async () => {})
    const job = s.add({ intervalMs: 1000, run })
    s.want(job)
    await vi.advanceTimersByTimeAsync(5000)
    expect(run).not.toHaveBeenCalled()
    holding = false
    s.drive(job)
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(1)
    s.dispose()
  })
})
