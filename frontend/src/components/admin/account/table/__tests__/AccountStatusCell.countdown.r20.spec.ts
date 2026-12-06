import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import AccountStatusCell from '../AccountStatusCell.vue'

// Round 20: a countdown keeps its width while it runs, so the status column stays still while the page's clock ticks
// (also while the list scrolls). Its figures are tabular and each number of the time takes two figures' room: an
// unseen "0" at the end of the line for each number written with one. Nothing seen changes; the tip has no pad; the
// line folds into the tip exactly when its words do not fit.
const TEMPLATES: Record<string, string> = {
  'common.time.countdown.daysHours': '{d}d {h}h',
  'common.time.countdown.hoursMinutes': '{h}h {m}m',
  'common.time.countdown.minutes': '{m}m',
  'admin.accounts.table.statusUntil': '{time} 后恢复'
}
const NOW = new Date('2026-12-05T09:00:00Z').getTime()
// The page's shared clock, moved by hand (as AccountStatusCell.spec does).
const clock = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return { now: ref(0), plain: 0 }
})
vi.mock('@/composables/useLiveClock', () => ({ useLiveClock: () => clock.now, currentTime: () => clock.plain }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({
    t: (key: string, params: Record<string, unknown> = {}) => (TEMPLATES[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
  })
}))

const later = (minutes: number) => new Date(NOW + minutes * 60_000 - 1000).toISOString()
const cell = (patch: Record<string, unknown>) =>
  mount(AccountStatusCell, { attachTo: document.body, props: { account: { id: 1, name: 'acc-1', status: 'active', schedulable: true, extra: {}, ...patch } as never } })

const setClock = (time: number) => {
  clock.now.value = time
  clock.plain = time
}
beforeEach(() => setClock(NOW))
afterEach(() => {
  document.body.innerHTML = ''
})

describe('AccountStatusCell: a countdown of one width', () => {
  const cases: Array<[number, string, string]> = [
    [9, '9m 后恢复', '0'],
    [12, '12m 后恢复', ''],
    [69, '1h 9m 后恢复', '00'],
    [70, '1h 10m 后恢复', '0'],
    [60 * 13 + 15, '13h 15m 后恢复', ''],
    [60 * 24 * 2 + 60 * 3, '2d 3h 后恢复', '00'],
    [60 * 24 * 12 + 60 * 13, '12d 13h 后恢复', '']
  ]
  for (const [minutes, words, pad] of cases) {
    it(`writes "${words}" with ${pad.length} unseen figure(s) after it`, () => {
      const w = cell({ rate_limit_reset_at: later(minutes) })
      const detail = w.get('.account-status__detail')
      expect(detail.classes()).toContain('is-countdown')
      expect(detail.element.firstChild!.textContent).toBe(words)
      const padEl = detail.find('.account-status__pad')
      expect(padEl.exists()).toBe(pad !== '')
      if (pad) {
        expect(padEl.text()).toBe(pad)
        expect(padEl.attributes('aria-hidden')).toBe('true')
      }
      w.unmount()
    })
  }

  it('keeps an error reason as it was: no tabular figures, no pad', () => {
    const w = cell({ status: 'error', error_message: 'Upstream returned 401' })
    const detail = w.get('.account-status__detail')
    expect(detail.classes()).not.toContain('is-countdown')
    expect(detail.find('.account-status__pad').exists()).toBe(false)
    expect(detail.text()).toBe('Upstream returned 401')
    w.unmount()
  })

  it('counts down with the page clock and keeps the pad in step', async () => {
    const w = cell({ temp_unschedulable_until: later(11), temp_unschedulable_reason: 'too many 5xx' })
    expect(w.get('.account-status__detail').element.firstChild!.textContent).toBe('11m 后恢复')
    expect(w.find('.account-status__pad').exists()).toBe(false)
    setClock(NOW + 2 * 60_000)
    await nextTick()
    expect(w.get('.account-status__detail').element.firstChild!.textContent).toBe('9m 后恢复')
    expect(w.get('.account-status__pad').text()).toBe('0')
    w.unmount()
  })

  describe('folds the line by its words, not its pad', () => {
    const widths = (scroll: number) => {
      const spies = [
        vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('account-status__detail') ? scroll : 0 }),
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('account-status__detail') ? 100 : 0 }),
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('account-status__pad') ? 8 : 0 })
      ]
      // No ResizeObserver: the cell measures its line on the next tick (sharedResize.watchWidth's fallback)
      vi.stubGlobal('ResizeObserver', undefined)
      return () => {
        spies.forEach((spy) => spy.mockRestore())
        vi.unstubAllGlobals()
      }
    }
    for (const [scroll, folded] of [[106, false], [109, true]] as const) {
      it(`a line ${scroll}px wide with its 8px pad in a 100px column ${folded ? 'folds' : 'stays'}`, async () => {
        const restore = widths(scroll)
        try {
          const w = cell({ rate_limit_reset_at: later(9) })
          await flushPromises()
          expect(w.get('.account-status__detail').classes('is-folded')).toBe(folded)
          w.unmount()
        } finally {
          restore()
        }
      })
    }
  })
})
