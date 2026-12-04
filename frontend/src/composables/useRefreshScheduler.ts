/**
 * Round 19: one refresh scheduler for the live pages, taken out of useLiveTable's beats (the merge, order guard and
 * edits stay in useLiveTable). One scheduler per page scope owns every periodic read of that page:
 *
 * - Jobs run on their own beat: the pause between the end of one run and the next. A job never overlaps itself.
 *   The scheduler keeps one timer for the whole page, set to the next job that comes due (monotonic clock), never a
 *   per-second tick or a timer per job.
 * - Nothing runs while the tab is hidden, the network is offline (from the start too) or the page paused; coming back
 *   catches each job up once if it is due, the first at once and the others a few frames apart, not all in one frame.
 * - A failed run is retried 3, 6, 12, 30 s later, plus up to a fifth of that at random (so pages opened together do
 *   not retry together), and never sooner than the server's Retry-After. Round 19 fix pass (A2): coming back keeps that
 *   wait (a retry that came due while away runs at once, one still ahead waits for its time); only the network coming
 *   back retries at once a run that failed for want of it (no answer at all). A deterministic 4xx (a bad query, no
 *   permission) is not retried on a timer or a catch-up: the job waits for the next load or refresh.
 * - A forced run (a refresh, the runs that complete an active load) goes ahead while paused or hidden.
 * - An automatic run's answer waits while the user is scrolling (wheel, touch, scroll in the last 150 ms) and is
 *   written once the scroll stops, at most a second after it arrived (`ctx.settled()`); a forced run writes at once.
 *
 * Also here: useRequestSlot (one request per resource at a time: the same key joins it, another key aborts it),
 * resourceKey (a stable key for a resource and its parameters) and yieldToMain (time-slicing a large commit).
 */
import { getCurrentScope, onScopeDispose, ref, type Ref } from 'vue'

/** A run that had nothing to do (held back): it neither clears a failure nor counts as a success. */
export const IDLE = Symbol('idle')
export type RunOutcome = void | typeof IDLE

export interface RunContext {
  /** The beat or a catch-up started this run, not a refresh or an active load: its answer may wait for a scroll. */
  readonly auto: boolean
  /** Resolves once the answer may be written: at once for a forced run, else when scrolling stops (≤ 1 s). */
  settled: () => Promise<void>
}

export interface RefreshJob {
  readonly name?: string
  /** 0: no beat of its own (load-only); runs only when asked. */
  intervalMs: number
  run: (signal: AbortSignal, ctx: RunContext) => Promise<RunOutcome>
  /** When the job is next due (the scheduler's clock), or null. */
  dueAt: number | null
  controller: AbortController | null
  /** The run in flight, aborted or not: a job never starts while it is set. */
  inflight: Promise<void> | null
  failures: number
  /** The wait after the last failure (back-off with jitter, or the server's Retry-After). */
  retryMs: number
  /** The last failure was a deterministic 4xx: no timer or catch-up retries it. */
  parked: boolean
  /** The last failure had no answer at all (offline, network error): the network coming back retries it at once. */
  netError: boolean
  endedAt: number
  /** Wants a run: it starts as soon as nothing holds it back. */
  again: boolean
  /** That run was asked for by name: it goes ahead while paused or hidden, and writes without waiting for a scroll. */
  forced: boolean
}

/** What brought the page back: the tab showing, the network, or resume(). */
export type WakeReason = 'visible' | 'online' | 'resume'

export interface RefreshSchedulerOptions {
  /** Jobs wait while this holds (before the first load, during an active load); the owner drives them afterwards. */
  holds?: () => boolean
  /** Visible again, online again or resumed: the owner's catch-up (default: catchUp()). */
  onWake?: (reason: WakeReason) => void
}

