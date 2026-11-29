import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ops = vi.hoisted(() => ({ getConcurrencyStats: vi.fn(), getAccountAvailabilityStats: vi.fn(), getUserConcurrencyStats: vi.fn() }))
vi.mock('@/api/admin/ops', () => ({ opsAPI: ops }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

import OpsConcurrencyCard from '../OpsConcurrencyCard.vue'

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const conc = (platform: string, inUse: number) => ({
  enabled: true,
  platform: { [platform]: { platform, current_in_use: inUse, max_capacity: 10, load_percentage: inUse * 10, waiting_in_queue: 0 } },
  group: {},
  account: {}
})
const avail = { enabled: true, platform: {}, group: {}, account: {} }

/* Review item 20 (ops concurrency): only the newest read commits, so an answer for the old filter cannot land late. */
describe('ops concurrency card', () => {
  beforeEach(() => Object.values(ops).forEach((f) => f.mockReset()))

  it('keeps the newest refresh\'s figures when the previous one answers last', async () => {
    const waits: Array<ReturnType<typeof deferred<unknown>>> = []
    ops.getConcurrencyStats.mockImplementation(() => {
      const d = deferred<unknown>()
      waits.push(d)
      return d.promise
    })
    ops.getAccountAvailabilityStats.mockResolvedValue(avail)
    const w = mount(OpsConcurrencyCard, { props: { refreshToken: 0, platformFilter: '', groupIdFilter: null }, global: { stubs: { teleport: true } } })
    await w.setProps({ refreshToken: 1 }) // A
    await w.setProps({ refreshToken: 2 }) // B, while A is still out
    expect(ops.getConcurrencyStats).toHaveBeenCalledTimes(2)
    waits[1]!.resolve(conc('anthropic', 3))
    await flushPromises()
    waits[0]!.resolve(conc('openai', 9))
    await flushPromises()
    expect(w.find('[data-od-id="ops-concurrency-platform-anthropic"]').exists()).toBe(true)
    expect(w.find('[data-od-id="ops-concurrency-platform-openai"]').exists()).toBe(false)
  })
})
