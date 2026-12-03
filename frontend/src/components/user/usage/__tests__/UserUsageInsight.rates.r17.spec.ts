// Round 17 (owner: the usage pages get an RPM / TPM cell): the user's own last five minutes, stacked like the admin
// page's speed cell, after the average duration; the band's figures neutral, the range and the cursor leave them alone.
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}:${JSON.stringify(p)}` : key), locale: ref('zh') })
}))

import UserUsageInsight from '../UserUsageInsight.vue'
import KpiBand from '@/components/ui/KpiBand.vue'

const stats = {
  total_requests: 352, total_input_tokens: 2_000_000, total_output_tokens: 452_000, total_cache_tokens: 0, total_cache_read_tokens: 0,
  total_cache_creation_tokens: 10_800, total_tokens: 2_568_000, total_cost: 3.89, total_actual_cost: 3.89, average_duration_ms: 10_800, endpoints: []
}
function mountInsight(extra: Record<string, unknown> = {}) {
  return mount(UserUsageInsight, {
    props: {
      stats: stats as never, trend: [], yesterday: null, range: 'today', span: { start: '2026-11-29', end: '2026-11-29' }, gran: 'hour',
      now: Date.now(), rangeText: '今天', models: [], modelsLoading: false, groups: [], endpoints: [], filters: {}, metric: 'tokens', mode: 'none',
      ...extra
    }
  })
}

describe('UserUsageInsight RPM / TPM (round 17)', () => {
  it('adds the cell after the average duration, RPM in full and TPM short, "last 5 min" under each', () => {
    const w = mountInsight({ rates: { rpm: 412, tpm: 5_831_200 }, ratesPhase: 'loaded' })
    const band = w.getComponent(KpiBand)
    expect(band.props('cells').map((c: { id: string }) => c.id)).toEqual(['requests', 'tokens', 'cost', 'dur', 'rate'])
    expect(band.props('columns')).toBe('repeat(3, minmax(0, 1fr)) repeat(2, minmax(0, 1.2fr))')
    const cell = w.get('[data-kpi="rate"]')
    expect(cell.findAll('.ux-stat').map((r) => r.attributes('data-stat'))).toEqual(['rpm', 'tpm'])
    expect(w.get('[data-testid="uu-rpm"]').text()).toBe('412')
    expect(w.get('[data-testid="uu-tpm"]').text()).toBe('5.83M')
    expect(cell.findAll('.ux-stat__sub').map((s) => s.text())).toEqual(['admin.insight.kpi.last5', 'admin.insight.kpi.last5'])
    // no "site-wide" on the user's own figures, and no colour of their own (plain ink)
    expect(cell.text()).not.toContain('siteWide')
    expect(cell.findAll('.ux-stat__v .n').every((n) => n.classes().length === 1)).toBe(true)
  })

  it('says loading, then unknown when the read failed', () => {
    expect(mountInsight({ rates: null, ratesPhase: 'loading' }).get('[data-testid="uu-rpm"]').text()).toBe('admin.insight.usage.kpi.loading')
    expect(mountInsight({ rates: null, ratesPhase: 'failed' }).get('[data-testid="uu-tpm"]').text()).toBe('admin.insight.usage.kpi.unknown')
  })
})