export interface RefreshScheduler {
  add: (spec: { name?: string; intervalMs: number; run: RefreshJob['run'] }) => RefreshJob
  /** Asks for a run; it starts now if nothing holds it back, else as soon as that is over. */
  want: (job: RefreshJob, forced?: boolean) => void
  /** Runs a job that wants to run, if nothing holds it back. */
  drive: (job: RefreshJob) => void
  /** Sets when the job is next due (null: not on a timer). */
  schedule: (job: RefreshJob, delayMs: number | null) => void
  clearDue: (job: RefreshJob) => void
  /** Takes the job off the timer and aborts its run in flight. */
  abort: (job: RefreshJob) => void
  /** The wait before the job's next run: its beat, or its back-off after a failure; null for none. */
  delayOf: (job: RefreshJob) => number | null
  /** Runs what is due (staggered), schedules the rest at their due time (a failed job at its back-off's end). */
  catchUp: () => void
  pause: () => void
  resume: () => void
  /** Not paused, hidden, offline or disposed. */
  running: () => boolean
  dispose: () => void
  readonly jobs: readonly RefreshJob[]
  readonly hidden: Readonly<Ref<boolean>>
  readonly offline: Readonly<Ref<boolean>>
  readonly paused: Readonly<Ref<boolean>>
  /** Some job's last run failed. */
  readonly failing: Readonly<Ref<boolean>>
}

export const BACKOFF_MS = [3000, 6000, 12000, 30000]
/** A retry waits up to this share of its back-off more, at random. */
export const BACKOFF_JITTER = 0.2
/** Between two jobs caught up together (visible again): about three frames. */
export const CATCH_UP_STAGGER_MS = 50
/** The user is scrolling while a scroll, wheel or touch move happened this recently. */
export const SCROLL_IDLE_MS = 150
/** An automatic answer waits for a scroll to stop at most this long. */
export const SCROLL_HOLD_MAX_MS = 1000
/** setTimeout's longest delay; a larger one fires at once. */
export const MAX_DELAY_MS = 2 ** 31 - 1

/** Monotonic milliseconds (performance.now), Date.now where there is no performance clock. */
export const clock = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now())
/** A beat in ms: a positive finite number, capped at the timer limit; anything else is 0 (no beat). */
export const beatMs = (ms: number | undefined) => (typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.min(ms, MAX_DELAY_MS) : 0)

export const isAbortError = (error: unknown) => {
  const e = error as { name?: string; code?: string } | null
  return e?.name === 'AbortError' || e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED'
}
/** The HTTP status of an API error (api/client.ts rejects with `{ status, … }`), 0 for a network error or none. */
export const statusOf = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : 0
}
/** A 4xx a retry would only repeat (bad request, no permission, not found); 408, 425 and 429 are worth retrying. */
export const isDeterministicFailure = (error: unknown) => {
  const status = statusOf(error)
  return status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429
}
export const retryAfterOf = (error: unknown) => {
  const ms = (error as { retryAfterMs?: unknown } | null)?.retryAfterMs
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : 0
}
/** The wait after `failures` failures in a row: 3, 6, 12, 30 s plus jitter, at least the server's Retry-After. */
export function backoffMs(failures: number, retryAfterMs = 0): number {
  const base = BACKOFF_MS[Math.min(Math.max(failures, 1), BACKOFF_MS.length) - 1]
  return Math.min(MAX_DELAY_MS, Math.max(base + Math.floor(base * BACKOFF_JITTER * Math.random()), retryAfterMs))
}

const pageHidden = () => typeof document !== 'undefined' && document.hidden
const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false
/** A failure with no answer at all (offline, a network error): nothing a server said to wait for. */
export const isNetworkFailure = (error: unknown) => statusOf(error) === 0 && retryAfterOf(error) === 0 && !isAbortError(error)

