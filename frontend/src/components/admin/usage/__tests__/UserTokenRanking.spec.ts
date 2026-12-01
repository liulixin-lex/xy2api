import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

import UserTokenRanking from '../UserTokenRanking.vue'
import { applyAppStyles, contrast, MEASURED_PAPER, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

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
    }))

    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(2)

    await rows[0].trigger('click')
    expect(wrapper.emitted('select-user')![0]).toEqual([1, 'u1@test.com'])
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
    expect(getUserBreakdown).toHaveBeenLastCalledWith(expect.objectContaining({ user_id: 9 }))
  })
})

// Review 9 #9: the first three ranks in faint gold, silver and bronze (the site's medal tokens), the rest in the quiet
// ink. The real table with the app's compiled CSS and its own scoped CSS: the final colour of each rank cell.
describe('UserTokenRanking medals (review 9 #9)', () => {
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
      expect(contrast(got, MEASURED_PAPER[theme])).toBeGreaterThanOrEqual(4.5)
    }
    remove()
    wrapper.unmount()
    setTheme('light')
  })
})
