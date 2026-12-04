/**
 * Round 19 fix pass (A5, A7): the user ranking's refresh.
 * - A refresh asking what is already on the wire joins that read (one request, not a cancelled one and a new one); a
 *   different query still replaces it.
 * - A failed refresh of the rows on screen keeps them and says so in one quiet line in the bar (no new row, no layout
 *   jump); the next good answer takes the line away. A new query that fails shows no rows and no line.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import UserTokenRanking from '../UserTokenRanking.vue'

const getUserBreakdown = vi.fn()
vi.mock('@/api/admin/dashboard', () => ({
  getUserBreakdown: (...args: unknown[]) => getUserBreakdown(...args),
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const item = (id: number, tokens: number) => ({
  user_id: id, email: `u${id}@test.com`, requests: 1, input_tokens: tokens, output_tokens: 0, cache_tokens: 0,
  total_tokens: tokens, actual_cost: 0.5,
})
const mountRanking = () =>
  mount(UserTokenRanking, {
    props: { startDate: '2026-07-01', endDate: '2026-07-08', filters: {} },
    global: { stubs: { Select: true, LoadingSpinner: true } },
  })
const reloadOf = (wrapper: ReturnType<typeof mountRanking>) => () =>
  (wrapper.vm as unknown as { reload: () => Promise<void> }).reload()
const notice = (wrapper: ReturnType<typeof mountRanking>) => wrapper.find('[data-testid="utr-stale"]')

beforeEach(() => {
  getUserBreakdown.mockReset()
  getUserBreakdown.mockResolvedValue({ users: [item(1, 100), item(2, 50)] })
})

describe('UserTokenRanking · same-query refresh (A5)', () => {
  it('joins the read in flight when asked the same again; a new query replaces it', async () => {
    const wrapper = mountRanking()
    await flushPromises()
    const reload = reloadOf(wrapper)
    const signals: AbortSignal[] = []
    let answer!: (v: unknown) => void
    getUserBreakdown.mockImplementation((_p: unknown, options: { signal: AbortSignal }) => {
      signals.push(options.signal)
      return new Promise((res) => { answer = res })
    })
    void reload()
    void reload()
    await flushPromises()
    expect(signals).toHaveLength(1)
    expect(signals[0].aborted).toBe(false)
    answer({ users: [item(3, 300)] })
    await flushPromises()
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)

    void reload()
    await wrapper.setProps({ filters: { user_id: 9 } })
    await flushPromises()
    expect(signals).toHaveLength(3)
    expect(signals[1].aborted).toBe(true)
  })
})

describe('UserTokenRanking · failed refresh (A7)', () => {
  it('keeps the rows and shows one quiet line in the bar until a good answer comes', async () => {
    const wrapper = mountRanking()
    await flushPromises()
    const reload = reloadOf(wrapper)
    expect(notice(wrapper).exists()).toBe(false)

    getUserBreakdown.mockRejectedValueOnce(new Error('down'))
    await reload()
    await flushPromises()
    expect(wrapper.findAll('tbody tr')).toHaveLength(2)
    const line = notice(wrapper)
    expect(line.exists()).toBe(true)
    expect(line.text()).toBe('admin.insight.staleNote')
    // In the bar beside the count, not a row of the table: the rows below do not move.
    expect(line.element.parentElement?.classList.contains('utr__bar')).toBe(true)

    await reload()
    await flushPromises()
    expect(notice(wrapper).exists()).toBe(false)
  })

  it('shows no line for a new query that fails (no rows to vouch for)', async () => {
    const wrapper = mountRanking()
    await flushPromises()
    getUserBreakdown.mockRejectedValue(new Error('down'))
    await wrapper.setProps({ filters: { user_id: 9 } })
    await flushPromises()
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('admin.dashboard.noDataAvailable')
    expect(notice(wrapper).exists()).toBe(false)
  })
})
