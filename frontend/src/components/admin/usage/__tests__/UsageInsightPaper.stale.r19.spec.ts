/**
 * Round 19 fix pass (A7): a failed refresh keeps the distribution's last rows (approved: stale while revalidate) and the
 * panel says so in one quiet line in its head's free space; a new query's failure (no rows) keeps the empty panel's own
 * failure text.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'

vi.mock('@/api/admin/dashboard', () => ({ getUserBreakdown: vi.fn() }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), locale: ref('zh') })
}))

import UsageInsightPaper from '../UsageInsightPaper.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'

const model = (name: string, tokens: number) => ({ model: name, requests: 10, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: tokens, cost: 1, actual_cost: 1 })
const groups = [{ group_id: 3, group_name: 'GPT team', requests: 1, total_tokens: 1, cost: 1, actual_cost: 1 }]

const wrappers: VueWrapper[] = []
const mountPaper = (over: Record<string, unknown> = {}) => {
  const w = mount(UsageInsightPaper, {
    props: {
      stats: null, statsPhase: 'loaded', trend: [], yesterday: null, range: 'today', span: { start: '2026-12-03', end: '2026-12-03' },
      gran: 'hour', now: Date.now(), rangeText: 'today', filters: {}, metric: 'tokens', mode: 'none', modelSource: 'requested',
      endpointSource: 'inbound', modelsLoading: false, models: { requested: [model('claude-a', 300)], upstream: [], mapping: [] },
      groups, endpoints: { inbound: [], upstream: [], path: [] }, ...over
    } as never,
    global: { stubs: { Teleport: true } }
  })
  wrappers.push(w)
  return w
}
const pickDist = async (w: VueWrapper, dist: string) => {
  w.findAllComponents(UiSegmented).find((c) => (c.props('options') as Array<{ value: string }>).some((o) => o.value === 'group'))!.vm.$emit('update:modelValue', dist)
  await nextTick()
}
afterEach(() => wrappers.splice(0).forEach((w) => w.unmount()))

describe('UsageInsightPaper · a failed refresh of the distribution', () => {
  it('keeps the group rows and says they are the last loaded ones', async () => {
    const w = mountPaper({ groupsFailed: true })
    await pickDist(w, 'group')
    expect(w.get('[data-testid="usage-dist-stale"]').text()).toBe('admin.insight.staleNote')
    expect(w.find('[data-testid="usage-dist-failed"]').exists()).toBe(false)
    expect(w.text()).toContain('GPT team')
  })

  it('does the same for the model source on screen, and says nothing while the reads are fine', async () => {
    const w = mountPaper({ modelsFailed: true })
    expect(w.find('[data-testid="usage-dist-stale"]').exists()).toBe(true)
    await w.setProps({ modelsFailed: false })
    expect(w.find('[data-testid="usage-dist-stale"]').exists()).toBe(false)
  })

  it('leaves a failed new query (no rows) to the empty panel\'s own text', async () => {
    const w = mountPaper({ groups: [], groupsFailed: true })
    await pickDist(w, 'group')
    expect(w.find('[data-testid="usage-dist-failed"]').exists()).toBe(true)
    expect(w.find('[data-testid="usage-dist-stale"]').exists()).toBe(false)
  })
})
