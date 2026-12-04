import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

import UserTokenRanking from '../UserTokenRanking.vue'
import { applyAppStyles, contrast, MEASURED_PAPER, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'
// Round 19: the page's reads pass { signal } (aborted when a newer read or leaving the page replaces them); call
// assertions expect it as the last argument.

const getUserBreakdown = vi.fn()

vi.mock('@/api/admin/dashboard', () => ({
  getUserBreakdown: (...args: unknown[]) => getUserBreakdown(...args),
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key,
    }),
  }
})

const item = (id: number, tokens: number) => ({
  user_id: id,
  email: `u${id}@test.com`,
  requests: 1,
  input_tokens: tokens,
  output_tokens: 0,
  cache_tokens: 0,
  total_tokens: tokens,
  actual_cost: 0.5,
})

const mountRanking = (props: Record<string, unknown> = {}) =>
  mount(UserTokenRanking, {
    props: {
      startDate: '2026-07-01',
      endDate: '2026-07-08',
      filters: {},
      ...props,
    },
    global: { stubs: { Select: true, LoadingSpinner: true } },
  })

describe('UserTokenRanking', () => {
  beforeEach(() => {
    getUserBreakdown.mockReset()
    getUserBreakdown.mockResolvedValue({ users: [item(1, 100), item(2, 50)] })
  })

  it('loads on mount with shared filters and emits select-user with id + email on row click', async () => {
    const wrapper = mountRanking({ filters: { group_id: 3 }, model: 'claude-fable-5' })
    await flushPromises()

    expect(getUserBreakdown).toHaveBeenCalledWith(expect.objectContaining({
      group_id: 3,
      model: 'claude-fable-5',
      start_date: '2026-07-01',
      end_date: '2026-07-08',
      sort_by: 'total_tokens',
      limit: 50,
    }), expect.objectContaining({ signal: expect.any(AbortSignal) }))

    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(2)

    await rows[0].trigger('click')
    expect(wrapper.emitted('select-user')![0]).toEqual([1, 'u1@test.com'])
  })

  // Round 18 (G1/G3/G7): the e-mail and the id a column each (no "User #ID #ID"), the rank right-aligned, and every
  // sortable header keeps its arrow's slot (only its opacity changes), so a new sort moves no figure's edge.
  it('writes the e-mail and the id apart, the id once when the e-mail is missing', async () => {
    getUserBreakdown.mockResolvedValue({ users: [item(1, 100), { ...item(2, 50), email: '' }] })
    const wrapper = mountRanking()
    await flushPromises()
    const heads = wrapper.findAll('thead th').map((th) => th.text())
    expect(heads.slice(0, 3)).toEqual(['admin.usage.cols.rank', 'admin.usage.cols.email', 'admin.usage.cols.userId'])
    const [first, second] = wrapper.findAll('tbody tr')
    expect(first.get('[data-testid="ranking-email"]').text()).toBe('u1@test.com')
    expect(first.get('[data-testid="ranking-user-id"]').text()).toBe('1')
    expect(second.get('[data-testid="ranking-email"]').text()).toBe('—')
    expect(second.text().match(/2/g)?.length).toBeLessThanOrEqual(2) // the id once, the rank "02"
    expect(second.text()).not.toContain('User #')
    expect(wrapper.get('thead th').classes()).toContain('is-num')
    expect(first.get('td').classes()).toContain('is-num')
  })

  it('keeps the arrow slot in every sortable header and only shows the sorted one', async () => {
    const wrapper = mountRanking()
    await flushPromises()
    const arrows = () => wrapper.findAll('thead th.is-sort').map((th) => [th.find('.utr__arrow').exists(), th.classes().includes('is-on')])
    expect(arrows().every(([slot]) => slot)).toBe(true)
    expect(arrows().filter(([, on]) => on)).toHaveLength(1)
    const before = wrapper.findAll('thead th.is-sort').map((th) => th.text())
    await wrapper.get('[data-testid="ranking-sort-requests"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('thead th.is-sort').map((th) => th.text())).toEqual(before)
    expect(wrapper.get('[data-testid="ranking-sort-requests"]').classes()).toContain('is-on')
    expect(getUserBreakdown).toHaveBeenLastCalledWith(expect.objectContaining({ sort_by: 'requests' }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })

  it('opens a row from the keyboard too: rows take focus and Enter selects the user', async () => {
    const wrapper = mountRanking()
    await flushPromises()
    const row = wrapper.findAll('tbody tr')[1]
    expect(row.attributes('tabindex')).toBe('0')
    await row.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select-user')![0]).toEqual([2, 'u2@test.com'])
  })

  it('reloads when shared filters change', async () => {
    const wrapper = mountRanking()
    await flushPromises()
    expect(getUserBreakdown).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ filters: { user_id: 9 } })
    await flushPromises()

    expect(getUserBreakdown).toHaveBeenCalledTimes(2)
    expect(getUserBreakdown).toHaveBeenLastCalledWith(expect.objectContaining({ user_id: 9 }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })

  // Round 19 (R8, R10): stale-while-revalidate.
  it('keeps its rows through a refresh of the same query, with no spinner, and when that refresh fails', async () => {
    const wrapper = mountRanking()
    await flushPromises()
    const reload = () => (wrapper.vm as unknown as { reload: () => Promise<void> }).reload()
    let answer!: (v: unknown) => void
    getUserBreakdown.mockReturnValueOnce(new Promise((res) => { answer = res }))
    void reload()
    await flushPromises()
    expect(wrapper.findComponent({ name: 'LoadingSpinner' }).exists()).toBe(false)
    expect(wrapper.findAll('tbody tr').length).toBe(2)
    answer({ users: [item(1, 100), item(2, 50)] })
    await flushPromises()

    getUserBreakdown.mockRejectedValueOnce(new Error('down'))
    await reload()
    await flushPromises()
    expect(wrapper.findAll('tbody tr').length).toBe(2)
  })

  it('shows the spinner for a new query, clears the rows when it fails, and aborts the read it replaced', async () => {
    const wrapper = mountRanking()
    await flushPromises()
    const signals: AbortSignal[] = []
    getUserBreakdown.mockImplementation((_p: unknown, options: { signal: AbortSignal }) => {
      signals.push(options.signal)
      return new Promise(() => {})
    })
    await wrapper.setProps({ filters: { user_id: 9 } })
    await flushPromises()
    expect(wrapper.findComponent({ name: 'LoadingSpinner' }).exists()).toBe(true)
    await wrapper.setProps({ filters: { user_id: 10 } })
    await flushPromises()
    expect(signals[0].aborted).toBe(true)

    getUserBreakdown.mockReset().mockRejectedValue(new Error('down'))
    await wrapper.setProps({ filters: { user_id: 11 } })
    await flushPromises()
    expect(signals[1].aborted).toBe(true)
    expect(wrapper.text()).toContain('admin.dashboard.noDataAvailable')
  })
})

// Review 9 #9: the first three ranks in faint gold, silver and bronze (the site's medal tokens), the rest in the quiet
// ink. The real table with the app's compiled CSS and its own scoped CSS: the final colour of each rank cell.
// Round 14 (the owner: 「黄色就黄色……不要土黄色」; 「原版的字体颜色比较淡，你的版本过深」): yellow is back, so the first rank is a
// clear gold again (--medal-1: var(--warn-ink)), not round 11's mint; the medals are upstream's -600 step, light words that
// read 3.3:1 or more on the paper in light (the gold ≈ 3.6), 7:1 or more in dark. Round 15: the light gold is the warning's
// amber-gold word (#bb7a00, H 72), no longer an olive gold.
/** An sRGB colour's OKLCH chroma and hue. */
const lch = ([r, g, b]: number[]) => {
  const lin = (c: number) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }
  const [R, G, B] = [r, g, b].map(lin)
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, Bk = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { C: Math.hypot(A, Bk), H: ((Math.atan2(Bk, A) * 180) / Math.PI + 360) % 360 }
}
describe('UserTokenRanking medals (review 9 #9, round 15)', () => {
  it.each<Theme>(['light', 'dark'])('%s: the first three ranks read in the medal colours, the fourth in the quiet ink', async (theme) => {
    getUserBreakdown.mockReset().mockResolvedValue({ users: [item(1, 400), item(2, 300), item(3, 200), item(4, 100)] })
    setTheme(theme)
    const wrapper = mount(UserTokenRanking, {
      props: { startDate: '2026-07-01', endDate: '2026-07-08', filters: {} },
      global: { stubs: { Select: true, LoadingSpinner: true } },
      attachTo: document.body,
    })
    await flushPromises()
    const remove = await applyAppStyles({ sfc: [['components/admin/usage/UserTokenRanking.vue', UserTokenRanking]] })
    const root = getComputedStyle(document.documentElement)
    const cells = wrapper.findAll('td.utr__rk').map((td) => td.element)
    expect(cells.map((td) => td.getAttribute('data-rank'))).toEqual(['1', '2', '3', null])
    const colours = cells.map((td) => textColor(td))
    // Round 13: a table body reads the ink tiers (styles/inkTiers.css): its --ink-3 is the time-and-id tier
    const quiet = parseColor(getComputedStyle(cells[3]).getPropertyValue('--ink-3'))
    expect(sameColor(quiet, parseColor(root.getPropertyValue(theme === 'light' ? '--tx-3' : '--ink-3')))).toBe(true)
    expect(sameColor(colours[3], quiet)).toBe(true)
    for (const rank of [1, 2, 3]) {
      const got = colours[rank - 1]
      expect(sameColor(got, quiet), `rank ${rank} is the quiet ink`).toBe(false)
      expect(sameColor(got, parseColor(root.getPropertyValue(`--medal-${rank}`))), `rank ${rank}`).toBe(true)
      expect(contrast(got, MEASURED_PAPER[theme]), `rank ${rank}`).toBeGreaterThanOrEqual(theme === 'light' ? 3.3 : 7)
    }
    // gold, silver, bronze: the gold the warning's word — in light an amber-gold (round 15: H 68–80, chroma .1 or more; it
    // was an olive gold at H 80, which read earthy), in dark a light gold (H 74–95): not ochre, not mint; the silver a cool
    // grey, the bronze an orange-brown apart from the gold
    const [gold, silver, bronze] = colours.slice(0, 3).map(lch)
    expect(sameColor(colours[0], parseColor(root.getPropertyValue('--warn-ink'))), 'the gold is the warning gold').toBe(true)
    expect(gold.H).toBeGreaterThanOrEqual(theme === 'light' ? 68 : 74)
    expect(gold.H).toBeLessThanOrEqual(theme === 'light' ? 80 : 95)
    expect(gold.C).toBeGreaterThanOrEqual(0.1)
    expect(silver.C).toBeLessThan(0.03)
    expect(gold.H - bronze.H).toBeGreaterThanOrEqual(20)
    remove()
    wrapper.unmount()
    setTheme('light')
  })
})

// Round 17: the usage page's "last 24 hours" is a rolling window; the ranking asks for it at each load, not the dates.
describe('UserTokenRanking · rolling 24 hours', () => {
  beforeEach(() => {
    getUserBreakdown.mockReset()
    getUserBreakdown.mockResolvedValue({ users: [item(1, 100)] })
  })

  it('sends start_time / end_time instead of the dates, computed at each load', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 2, 15, 0) })
    try {
      const wrapper = mountRanking({ startDate: '2026-12-02', endDate: '2026-12-03', rolling: true, filters: { group_id: 3 } })
      await flushPromises()
      const first = getUserBreakdown.mock.calls.at(-1)![0]
      expect(first).toMatchObject({ group_id: 3, start_time: '2026-12-02T02:15:00.000Z', end_time: '2026-12-03T02:15:00.000Z' })
      expect(first.start_date).toBeUndefined()
      expect(first.end_date).toBeUndefined()

      vi.setSystemTime(Date.UTC(2026, 11, 3, 2, 45, 0))
      ;(wrapper.vm as unknown as { reload: () => void }).reload()
      await flushPromises()
      expect(getUserBreakdown.mock.calls.at(-1)![0]).toMatchObject({ start_time: '2026-12-02T02:45:00.000Z', end_time: '2026-12-03T02:45:00.000Z' })

      // Leaving the rolling range reloads on the dates.
      await wrapper.setProps({ rolling: false, startDate: '2026-11-27', endDate: '2026-12-03' })
      await flushPromises()
      const dated = getUserBreakdown.mock.calls.at(-1)![0]
      expect(dated).toMatchObject({ start_date: '2026-11-27', end_date: '2026-12-03' })
      expect(dated.start_time).toBeUndefined()
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