// ---- Scroll activity: one passive listener set for the whole app while any scheduler lives ----
let lastScrollAt = Number.NEGATIVE_INFINITY
let trackers = 0
const noteScroll = () => {
  lastScrollAt = clock()
}
const SCROLL_EVENTS = ['scroll', 'wheel', 'touchmove'] as const
function trackScrolling() {
  if (trackers++ > 0 || typeof window === 'undefined') return
  // Capture: a scroll inside a table's own scroll box does not bubble, but a window capture listener sees it.
  for (const type of SCROLL_EVENTS) window.addEventListener(type, noteScroll, { capture: true, passive: true })
}
function untrackScrolling() {
  if (--trackers > 0 || typeof window === 'undefined') return
  for (const type of SCROLL_EVENTS) window.removeEventListener(type, noteScroll, { capture: true })
}
/** The user scrolled within the last 150 ms. */
export const isScrolling = () => clock() - lastScrollAt < SCROLL_IDLE_MS
/** For tests and callers that scroll on the user's behalf: counts as the user scrolling now. */
export const noteScrollActivity = noteScroll
/**
 * Resolves once nobody has scrolled for 150 ms, or `maxWaitMs` after the call, or when `signal` aborts (the caller
 * then drops its answer): what an automatic answer waits for before it is written.
 */
export function scrollSettled(signal?: AbortSignal, maxWaitMs = SCROLL_HOLD_MAX_MS): Promise<void> {
  if (!isScrolling() || signal?.aborted) return Promise.resolve()
  const startedAt = clock()
  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const done = () => {
      if (timer !== null) clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const check = () => {
      timer = null
      const now = clock()
      const quiet = now - lastScrollAt
      const waited = now - startedAt
      if (quiet >= SCROLL_IDLE_MS || waited >= maxWaitMs) return done()
      timer = setTimeout(check, Math.max(1, Math.ceil(Math.min(SCROLL_IDLE_MS - quiet, maxWaitMs - waited))))
    }
    signal?.addEventListener('abort', done, { once: true })
    check()
  })
}

/**
 * Gives the main thread back (input, paint) between two slices of a large commit: scheduler.yield where the browser
 * has it (the continuation keeps its priority), else a macrotask.
 */
export function yieldToMain(): Promise<void> {
  const sched = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  if (typeof sched?.yield === 'function') return sched.yield()
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * A stable key for one resource read: the signed-in subject, the resource and its parameters with empty values
 * (undefined, null, '') left out and keys sorted, so the same query always gives the same key.
 */
export function resourceKey(resource: string, params: Record<string, unknown> = {}, subject: unknown = ''): string {
  const norm = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(norm)
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(value).sort()) {
        const v = (value as Record<string, unknown>)[key]
        if (v !== undefined && v !== null && v !== '') out[key] = norm(v)
      }
      return out
    }
    return value
  }
  return JSON.stringify([String(subject ?? ''), resource, norm(params)])
}

export interface RequestSlot<T> {
  /**
   * Reads `key`: joins the request in flight for the same key, else aborts the one in flight (another key) and
   * starts a new one. Resolves `{ value }` when this is still the slot's current request, null once another key or
   * abort() replaced it (the caller writes nothing then); a failure of the current request rejects.
   */
  run: (key: string, fetch: (signal: AbortSignal) => Promise<T>) => Promise<{ value: T } | null>
  /** Aborts the request in flight; its callers get null. */
  abort: () => void
  /** The key of the request in flight, or null. */
  readonly key: string | null
}

/**
 * One request at a time per resource (stats, a chart, a ranking): see RequestSlot. Leaving the page aborts the request
 * in flight, and a run asked for afterwards (a callback queued before) sends nothing and resolves null (R21).
 */
