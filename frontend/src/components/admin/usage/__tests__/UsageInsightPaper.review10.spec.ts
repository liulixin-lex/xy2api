// Round 10 (T4): the usage band's figures by meaning (cache violet, output green) with the app's real CSS, and no range
// word repeated in every cell at rest (the bar's range control says it; a chart reading still names its bucket).
// Round 14 (the owner: 「原版的字体颜色比较淡，你的版本过深，对比度和饱和度过高」): the metric words are upstream's -600 step, light
// (3.3:1 or more on the paper, at most ≈ 5:1); in dark the glowing inks keep 7:1 or more.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
import UsageInsightPaper from '../UsageInsightPaper.vue'
import { applyAppStyles, contrast, MEASURED_PAPER, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

const api = vi.hoisted(() => ({ getUserBreakdown: vi.fn() }))
vi.mock('@/api/admin/dashboard', () => ({ getUserBreakdown: api.getUserBreakdown }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), locale: ref('zh') })
}))

const today = (() => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
})()
const model = (name: string, tokens: number) => ({ model: name, requests: 10, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: tokens, cost: 1, actual_cost: 1, account_cost: 0.5 })
const base = () => ({
  stats: { total_requests: 1200, total_input_tokens: 0, total_output_tokens: 300, total_cache_tokens: 0, total_cache_creation_tokens: 0, total_cache_read_tokens: 0, total_tokens: 4500, total_cost: 12, total_actual_cost: 10.5, total_account_cost: 4, average_duration_ms: 2400, success: 1100, rescued: 60, failed: 40, e2e_first_output_p50_ms: 850, e2e_first_output_samples: 900, cache_ratio: 0.42 },
  statsPhase: 'loaded' as const,
  trend: [{ date: `${today} 00:00`, requests: 5, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: 2, cost: 1, actual_cost: 1 }],
  yesterday: null,
  range: 'today' as const,
  span: { start: today, end: today },
  gran: 'hour' as const,
  now: Date.now(),
  rangeText: 'today',
  models: { requested: [model('claude-a', 300), model('gpt-b', 100)], upstream: [model('up-x', 50)], mapping: [] },
  modelsLoading: false,
  groups: [{ group_id: 3, group_name: 'Main', requests: 5, total_tokens: 90, cost: 1, actual_cost: 1 }, { group_id: 0, group_name: '', requests: 1, total_tokens: 10, cost: 0, actual_cost: 0 }],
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
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  api.getUserBreakdown.mockReset()
})

const token = (name: string) => parseColor(getComputedStyle(document.documentElement).getPropertyValue(name))

describe('UsageInsightPaper, round 10', () => {
  it('names no range in the KPI cells at rest', () => {
    const w = mountPaper()
    for (const id of ['requests', 'tokens', 'cost']) expect(w.get(`[data-kpi="${id}"] .kpi__at`).text()).toBe('')
    expect(w.text()).not.toContain('admin.insight.usage.kpi.today')
  })

  // Round 17 (「方案二」): dark's words one notch calmer (L −.06, chroma ×.68; the token green ×.70). Review: measured on
  // the selected cell's own opaque paper (#111722) as well as the old measured backdrop — the cache blue is 6.22:1
  // there — so the dark floor is 6:1 (round 14 asked 7:1, round 16 6.5:1 on the darker backdrop only)
  it.each<Theme>(['light', 'dark'])('%s: cache read in the cache colour, output in the token colour, both readable on the paper (round 14: 3.3:1 light; round 17: 6:1 dark on the cell\'s own paper)', async (theme) => {
    setTheme(theme)
    const w = mountPaper({ metric: 'tokens' })
    const remove = await applyAppStyles({ files: ['components/admin/usage/usage.css'] })
    const cache = textColor(w.get('[data-kpi="tokens"] b[data-c="cache"]').element)
    const out = textColor(w.get('[data-kpi="tokens"] b[data-c="token"]').element)
    expect(sameColor(cache, token('--m-cache-ink'))).toBe(true)
    expect(sameColor(out, token('--m-token-ink'))).toBe(true)
    const cellPaper: typeof MEASURED_PAPER.dark = [17, 23, 34, 1]
    for (const c of [cache, out]) {
      expect(contrast(c, MEASURED_PAPER[theme])).toBeGreaterThanOrEqual(theme === 'light' ? 3.3 : 6)
      if (theme === 'dark') expect(contrast(c, cellPaper)).toBeGreaterThanOrEqual(6)
      if (theme === 'light') expect(contrast(c, MEASURED_PAPER[theme])).toBeLessThanOrEqual(5.2)
    }
    remove()
    setTheme('light')
  })
})
