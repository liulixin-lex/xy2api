// Round 11 review item 6: a sort or a page swaps a whole page of usage rows (100 at a time) in one frame, at 1440px
// a frame of 54–68ms. Part of it was the rows' own render: every row translated ~18 fixed words (labels, hints, kinds)
// again, and every row mounted four Icon components for its arrows and ⓘ marks. Through the real DataTable: the words
// are translated once for the page, and a row's icons are plain svg elements (no component per icon per row).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import UsageTable from '../UsageTable.vue'
import Icon from '@/components/icons/Icon.vue'
import { adminUsageColumns } from '../usageColumns'

const translate = vi.fn((key: string) => key)
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: translate, locale: { value: 'zh' } })
}))
vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn(), cachedPublicSettings: null }) }))

/** A desktop with a mouse, 1440px wide. */
function desktop() {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query)
    const max = /max-width:\s*(\d+)px/.exec(query)
    return {
      matches: query.includes('pointer: coarse') || query.includes('hover: none') ? false : min ? 1440 >= Number(min[1]) : max ? 1440 <= Number(max[1]) : true,
      media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()
    } as unknown as MediaQueryList
  })
}

const PLATFORMS = ['openai', 'anthropic', 'gemini'] as const
/** Synthetic rows shaped like the admin list's: token, cache and latency figures, a group, an endpoint. */
function rows(seed: number) {
  return Array.from({ length: 100 }, (_, i) => {
    const n = (i * 7 + seed * 13) % 100
    return {
      id: 10000 + i, source: 'usage', result: 1, switches: 0, request_id: `req-${n}`, created_at: `2026-11-2${n % 9}T0${n % 9}:1${n % 6}:00Z`,
      user_id: 10 + n, user: { id: 10 + n, email: `user${n}@example.com` }, api_key: { id: n, name: `key-${n}` },
      model: `model-${n % 6}`, account: { id: n, name: `account-${n}` },
      input_tokens: 1000 + n * 37, output_tokens: 200 + n, cache_read_tokens: n % 2 ? 5000 + n : 0, cache_creation_tokens: n % 3 ? 40 + n : 0,
      cache_creation_5m_tokens: 0, cache_creation_1h_tokens: 0, cache_ttl_overridden: false,
      input_cost: 0.01, output_cost: 0.002, cache_creation_cost: 0, cache_read_cost: 0,
      actual_cost: 0.001 * (n + 1), total_cost: 0.001 * (n + 1), rate_multiplier: 1, account_rate_multiplier: 0.4, account_stats_cost: 0.0005 * n,
      billing_mode: n % 10 === 0 ? 'per_request' : 'token', image_count: 0, duration_ms: 800 + n * 40, first_token_ms: 200 + n * 9, end_to_end_first_output_ms: 260 + n * 9,
      stream: n % 2 === 0, inbound_endpoint: '/v1/chat/completions', upstream_endpoint: n % 4 ? '/v1/chat/completions' : '/v1/responses',
      group_id: 8 + (n % 3), group: { id: 8 + (n % 3), name: `group-${n % 3}`, platform: PLATFORMS[n % 3], rate_multiplier: 1 + (n % 3) / 10 },
      ip_address: `10.0.${n % 4}.${n}`
    }
  })
}

// Round 18: the page's own one-field columns, the optional ones a page may add included.
const COLUMNS = adminUsageColumns((key) => key, { tokenSpeed: true }).filter((col) =>
  ['email', 'api_key', 'account', 'model', 'upstream_model', 'inbound_endpoint', 'upstream_endpoint', 'group', 'stream', 'billing_mode', 'tokens', 'cost', 'latency', 'token_speed', 'created_at', 'ip_address', 'ip_geo'].includes(col.key))

const ADMIN = {
  viewer: 'admin', columns: COLUMNS, showEndToEnd: true, showTokenSpeed: true, showCacheHitRate: true,
  showAccountBilling: true, showUpstreamEndpoint: true, showFallbackOrigin: true, rowOpen: true, serverSideSort: true
}

afterEach(() => {
  document.body.innerHTML = ''
  translate.mockClear()
  vi.restoreAllMocks()
})

describe('a page of usage rows re-rendered (a sort, a page)', () => {
  it('translates the cells’ fixed words once for the page, not again in every row', async () => {
    desktop()
    const wrapper = mount(UsageTable, { props: { data: rows(1) as never, ...ADMIN }, attachTo: document.body })
    await nextTick()
    expect(wrapper.findAll('tbody tr')).toHaveLength(100)
    translate.mockClear()

    // The sorted page: the same row keys, every cell's content new (the live table updates rows in place)
    await wrapper.setProps({ data: rows(2) as never })
    await nextTick()
    // The words are all still written in every row
    expect(wrapper.findAll('tbody tr [data-testid="usage-latency-cell"]').filter((c) => c.text().includes('usage.duration'))).toHaveLength(100)
    // Each fixed word of the cells is translated at most once (already read at mount: none at all here); IpGeoCell, a
    // component of its own, words its button.
    const perKey: Record<string, number> = {}
    for (const [key, params] of translate.mock.calls) if (params === undefined && !key.startsWith('usage.ipGeo.')) perKey[key] = (perKey[key] ?? 0) + 1
    expect(Math.max(0, ...Object.values(perKey))).toBeLessThanOrEqual(1)
    // Words with parameters still go through t (the detail button's name carries the row's time): about one a row.
    expect(translate.mock.calls.filter(([key, params]) => params !== undefined && !key.startsWith('usage.ipGeo.')).length).toBeLessThanOrEqual(100)
    wrapper.unmount()
  })

  it('draws a row’s icons as elements: no Icon component per arrow or ⓘ in any row', async () => {
    desktop()
    const wrapper = mount(UsageTable, { props: { data: rows(3) as never, ...ADMIN }, attachTo: document.body })
    await nextTick()
    const tbody = wrapper.get('tbody').element
    const inRows = wrapper.findAllComponents(Icon).filter((c) => tbody.contains(c.element))
    expect(inRows).toHaveLength(0)
    // The same glyphs are still there: in and out arrows (14px since round 18, so Token fits its budget), the two ⓘ
    // marks (14px) in every row
    const first = wrapper.get('tbody tr')
    expect(first.get('[data-testid="usage-token-in-arrow"]').element.tagName.toLowerCase()).toBe('svg')
    expect(first.get('[data-testid="usage-token-in-arrow"]').classes()).toEqual(expect.arrayContaining(['h-3.5', 'w-3.5', 'tok-in']))
    expect(first.get('[data-testid="usage-token-out-arrow"] path').attributes('d')).toBe('M5 10l7-7m0 0l7 7m-7-7v18')
    expect(first.get('[data-testid="usage-token-tip"] svg').classes()).toEqual(expect.arrayContaining(['h-3.5', 'w-3.5', 'hint-mark']))
    expect(first.get('[data-testid="usage-tier-details"] svg').classes()).toEqual(expect.arrayContaining(['h-3.5', 'w-3.5', 'hint-mark']))
    wrapper.unmount()
  })
})
