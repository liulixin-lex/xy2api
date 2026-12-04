/**
 * Round 19 fix pass (A7): a failed refresh keeps the distribution's last rows (approved: stale while revalidate) and the
 * panel says so in one quiet line on its head row, so the old figures never pass for current ones. A new query's
 * failure (no rows) keeps the empty panel's own failure text.
 */
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}:${JSON.stringify(p)}` : key), locale: ref('zh') })
}))

import UserUsageInsight from '../UserUsageInsight.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'

const model = (name: string, tokens: number) => ({
  model: name, requests: 10, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: tokens, cost: 1, actual_cost: 1
})
const groups = [{ group_id: 3, group_name: 'GPT team', requests: 1, total_tokens: 1, cost: 1, actual_cost: 1 }]

function mountInsight(over: Record<string, unknown> = {}) {
  return mount(UserUsageInsight, {
    props: {
      stats: null, trend: [], yesterday: null, range: 'today', span: { start: '2026-11-29', end: '2026-11-29' }, gran: 'hour',
      now: Date.now(), rangeText: '今天', models: [model('gpt-6-astra', 670_000)], modelsLoading: false,
      groups: groups as never, endpoints: [], filters: {}, metric: 'tokens', mode: 'none', ...over
    } as never
  })
}
const pickDist = async (w: ReturnType<typeof mountInsight>, dist: string) => {
  w.findAllComponents(UiSegmented).find((c) => c.attributes('data-testid') === 'uu-dist')!.vm.$emit('update:modelValue', dist)
  await nextTick()
}

describe('UserUsageInsight · a failed refresh of the distribution', () => {
  it('keeps the group rows and says they are the last loaded ones', async () => {
    const w = mountInsight({ groupsFailed: true })
    await pickDist(w, 'group')
    expect(w.find('[data-testid="uu-dist-stale"]').text()).toBe('admin.insight.staleNote')
    expect(w.find('[data-testid="uu-dist-failed"]').exists()).toBe(false)
    expect(w.text()).toContain('GPT team')
  })

  it('does the same for the models, and says nothing while the reads are fine', async () => {
    const w = mountInsight({ modelsFailed: true })
    expect(w.find('[data-testid="uu-dist-stale"]').exists()).toBe(true)
    await w.setProps({ modelsFailed: false })
    expect(w.find('[data-testid="uu-dist-stale"]').exists()).toBe(false)
    await pickDist(w, 'group')
    expect(w.find('[data-testid="uu-dist-stale"]').exists()).toBe(false)
  })

  it('leaves a failed new query (no rows) to the empty panel\'s own text', async () => {
    const w = mountInsight({ groups: [], groupsFailed: true })
    await pickDist(w, 'group')
    expect(w.find('[data-testid="uu-dist-failed"]').exists()).toBe(true)
    expect(w.find('[data-testid="uu-dist-stale"]').exists()).toBe(false)
  })
})