export function useRequestSlot<T>(): RequestSlot<T> {
  let current: { key: string; controller: AbortController; result: Promise<{ value: T } | null> } | null = null
  let disposed = false
  const abort = () => {
    current?.controller.abort()
    current = null
  }
  const run = (key: string, fetch: (signal: AbortSignal) => Promise<T>) => {
    if (disposed) return Promise.resolve(null)
    if (current && current.key === key && !current.controller.signal.aborted) return current.result
    abort()
    const controller = new AbortController()
    const mine = { key, controller, result: null as unknown as Promise<{ value: T } | null> }
    const live = () => current === mine && !controller.signal.aborted
    mine.result = fetch(controller.signal).then(
      (value) => {
        const ok = live()
        if (current === mine) current = null
        return ok ? { value } : null
      },
      (error: unknown) => {
        const ok = live() && !isAbortError(error)
        if (current === mine) current = null
        if (ok) throw error
        return null
      }
    )
    current = mine
    return mine.result
  }
  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true
      abort()
    })
  }
  return {
    run,
    abort,
    get key() {
      return current?.key ?? null
    }
  }
}

/** A scheduler for the current scope (see the file's head); it stops with the scope. */
export function useRefreshScheduler(options: RefreshSchedulerOptions = {}): RefreshScheduler {
  const scheduler = createRefreshScheduler(options)
  if (getCurrentScope()) onScopeDispose(scheduler.dispose)
  return scheduler
}

