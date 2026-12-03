// Round 17 (owner: the usage pages get an RPM / TPM cell): a fifth, static cell after the speed readings, stacked as
// they are: RPM, then TPM, each "last 5 min · site-wide" with its figure in the plain ink; the chart's cursor, the range
// and the filters leave it alone.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import UsageInsightPaper from '../UsageInsightPaper.vue'
import KpiBand from '@/components/ui/KpiBand.vue'
import { compactHero } from '@/components/admin/insight/insightFormat'

vi.mock('@/api/admin/dashboard', () => ({ getUserBreakdown: vi.fn() }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), locale: ref('zh') })
}))

const today = '2026-12-03'
const base = () => ({
  stats: { total_requests: 96, total_input_tokens: 0, total_output_tokens: 300, total_cache_tokens: 0, total_cache_creation_tokens: 0, total_cache_read_tokens: 0, total_tokens: 4500, total_cost: 12, total_actual_cost: 10.5, total_account_cost: 4, average_duration_ms: 18_500, success: 89, rescued: 4, failed: 3, e2e_first_output_p50_ms: 1380, e2e_first_output_samples: 67, cache_ratio: 0.82 },
  statsPhase: 'loaded' as const,
  trend: [],
  yesterday: null,
  range: 'today' as const,
  span: { start: today, end: today },
  gran: 'hour' as const,
  now: Date.now(),
  rangeText: 'today',
  models: { requested: [], upstream: [], mapping: [] },
  modelsLoading: false,
  groups: [],
  endpoints: { inbound: [], upstream: [], path: [] },
  filters: {},
  metric: 'tokens' as const,
  modelSource: 'requested' as const,
  endpointSource: 'inbound' as const,
  mode: 'none' as const
})
const wrappers: VueWrapper[] = []
const mountPaper = (over: Record<string, unknown> = {}) => {
  const w = mount(UsageInsightPaper, { props: { ...base(), ...over } as never, attachTo: document.body, global: { stubs: { Teleport: true } } })
  wrappers.push(w)
  return w
}
afterEach(() => wrappers.splice(0).forEach((w) => w.unmount()))

describe('UsageInsightPaper RPM / TPM (round 17)', () => {
  it('adds a fifth, static cell after the speed readings: RPM in full, TPM short, both "last 5 min · site-wide"', () => {
    const w = mountPaper({ rates: { rpm: 412, tpm: 5_831_200 }, ratesPhase: 'loaded' })
    const band = w.getComponent(KpiBand)
    expect(band.props('cells').map((c: { id: string; role?: string }) => [c.id, c.role ?? 'tab'])).toEqual([
      ['requests', 'tab'], ['tokens', 'tab'], ['cost', 'tab'], ['stat', 'static'], ['rate', 'static']
    ])
    expect(band.props('columns')).toBe('repeat(3, minmax(0, 1fr)) repeat(2, minmax(0, 1.2fr))')
    const cell = w.get('[data-kpi="rate"]')
    expect(cell.findAll('.ux-stat').map((r) => [r.attributes('data-stat'), r.get('.kpi__name').text()])).toEqual([
      ['rpm', 'admin.insight.kpi.rpm'], ['tpm', 'admin.insight.kpi.tpm']
    ])
    expect(cell.findAll('.ux-stat__sub').map((s) => s.text())).toEqual(Array(2).fill('admin.insight.kpi.last5 · admin.insight.kpi.siteWide'))
    expect(w.get('[data-testid="usage-rpm"]').text()).toBe('412')
    expect(w.get('[data-testid="usage-tpm"]').text()).toBe('5.83M')
    expect(w.get('[data-testid="usage-tpm"] .u').text()).toBe('M')
    // the figures in the plain ink: no latency or metric colour class on them (colour stays an accent)
    for (const n of cell.findAll('.ux-stat__v .n')) expect(n.classes()).toEqual(['n'])
  })

  it('says loading before the first read and unknown after a failed one', () => {
    expect(mountPaper({ rates: null, ratesPhase: 'loading' }).get('[data-testid="usage-rpm"]').text()).toBe('admin.insight.usage.kpi.loading')
    const failed = mountPaper({ rates: null, ratesPhase: 'failed' })
    expect(failed.get('[data-testid="usage-rpm"]').text()).toBe('admin.insight.usage.kpi.unknown')
    expect(failed.get('[data-testid="usage-tpm"]').text()).toBe('admin.insight.usage.kpi.unknown')
  })

  it('lays the cell out as the speed cell: two rows; on a phone a row of its own above the tabs', () => {
    const src = readFileSync(resolve(__dirname, '../UsageInsightPaper.vue'), 'utf8')
    expect(src).toMatch(/\.ux \.kpi-band__cell\[data-kpi="rate"\] \{ display: grid; grid-template-rows: 1fr 1fr; padding: 0; \}/)
    expect(src).toMatch(/\[data-kpi="rate"\] \{\s*grid-column: 1 \/ -1; grid-row: 2;/)
    expect(src).toMatch(/\.ux \.ux-kpis > \[role="tab"\] \{ grid-row: 3; \}/)
  })
})

describe('compactHero (round 17)', () => {
  it('splits the short form into a hero figure and its unit, three significant digits', () => {
    expect(compactHero(5_831_200, 'tokens')).toEqual({ pre: '', num: '5.83', post: 'M' })
    expect(compactHero(84_312, 'tokens')).toEqual({ pre: '', num: '84.3', post: 'K' })
    expect(compactHero(412, 'tokens')).toEqual({ pre: '', num: '412', post: '' })
    expect(compactHero(1_234_567_890, 'tokens')).toEqual({ pre: '', num: '1.23', post: 'B' })
    expect(compactHero(null, 'tokens')).toEqual({ pre: '', num: '—', post: '', empty: true })
  })
})
