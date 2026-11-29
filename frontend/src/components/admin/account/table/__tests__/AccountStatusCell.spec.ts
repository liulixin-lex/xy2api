import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'

import AccountStatusCell from '../AccountStatusCell.vue'
import { watchedCount } from '../sharedResize'

// The page clock (and its untracked read), moved by hand with at(); `t` counts how often the cell works out its words.
const { clock, t } = vi.hoisted(() => ({
  clock: { now: null as unknown as { value: number }, plain: 0 },
  t: { fn: null as unknown as ReturnType<typeof import('vitest').vi.fn> }
}))
vi.mock('@/composables/useLiveClock', () => ({ useLiveClock: () => clock.now, currentTime: () => clock.plain }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (...args: [string, Record<string, unknown>?]) => t.fn(...args) })
}))

const NOW = Date.parse('2026-11-14T12:00:00Z')
const later = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()
const account = (patch: Record<string, unknown> = {}) =>
  ({ id: 1, name: 'acc-1', status: 'active', schedulable: true, extra: {}, ...patch }) as never
const mountCell = (patch: Record<string, unknown> = {}) => mount(AccountStatusCell, { props: { account: account(patch) } })
const state = (patch: Record<string, unknown>) => mountCell(patch).get('[data-test="account-status"]').attributes('data-state')

const at = (time: number) => {
  clock.plain = time
  clock.now.value = time
}

beforeEach(() => {
  clock.now = ref(NOW)
  clock.plain = NOW
  t.fn = vi.fn((key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key))
})
afterEach(() => {
  vi.restoreAllMocks()
})

// Status column (7d-12): one state, first match wins, and a countdown on the page clock.
describe('AccountStatusCell', () => {
  it('shows the first state that applies: error, inactive, limited, overloaded, temporary, quota, paused, normal', () => {
    const all = { rate_limit_reset_at: later(30), overload_until: later(20), temp_unschedulable_until: later(10), quota_limit: 10, quota_used: 10, schedulable: false }
    expect(state({ ...all, status: 'error' })).toBe('error')
    expect(state({ ...all, status: 'disabled' })).toBe('inactive')
    expect(state(all)).toBe('limited')
    expect(state({ ...all, rate_limit_reset_at: null })).toBe('overloaded')
    expect(state({ ...all, rate_limit_reset_at: null, overload_until: null })).toBe('temp')
    expect(state({ ...all, rate_limit_reset_at: null, overload_until: null, temp_unschedulable_until: null })).toBe('quota')
    expect(state({ schedulable: false })).toBe('paused')
    expect(state({})).toBe('ok')
    // An end time already past does not count.
    expect(state({ rate_limit_reset_at: later(-1) })).toBe('ok')
  })

  it('counts down on the page clock and ends the state when the time is up', async () => {
    const wrapper = mountCell({ rate_limit_reset_at: later(90) })
    expect(wrapper.get('.account-status__detail').text()).toContain('"time":"common.time.countdown.hoursMinutes:{\\"h\\":1,\\"m\\":30}"')
    at(NOW + 60 * 60_000)
    await nextTick()
    expect(wrapper.get('.account-status__detail').text()).toContain('common.time.countdown.minutes:{\\"m\\":30}')
    at(NOW + 91 * 60_000)
    await nextTick()
    expect(wrapper.get('[data-test="account-status"]').attributes('data-state')).toBe('ok')
  })

  it.each([
    ['without an end time (7d-5)', {}],
    ['whose end time has passed (7g-1)', { rate_limit_reset_at: later(-5), temp_unschedulable_until: later(-1) }]
  ])('does not work out a row %s again when the clock ticks', async (_, patch) => {
    mountCell(patch)
    const calls = t.fn.mock.calls.length
    at(NOW + 1000)
    await nextTick()
    at(NOW + 2000)
    await nextTick()
    expect(t.fn.mock.calls.length).toBe(calls)
  })
})

// T1: the detail line shows whole or folds away whole (no "…"); the tip always has it.
describe('AccountStatusCell detail line', () => {
  it('keeps a detail that fits and folds one wider than its column, the tip still carrying it', async () => {
    // measured in the observer's first report (as a browser sends it once the cell is laid out), not on mount
    vi.stubGlobal('ResizeObserver', class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(el: Element) { this.cb([{ target: el } as ResizeObserverEntry], this as unknown as ResizeObserver) }
      unobserve() {}
      disconnect() {}
    })
    const wide = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('account-status__detail') && this.textContent!.length > 20 ? 300 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('account-status__detail') ? 120 : 0
    })
    const short = mountCell({ status: 'error', error_message: 'Token expired' })
    await nextTick()
    expect(short.get('.account-status__detail').classes()).not.toContain('is-folded')

    const long = mountCell({ status: 'error', error_message: 'The upstream credentials must be authorised again' })
    await nextTick()
    expect(long.get('.account-status__detail').classes()).toContain('is-folded')
    expect(long.get('.account-status__detail').text()).not.toContain('…')
    wide.mockRestore()
    vi.unstubAllGlobals()
  })

  // Round 10 (T9): the cells share one observer; a row brought in adds its cell to it, a row leaving takes it off.
  it('shares one ResizeObserver between all the cells with a detail line', async () => {
    let made = 0
    const observed: Element[] = []
    const unobserved: Element[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor() { made++ }
      observe(el: Element) { observed.push(el) }
      unobserve(el: Element) { unobserved.push(el) }
      disconnect() {}
    })
    try {
      const cells = [1, 2, 3].map((n) => mountCell({ status: 'error', error_message: `Token expired ${n}` }))
      const plain = mountCell()
      await nextTick()
      expect(made).toBe(1)
      expect(observed).toHaveLength(3)
      expect(watchedCount()).toBe(3)
      cells[0].unmount()
      expect(unobserved).toEqual([observed[0]])
      expect(watchedCount()).toBe(2)
      cells.slice(1).forEach((cell) => cell.unmount())
      plain.unmount()
      expect(watchedCount()).toBe(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // Round 10: a row the list windows into view while it scrolls creates no observer unless it has a detail line.
  it('watches its width only while it has a detail line', async () => {
    const observed: Element[] = []
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class { observe(el: Element) { observed.push(el) } disconnect() { disconnect() } unobserve() {} })
    try {
      at(NOW)
      mountCell()
      await nextTick()
      expect(observed).toHaveLength(0)
      const temp = mountCell({ temp_unschedulable_until: later(30) })
      await nextTick()
      expect(observed).toHaveLength(1)
      // The end time passes: the detail goes, and its observer with it.
      at(NOW + 31 * 60_000)
      await nextTick()
      expect(temp.find('.account-status__detail').exists()).toBe(false)
      expect(disconnect).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
