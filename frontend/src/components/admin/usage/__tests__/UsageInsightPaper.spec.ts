import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
import UsageInsightPaper from '../UsageInsightPaper.vue'
import { AreaChart } from '@/components/viz'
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

describe('UsageInsightPaper', () => {
  it('writes the KPIs from usage/stats: requests with the 1–3 results, the static readings with the P50 sample count', () => {
    const w = mountPaper()
    expect(w.get('[data-kpi="requests"] .kpi__val').text()).toContain('1,200')
    expect(w.get('[data-kpi="cost"] .kpi__val').text()).toContain('10.50')
    expect(w.findAll('[data-kpi="requests"] .ux-res')).toHaveLength(3)
    expect(w.get('[data-testid="usage-avg-dur"]').text()).toBe('2.40s')
    expect(w.get('[data-testid="usage-p50"]').text()).toBe('850ms')
    expect(w.get('[data-stat="p50"]').text()).toContain('900')
  })

  // Round 9: the speed readings take the list's latency inks (fast green … red; round 13: tokens, styles/inkTiers.css), the account cost the list's "A $" orange.
  it('inks the average duration and the P50 by speed tier, and the account cost in the list\'s orange', () => {
    const w = mountPaper()
    expect(w.get('[data-testid="usage-avg-dur"] .n').classes()).toEqual(expect.arrayContaining(['text-(--lat-good)']))
    expect(w.get('[data-testid="usage-p50"] .n').classes()).toContain('text-(--lat-good)')
    const slow = mountPaper({ stats: { ...base().stats, average_duration_ms: 200_000, e2e_first_output_p50_ms: 12_000 } })
    expect(slow.get('[data-testid="usage-avg-dur"] .n').classes()).toContain('text-(--lat-slow)')
    expect(slow.get('[data-testid="usage-p50"] .n').classes()).toContain('text-(--lat-warn)')
    const cost = mountPaper({ metric: 'cost' })
    expect(cost.get('[data-testid="usage-kpi-account-cost"]').classes()).toContain('amt-account')
  })

  // Review 9 #7: the KPI's account cost, with the app's CSS: the list's account-charge colour. Round 14 (the owner:
  // 「原版的字体颜色比较淡，你的版本过深」): that colour is the cost orange's -600 step (--amt-account: var(--m-cost-ink)), ≈ 4:1 on
  // the light paper — 3.3:1 or more and at most ≈ 5:1; in dark 7:1 or more. Round 17 (「方案二」): dark's cost orange one notch
  // calmer (L .695, chroma .105): 6.5:1 or more (6.8)
  it.each<Theme>(['light', 'dark'])('%s: the account cost reads in the account-charge colour, readable on the paper (round 14: 3.3:1 light; round 17: 6.5:1 dark)', async (theme) => {
    setTheme(theme)
    const w = mountPaper({ metric: 'cost' })
    const remove = await applyAppStyles({ files: ['components/admin/dashboard/dashboard.css'] })
    const got = textColor(w.get('[data-testid="usage-kpi-account-cost"]').element)
    expect(sameColor(got, parseColor(getComputedStyle(document.documentElement).getPropertyValue('--amt-account')))).toBe(true)
    expect(sameColor(got, parseColor(getComputedStyle(document.documentElement).getPropertyValue('--m-cost-ink'))), 'the cost orange').toBe(true)
    expect(contrast(got, MEASURED_PAPER[theme])).toBeGreaterThanOrEqual(theme === 'light' ? 3.3 : 6.5)
    if (theme === 'light') expect(contrast(got, MEASURED_PAPER[theme])).toBeLessThanOrEqual(5.2)
    remove()
    setTheme('light')
  })

  it('says the P50 is loading or unknown while the stats are not this filter\'s', () => {
    expect(mountPaper({ statsPhase: 'loading' }).get('[data-testid="usage-p50"]').text()).toBe('admin.insight.usage.kpi.loading')
    expect(mountPaper({ statsPhase: 'failed' }).get('[data-testid="usage-p50"]').text()).toBe('admin.insight.usage.kpi.unknown')
  })

  it('says the average is loading before the first stats answer, and keeps an earlier answer meanwhile', () => {
    expect(mountPaper({ stats: null, statsPhase: 'loading' }).get('[data-testid="usage-avg-dur"]').text()).toBe('admin.insight.usage.kpi.loading')
    expect(mountPaper({ statsPhase: 'loading' }).get('[data-testid="usage-avg-dur"]').text()).toBe('2.40s')
  })

  it('folds the trend under a result filter and says what it leaves out', () => {
    const w = mountPaper({ filters: { result: 3 } })
    expect(w.get('[data-testid="usage-trend-caveat"]').text()).toContain('admin.insight.usage.trend.result')
    expect(w.find('.ux-trend').classes()).toContain('is-trend-off')
  })

  it('filters the table by a requested model (again clears it) and by a group; the ungrouped row is inert', async () => {
    const w = mountPaper()
    await w.get('.mrow[data-id="claude-a"]').trigger('click')
    expect(w.emitted('filter')?.[0]).toEqual([{ model: 'claude-a' }])
    const w2 = mountPaper({ filters: { model: 'claude-a' } })
    expect(w2.get('.mrow[data-id="claude-a"]').classes()).toContain('is-on')
    await w2.get('.mrow[data-id="claude-a"]').trigger('click')
    expect(w2.emitted('filter')?.[0]).toEqual([{ model: undefined }])
    await w.get('.ux-dist .seg__opt[data-value="group"]').trigger('click')
    await w.get('.mrow[data-id="3"]').trigger('click')
    expect(w.emitted('filter')?.[1]).toEqual([{ group_id: 3 }])
    expect(w.get('.mrow[data-id="0"]').element.tagName).toBe('DIV')
  })

  it('opens the users behind an upstream model in the drawer, by the metric\'s sort and with the page filters', async () => {
    api.getUserBreakdown.mockResolvedValue({ users: [{ user_id: 7, email: 'u@example.com', requests: 3, input_tokens: 0, output_tokens: 0, cache_tokens: 0, total_tokens: 40, cost: 1, actual_cost: 1, account_cost: 0 }] })
    const w = mountPaper({ modelSource: 'upstream', filters: { user_id: 7 } })
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenCalledWith(expect.objectContaining({ model: 'up-x', model_source: 'upstream', sort_by: 'total_tokens', limit: 50, user_id: 7, start_date: today }))
    expect(document.body.textContent).toContain('u@example.com')
    expect(w.emitted('filter')).toBeUndefined()
  })

  const user = (id: number, tokens: number) => ({ user_id: id, email: `u${id}@example.com`, requests: 3, input_tokens: 0, output_tokens: 0, cache_tokens: 0, total_tokens: tokens, cost: 1, actual_cost: 1, account_cost: 0.25 })

  // Review item 9: a row that filters keeps filtering, and its users open from a button of its own.
  it('opens the users behind a requested model and a group from their own button, with account cost, while a press still filters', async () => {
    api.getUserBreakdown.mockResolvedValue({ users: [user(7, 40)] })
    const w = mountPaper({ metric: 'cost' })
    const aux = w.get('.mrow__aux[data-id="claude-a"]')
    expect(aux.attributes('aria-label')).toContain('admin.insight.usage.dist.openContrib')
    await aux.trigger('click')
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'claude-a', model_source: 'requested', sort_by: 'actual_cost' }))
    expect(w.emitted('filter')).toBeUndefined()
    expect(document.querySelector('[data-testid="contrib-account-cost"]')!.textContent).toContain('0.50')
    // Round 18 (G1): the users' account cost is a column of its own under its label (the requests, Token and charged
    // beside it), not a part of a mixed second line.
    const list = document.querySelector('[data-testid="contrib-users"]')!
    const head = Array.from(list.querySelectorAll('.d-rank__head > .d-rank__c')).map((el) => el.textContent)
    expect(head).toEqual(['admin.insight.dash.drawer.requests', 'admin.insight.dash.drawer.tokens', 'admin.insight.dash.drawer.actual', 'admin.insight.usage.kpi.accountCost'])
    const cells = Array.from(list.querySelectorAll('.d-rank__row .d-rank__c')).map((el) => el.textContent)
    expect(cells[3]).toBe('$0.25')
    expect(list.querySelector('.d-rank__meta')).toBeNull()
    // The row's other figures, the account cost among them, are its tip, each with its label (no small line).
    expect(w.find('.mrow[data-id="claude-a"] .mrow__mt').exists()).toBe(false)
    const tip = (w.get('.mrow[data-id="claude-a"]').element as HTMLElement & { __tipText?: { rows: string[][] } }).__tipText
    expect(tip?.rows).toContainEqual(['admin.insight.dash.drawer.accountCost', '$0.50'])
    await w.get('.mrow[data-id="claude-a"]').trigger('click')
    expect(w.emitted('filter')?.[0]).toEqual([{ model: 'claude-a' }])

    await w.get('.ux-dist .seg__opt[data-value="group"]').trigger('click')
    await w.get('.mrow__aux[data-id="3"]').trigger('click')
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenLastCalledWith(expect.objectContaining({ group_id: 3 }))
    expect(w.find('.mrow__aux[data-id="0"]').exists()).toBe(false)
  })

  it('lists the users of the requested models folded into "other" in its menu', async () => {
    api.getUserBreakdown.mockResolvedValue({ users: [] })
    const many = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'].map((n, i) => model(n, 700 - i * 10))
    const w = mountPaper({ models: { requested: many, upstream: [], mapping: [] } })
    await w.get('.mrow[data-id="__more"]').trigger('click')
    await flushPromises()
    const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]'))
    const contribs = items.filter((el) => el.textContent?.includes('admin.insight.usage.dist.contrib'))
    expect(contribs.map((el) => el.textContent?.replace('admin.insight.usage.dist.contrib', '').trim())).toEqual(['m6', 'm7'])
    contribs[1]!.click()
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'm7', model_source: 'requested' }))
  })

  // Review item 10: the contribution counts the same set as the row, or says what it leaves out and shows no share.
  it('carries the requested-model filter into an endpoint contribution and drops the share for a filter it cannot carry', async () => {
    api.getUserBreakdown.mockResolvedValue({ users: [user(7, 1)] })
    const endpoints = { inbound: [{ endpoint: '/v1/messages', requests: 2, total_tokens: 2, cost: 1, actual_cost: 1 }], upstream: [], path: [] }
    const w = mountPaper({ endpoints, filters: { model: 'claude-a', group_id: 3 } })
    await w.get('.ux-dist .seg__opt[data-value="endpoint"]').trigger('click')
    await w.get('.mrow[data-id="/v1/messages"]').trigger('click')
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenLastCalledWith(expect.objectContaining({ endpoint: '/v1/messages', endpoint_type: 'inbound', model: 'claude-a', model_source: 'requested', group_id: 3 }))
    expect(document.body.textContent).toContain('admin.insight.usage.contrib.shareOf')
    expect(document.querySelector('.d-rank__s')!.textContent).toBe('50.0%')
    w.unmount()

    const w2 = mountPaper({ endpoints, filters: { result: 3 } })
    await w2.get('.ux-dist .seg__opt[data-value="endpoint"]').trigger('click')
    await w2.get('.mrow[data-id="/v1/messages"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-testid="contrib-scope"]')!.textContent).toContain('admin.insight.usage.trend.result')
    // Round 18 (留白): no share, and no empty share column kept for it
    expect(document.querySelector('.d-rank__s')).toBeNull()
    expect((document.querySelector('[data-testid="contrib-users"]') as HTMLElement).style.getPropertyValue('--d-cols')).not.toMatch(/\[s\]/)
    expect(document.body.textContent).not.toContain('admin.insight.usage.contrib.shareOf')
  })

  // Review item 11: the Token parts and the hit rate are back, as toggles that draw the part on the main chart.
  it('reads all four Token parts and the hit rate, and draws a pressed part with the other three as grey lines', async () => {
    // The chart rests on the last whole hour (11:00 at noon): the read-out row reads that bucket.
    const noon = new Date()
    noon.setHours(12, 0, 0, 0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(noon)
    try {
      const row = { date: `${today} 11:00`, requests: 5, input_tokens: 100, output_tokens: 20, cache_creation_tokens: 50, cache_read_tokens: 350, total_tokens: 520, cost: 1, actual_cost: 1 }
      const w = mountPaper({ trend: [row], now: noon.getTime() })
      await flushPromises()
      const parts = w.findAll('[data-testid="token-parts"] button')
      expect(parts.map((b) => b.attributes('data-part'))).toEqual(['input', 'output', 'cache_read', 'cache_write', 'hit_rate'])
      expect(w.get('[data-part="cache_write"]').text()).toContain('50')
      expect(w.get('[data-part="hit_rate"]').text()).toContain('70.0%') // 350 / (100 + 350 + 50)
      await w.get('[data-part="input"]').trigger('click')
      let data = w.findComponent(AreaChart).props('data')
      expect(data.values[11]).toBe(100)
      expect(data.overlays).toHaveLength(3)
      await w.get('[data-part="hit_rate"]').trigger('click')
      data = w.findComponent(AreaChart).props('data')
      expect(data.values[11]).toBe(70)
      expect(data.overlays).toHaveLength(0)
      expect(data.color).toBe('var(--m-cache)')
      await w.get('[data-part="hit_rate"]').trigger('click')
      expect(w.findComponent(AreaChart).props('data').values[11]).toBe(520)
    } finally {
      vi.useRealTimers()
    }
  })

  // Review item 12 read the cursor's bucket into the KPIs. Round 18 (owner decision 5 「乙」, G7): the band holds the
  // range's figures while the chart is read — identical markup at rest and while reading; the bucket is the chart's
  // reading row's alone.
  it('keeps the KPI band exactly as at rest while the chart is read; the read bucket is in the reading row only', async () => {
    const noon = new Date()
    noon.setHours(12, 0, 0, 0)
    vi.useFakeTimers()
    vi.setSystemTime(noon)
    try {
      const at = (hh: string, requests: number, actual: number) => ({ date: `${today} ${hh}:00`, requests, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: requests * 2, cost: 1, actual_cost: actual })
      const trend = [at('09', 5, 0.75), at('11', 7, 0.5)]
      for (const metric of ['requests', 'tokens', 'cost'] as const) {
        const w = mountPaper({ trend, now: noon.getTime(), metric })
        await vi.advanceTimersByTimeAsync(0)
        const rest = w.get('.ux-kpis').html()
        // the chart's cursor crosses its buckets: the band does not change at all
        const chart = w.findComponent(AreaChart)
        for (const i of [9, 10, 11]) {
          chart.vm.$emit('cursor', i)
          await vi.advanceTimersByTimeAsync(80)
          expect(w.get('.ux-kpis').html()).toBe(rest)
        }
        expect(w.get('[data-kpi="requests"] .kpi__val').text()).toContain('1,200')
        for (const id of ['requests', 'tokens', 'cost']) expect(w.get(`[data-kpi="${id}"] .kpi__at`).text()).toBe('')
        expect(w.get('.ux-kpis').text()).not.toContain('admin.insight.kpi.rangeOnly')
        chart.vm.$emit('cursor', null)
        await vi.advanceTimersByTimeAsync(0)
        expect(w.get('.ux-kpis').html()).toBe(rest)
        // the read bucket (the chart rests on 11:00) is the reading row's
        expect(w.get('[data-testid="usage-read"] .ux-read__t').text()).toBe('11:00')
        expect(w.get('[data-testid="usage-read"] [data-testid="read-value"]').text()).toBe(metric === 'cost' ? '$0.50' : metric === 'tokens' ? '14' : '7')
        w.unmount()
      }
    } finally {
      vi.useRealTimers()
    }
  })

})