export function createRefreshScheduler(options: RefreshSchedulerOptions = {}): RefreshScheduler {
  const jobs: RefreshJob[] = []
  const hidden = ref(pageHidden())
  // Round 19 fix pass (A4): a page opened offline starts offline; the online event then catches up.
  const offline = ref(browserOffline())
  const paused = ref(false)
  const failing = ref(false)
  let disposed = false
  const holds = () => options.holds?.() === true
  const running = () => !disposed && !paused.value && !hidden.value && !offline.value

  // ---- The one timer: set to the earliest due job ----
  let timer: ReturnType<typeof setTimeout> | null = null
  let timerAt = Number.POSITIVE_INFINITY
  function arm() {
    let next = Number.POSITIVE_INFINITY
    for (const job of jobs) if (job.dueAt !== null && job.dueAt < next) next = job.dueAt
    if (next === timerAt && timer !== null) return
    if (timer !== null) clearTimeout(timer)
    timer = null
    timerAt = next
    if (next === Number.POSITIVE_INFINITY || disposed) return
    timer = setTimeout(fire, Math.min(MAX_DELAY_MS, Math.max(0, Math.ceil(next - clock()))))
  }
  function fire() {
    timer = null
    timerAt = Number.POSITIVE_INFINITY
    // A timer may fire a hair before its time on a coarse clock: 1 ms counts as due.
    const now = clock() + 1
    const due = jobs.filter((job) => job.dueAt !== null && job.dueAt <= now)
    for (const job of due) job.dueAt = null
    for (const job of due) want(job, false)
    arm()
  }

  function schedule(job: RefreshJob, delayMs: number | null) {
    job.dueAt = delayMs === null || disposed ? null : clock() + Math.min(Math.max(0, delayMs), MAX_DELAY_MS)
    arm()
  }
  function clearDue(job: RefreshJob) {
    if (job.dueAt === null) return
    job.dueAt = null
    arm()
  }
  function abort(job: RefreshJob) {
    clearDue(job)
    job.controller?.abort()
    job.controller = null
  }
  const delayOf = (job: RefreshJob) => {
    if (!job.failures) return job.intervalMs || null
    if (job.parked) return null
    return Math.max(job.intervalMs, job.retryMs)
  }

  function want(job: RefreshJob, forced = false) {
    job.again = true
    if (forced) job.forced = true
    drive(job)
  }
  function drive(job: RefreshJob) {
    if (disposed || !job.again || holds() || job.inflight) return
    if (!job.forced && !running()) return // the catch-up on visible / online / resume picks it up
    void start(job)
  }
  async function start(job: RefreshJob) {
    const auto = !job.forced
    job.again = job.forced = false
    clearDue(job)
    const controller = new AbortController()
    job.controller = controller
    const ctx: RunContext = { auto, settled: () => (auto ? scrollSettled(controller.signal) : Promise.resolve()) }
    const run = (async () => {
      try {
        const outcome = await job.run(controller.signal, ctx)
        if (!controller.signal.aborted) {
          // An idle run asked nothing: it neither clears a failure nor shows the page "live" again (7j-5).
          if (outcome !== IDLE) Object.assign(job, { failures: 0, retryMs: 0, parked: false, netError: false })
          job.endedAt = clock()
        }
      } catch (error) {
        if (!controller.signal.aborted && !isAbortError(error)) {
          job.failures++
          job.parked = isDeterministicFailure(error)
          job.netError = isNetworkFailure(error)
          job.retryMs = backoffMs(job.failures, retryAfterOf(error))
          // The back-off counts from here: a catch-up before its end leaves the job waiting (A2).
          job.endedAt = clock()
        }
      }
    })()
    job.inflight = run
    await run
    job.inflight = null
    if (job.controller === controller) job.controller = null
    failing.value = jobs.some((j) => j.failures > 0)
    if (disposed) return
    if (job.again) return drive(job)
    // Next run, unless something holds the jobs (its end reschedules them) or one is lined up already. An aborted run
    // counts too when nothing is lined up: what aborted it may have ended while the tab was hidden or the page paused,
    // and the catch-up skipped the job because this run was still out.
    if (running() && !holds() && (!controller.signal.aborted || job.dueAt === null)) schedule(job, delayOf(job))
  }

  function catchUp() {
    if (!running() || holds()) return
    const now = clock()
    let lined = 0
    for (const job of jobs) {
      if (job.inflight) continue // its end schedules the next run
      // A failed job is due once its back-off (≥ Retry-After) has passed since it failed; a parked one is not (A2).
      const delay = delayOf(job)
      const due = job.again || (delay !== null && job.endedAt + delay <= now)
      if (due) {
        // The first at once, the others a few frames apart: not every request and every commit in one frame.
        if (lined++ === 0) want(job, false)
        else {
          job.again = true
          schedule(job, (lined - 1) * CATCH_UP_STAGGER_MS)
        }
      } else if (delay !== null) schedule(job, job.endedAt + delay - now)
    }
  }
  const wake = (reason: WakeReason) => (options.onWake ? options.onWake(reason) : catchUp())

  function pause() {
    paused.value = true
    for (const job of jobs) job.dueAt = null
    arm()
  }
  function resume() {
    if (!paused.value) return
    paused.value = false
    wake('resume')
  }

  const onVisibility = () => {
    hidden.value = pageHidden()
    if (hidden.value) {
      // No timer while hidden: nothing wakes the page; showing it again catches up.
      for (const job of jobs) job.dueAt = null
      arm()
    } else wake('visible')
  }
  const onOnline = () => {
    offline.value = false
    // What failed for want of the network is worth asking again now, whatever its back-off; a server's answer is not.
    for (const job of jobs) if (job.failures > 0 && job.netError && !job.inflight) job.again = true
    wake('online')
  }
  const onOffline = () => {
    offline.value = true
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
  }
  trackScrolling()

  function dispose() {
    if (disposed) return
    disposed = true
    for (const job of jobs) {
      job.dueAt = null
      job.controller?.abort()
      job.controller = null
    }
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
    untrackScrolling()
  }

  const add = (spec: { name?: string; intervalMs: number; run: RefreshJob['run'] }) => {
    const job: RefreshJob = {
      name: spec.name, intervalMs: beatMs(spec.intervalMs), run: spec.run,
      dueAt: null, controller: null, inflight: null, failures: 0, retryMs: 0, parked: false, netError: false, endedAt: 0,
      again: false, forced: false
    }
    jobs.push(job)
    return job
  }

  return {
    add, want, drive, schedule, clearDue, abort, delayOf, catchUp, pause, resume, running, dispose,
    jobs, hidden, offline, paused, failing
  }
}
