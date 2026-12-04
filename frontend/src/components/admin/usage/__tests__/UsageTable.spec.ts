const ipGeoMocks = vi.hoisted(() => ({
  getEntry: vi.fn(() => ({ status: 'idle' as const })),
  fetchOne: vi.fn(),
  fetchBatch: vi.fn(),
}))

const appStoreMocks = vi.hoisted(() => ({
  showSuccess: vi.fn(),
  showError: vi.fn(),
}))

vi.mock('@/utils/ipGeoLookup', () => ipGeoMocks)
vi.mock('@/stores/app', () => ({ useAppStore: () => appStoreMocks }))

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import en from '@/i18n/locales/en/admin/resources'
import zh from '@/i18n/locales/zh/admin/resources'
import UsageTable from '../UsageTable.vue'

let locale: 'en' | 'zh' = 'en'
const localizedMessages: Record<'en' | 'zh', Record<string, string>> = {
  en: {
    'admin.usage.longContext': en.usage.longContext,
    'admin.usage.longContextPricingTooltip': en.usage.longContextPricingTooltip,
  },
  zh: {
    'admin.usage.longContext': zh.usage.longContext,
    'admin.usage.longContextPricingTooltip': zh.usage.longContextPricingTooltip,
  },
}

const messages: Record<string, string> = {
  'usage.outputTps': 'Avg TPS',
  'admin.usage.userDeletedBadge': 'Deleted',
  'usage.costDetails': 'Cost Breakdown',
  'admin.usage.inputCost': 'Input Cost',
  'admin.usage.outputCost': 'Output Cost',
  'admin.usage.cacheCreationCost': 'Cache Creation Cost',
  'admin.usage.cacheReadCost': 'Cache Read Cost',
  'usage.inputTokenPrice': 'Input price',
  'usage.outputTokenPrice': 'Output price',
  'usage.perMillionTokens': '/ 1M tokens',
  'usage.serviceTier': 'Service tier',
  'usage.serviceTierPriority': 'Fast',
  'usage.serviceTierUltrafast': 'Ultrafast',
  'usage.serviceTierFlex': 'Flex',
  'usage.serviceTierStandard': 'Standard',
  'usage.rate': 'Rate',
  'usage.accountMultiplier': 'Account rate',
  'usage.original': 'Original',
  'usage.userBilled': 'User billed',
  'usage.accountBilled': 'Account billed',
  'usage.imageUnit': ' images',
  'usage.imageCount': 'Image count',
  'usage.imageBillingSize': 'Billing size',
  'usage.imageInputSize': 'Input size',
  'usage.imageOutputSize': 'Output size',
  'usage.imageSizeSource': 'Size source',
  'usage.imageSizeBreakdown': 'Size breakdown',
  'usage.imageSizeSourceOutput': 'Upstream output',
  'usage.imageSizeSourceInput': 'Request input',
  'usage.imageSizeSourceDefault': 'Default billing tier',
  'usage.imageSizeSourceLegacy': 'Legacy record',
  'usage.imageSizeSourceMissing': 'Not recorded',
  'usage.imageSizeNotRecorded': 'not recorded',
  'usage.imageSizeLegacyUnstandardized': 'legacy unstandardized',
  'usage.imageSizeUnknown': 'unknown',
  'usage.imageUnitPrice': 'Per-image price',
  'usage.imageTotalPrice': 'Image total price',
  'usage.stream': 'Stream',
  'usage.sync': 'Sync',
  'usage.nativeCompactionV2': 'Compaction',
  'admin.usage.billingModeToken': 'Token',
  'admin.usage.billingModePerRequest': 'Per request',
  'admin.usage.billingModeImage': 'Image',
	'admin.usage.requestIdCopied': 'Request ID copied',
	'admin.usage.upstreamRequestIdCopied': 'Upstream ID copied',
	'keys.copied': 'Copied',
	'keys.copyToClipboard': 'Copy to clipboard',
	'common.copyFailed': 'Copy failed',
	'usage.requestedModel': 'Requested',
	'usage.sentUpstreamModel': 'Sent upstream',
	'usage.upstreamResponseModel': 'Upstream response',
	'usage.modelVariant': 'Possible version variant',
	'usage.modelMismatch': 'Different model',
}

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => localizedMessages[locale][key] ?? messages[key] ?? key,
    }),
  }
})

// Round 18: one field a column; the stub draws every column's cell slot a row has (usageColumns.ts keys).
const SLOT_KEYS = [
  'email', 'user_id', 'api_key', 'account', 'result', 'switches', 'model', 'upstream_model', 'reasoning_effort',
  'upstream_reasoning_effort', 'inbound_endpoint', 'upstream_endpoint', 'group', 'served_group', 'stream',
  'native_compaction', 'billing_mode', 'tokens', 'cost', 'latency', 'token_speed', 'created_at', 'ip_address', 'ip_geo',
  'request_id', 'upstream_request_id', 'user_agent',
]
const DataTableStub = {
  props: ['data'],
  setup: () => ({ keys: SLOT_KEYS }),
  template: `
    <div>
      <div v-for="row in data" :key="row.request_id" :data-request-id="row.request_id">
        <div v-for="k in keys" :key="k" :data-cell="k"><slot :name="'cell-' + k" :row="row" :value="row[k]" /></div>
      </div>
    </div>
  `,
}

// The request detail opens from "Details" beside the time on a touch-first desktop (a mouse-first one has none, as
// before the mobile list plan): these tests render that desktop.
beforeEach(() => {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: !query.includes('hover: hover'), media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }) as unknown as MediaQueryList)
})

/** Opens a row's request detail with its "Details" button and returns the dialog's body. */
async function openDetail(wrapper: ReturnType<typeof mount>, scope?: string) {
  const root = scope ? wrapper.get(scope) : wrapper
  await root.get('[data-testid="usage-detail-open"]').trigger('click')
  await nextTick()
  return wrapper.get('[data-testid="usage-request-detail"]')
}

async function closeDetail(wrapper: ReturnType<typeof mount>) {
  await wrapper.get('[role="dialog"] button[aria-label]').trigger('click')
  await nextTick()
}

const baseImageRow = {
  request_id: 'req-admin-image',
  model: 'gpt-image-2',
  actual_cost: 0.4,
  total_cost: 0.4,
  account_rate_multiplier: 1,
  rate_multiplier: 1,
  service_tier: null,
  input_cost: 0,
  output_cost: 0,
  cache_creation_cost: 0,
  cache_read_cost: 0,
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_tokens: 0,
  cache_read_tokens: 0,
  cache_creation_5m_tokens: 0,
  cache_creation_1h_tokens: 0,
  cache_ttl_overridden: false,
  billing_mode: 'image',
  image_count: 2,
  image_size: '2K',
  image_input_size: null,
  image_output_size: null,
  image_size_source: null,
  image_size_breakdown: null,
}

describe('admin UsageTable tooltip', () => {
  it('does not show the key TTL policy or applied status in the cell or token tooltip', async () => {
    const row = { ...baseImageRow, image_count: 0, billing_mode: 'token', model: 'claude-sonnet-5-5', cache_creation_tokens: 100 }
    const wrapper = mount(UsageTable, {
      props: { data: [
        { ...row, request_id: 'applied', anthropic_cache_ttl_policy: '1h', anthropic_cache_ttl_applied: true },
        { ...row, request_id: 'off', anthropic_cache_ttl_policy: 'off', anthropic_cache_ttl_applied: false },
        { ...row, request_id: 'history', anthropic_cache_ttl_policy: null, anthropic_cache_ttl_applied: null },
      ], loading: false, columns: [] },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    // Only the billing note about unreported provider TTL buckets may use this namespace.
    const policyText = /usage\.anthropicCacheTTL\.(?!unknownDetail|partialDetail)/
    expect(wrapper.text()).not.toMatch(policyText)
    for (const id of ['applied', 'off', 'history']) {
      await wrapper.get(`[data-request-id="${id}"]`).get('.hint-host.relative').trigger('mouseenter')
      expect(wrapper.text()).not.toMatch(policyText)
    }
    await wrapper.get('[data-request-id="off"]').get('.hint-host.relative').trigger('mouseenter')
    expect(wrapper.text()).toContain('usage.anthropicCacheTTL.unknownDetail')
  })

  // Review 6 (Astra, round 13): the Token breakdown's ⓘ was a div driven by the pointer only. It is a button now, as the
  // cost's beside it: the keyboard reaches it, focus shows the tip (named by aria-describedby), Escape and blur close
  // it, and a click (or Enter) keeps it shown without opening the row.
  it('reaches the Token breakdown by keyboard: focus shows it, Escape and blur hide it, a click does not open the row', async () => {
    const row = { ...baseImageRow, image_count: 0, billing_mode: 'token', model: 'claude-sonnet-5-5', request_id: 'kb', input_tokens: 1234, output_tokens: 56 }
    const wrapper = mount(UsageTable, {
      props: { data: [row], loading: false, columns: [] },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
      attachTo: document.body,
    })
    const tip = wrapper.get('[data-testid="usage-token-tip"]')
    expect(tip.element.tagName).toBe('BUTTON')
    expect(tip.attributes('type')).toBe('button')
    expect(tip.attributes('aria-label')).toBe('usage.tokenDetails')
    expect(tip.attributes('tabindex')).toBeUndefined()
    expect(tip.classes()).toEqual(expect.arrayContaining(['hint-host', 'focus-visible:ring-2']))
    const bubble = () => wrapper.find('[role="tooltip"]')
    expect(bubble().exists()).toBe(false)

    ;(tip.element as HTMLButtonElement).focus()
    await nextTick()
    expect(document.activeElement).toBe(tip.element)
    expect(bubble().exists()).toBe(true)
    expect(bubble().text()).toContain('1,234')
    expect(tip.attributes('aria-describedby')).toBe(bubble().attributes('id'))

    await tip.trigger('keydown', { key: 'Escape' })
    expect(bubble().exists()).toBe(false)
    expect(tip.attributes('aria-describedby')).toBeUndefined()

    await tip.trigger('focus')
    expect(bubble().exists()).toBe(true)
    ;(tip.element as HTMLButtonElement).blur()
    await nextTick()
    expect(bubble().exists()).toBe(false)

    const rowClick = vi.fn()
    wrapper.get('[data-request-id="kb"]').element.addEventListener('click', rowClick)
    await tip.trigger('click')
    expect(bubble().exists()).toBe(true)
    expect(rowClick).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  // Round 18 (G5): the Token cell is two lines at most (in/out, then the cache read and its share); the cache writes,
  // their 1h part and the TTL override are the breakdown tip's (and the request drawer's), not a third line.
  it('shows the billing adjustment badge in the Token tip, not in the two-line cell, and without a hover explanation', async () => {
    const row = { ...baseImageRow, image_count: 0, billing_mode: 'token', model: 'claude-sonnet-5-5', cache_creation_tokens: 100, cache_ttl_overridden: true }
    const wrapper = mount(UsageTable, {
      props: { data: [row], loading: false, columns: [] },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    const cell = wrapper.get('[data-testid="usage-token-cell"]')
    expect(cell.findAll('.ut-fig__line').length).toBeLessThanOrEqual(2)
    expect(cell.text()).not.toContain('usage.cacheTtlOverriddenLabel')
    await wrapper.get('[data-testid="usage-token-tip"]').trigger('mouseenter')
    const badge = wrapper.get('.fixed').findAll('span').find((span) => span.text() === 'usage.cacheTtlOverriddenLabel')
    expect(badge).toBeDefined()
    expect(badge!.attributes('title')).toBeUndefined()
    expect(badge!.classes()).not.toContain('cursor-help')
  })

  // Round 15 put the 1h and TTL-override tags on the row in the owner's 3.3–4.8:1 band. Round 18 (G5, rows ≈ 60px): the
  // cache writes left the cell for the tip and the drawer, so the row carries no such tag at all.
  it('keeps the 1h and the TTL-override tags out of the row (the tip has them)', async () => {
    const row = { ...baseImageRow, image_count: 0, billing_mode: 'token', model: 'claude-sonnet-5-5', cache_creation_tokens: 100, cache_creation_1h_tokens: 40, cache_ttl_overridden: true }
    const wrapper = mount(UsageTable, {
      props: { data: [row], loading: false, columns: [] },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    const rowEl = wrapper.get('[data-request-id="req-admin-image"]')
    expect(rowEl.findAll('span').some((span) => span.text() === '1h' || span.text() === 'usage.cacheTtlOverriddenLabel')).toBe(false)
    expect(rowEl.html()).not.toMatch(/bg-(orange|rose)-100/)
    await wrapper.get('[data-testid="usage-token-tip"]').trigger('mouseenter')
    const tip = wrapper.get('.fixed')
    expect(tip.find('[data-testid="usage-cache-creation-1h"]').exists()).toBe(true)
    expect(tip.text()).toContain('usage.cacheTtlOverriddenLabel')
  })

  it('puts the above-table slot right above the table, under the IP lookup bar (7j-4)', () => {
    const wrapper = mount(UsageTable, {
      props: { data: [], loading: false, columns: [{ key: 'ip_address', label: 'IP' }, { key: 'ip_geo', label: 'Region' }] },
      slots: { 'above-table': '<div data-test="anchor" />' },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    const root = wrapper.element as HTMLElement
    const anchor = root.querySelector('[data-test="anchor"]')!
    expect(anchor.previousElementSibling?.textContent).toContain('usage.ipGeo.batchFetch')
    expect(anchor.nextElementSibling?.firstElementChild).toBe(wrapper.findComponent(DataTableStub).element)
  })

  it('shows enabled average TPS using total duration and excludes media rows', async () => {
    const row = { ...baseImageRow, image_count: 0, billing_mode: 'token', output_tokens: 1000, duration_ms: 20_000, first_token_ms: 10_000 }
    const wrapper = mount(UsageTable, {
      props: {
        data: [row, { ...row, request_id: 'no-duration', duration_ms: null }, { ...row, request_id: 'image', image_count: 1 }],
        loading: false,
        showTokenSpeed: true,
        columns: [{ key: 'latency', label: 'Latency' }, { key: 'token_speed', label: 'Output speed' }],
      },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    // Round 18 (G1): the output speed is a column of its own (a rate, not a time), not the latency cell's fourth line;
    // it and the request detail show the same rate.
    expect(wrapper.findAll('[data-testid="usage-token-speed"]').map(cell => cell.text())).toEqual(['50.0 t/s', '—'])
    expect(wrapper.get('[data-testid="usage-token-speed"]').attributes('title')).toBe('usage.outputTpsHint')
    expect(wrapper.findAll('[data-testid="usage-latency-cell"]').every((c) => !c.text().includes('t/s'))).toBe(true)
    const speeds: (string | null)[] = []
    for (const id of ['req-admin-image', 'no-duration', 'image']) {
      const detail = await openDetail(wrapper, `[data-request-id="${id}"]`)
      speeds.push(detail.find('[data-testid="usage-token-speed"]').exists() ? detail.get('[data-testid="usage-token-speed"]').text() : null)
      if (id === 'req-admin-image') expect(detail.text()).toContain('Avg TPS')
      await closeDetail(wrapper)
    }
    expect(speeds).toEqual(['50.0 t/s', '—', null])
  })

  beforeEach(() => {
    locale = 'en'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 20,
      left: 20,
      right: 120,
      bottom: 40,
      width: 100,
      height: 20,
      toJSON: () => ({}),
    } as DOMRect)
  })

  it.each([
    ['en', 'Long context', 'Long-context pricing was applied. Input and output rates depend on the pricing tier, not a uniform multiplier.'],
    ['zh', '长上下文', '已应用长上下文计费。输入和输出费率取决于定价档位，并非统一倍率。'],
  ] as const)('marks only applied long-context billing with localized text in %s', (language, label, tooltip) => {
    locale = language
    const wrapper = mount(UsageTable, {
      props: {
        data: [
          {
            ...baseImageRow,
            request_id: 'req-long-context-enabled',
            long_context_billing_applied: true,
          },
          {
            ...baseImageRow,
            request_id: 'req-long-context-disabled',
            long_context_billing_applied: false,
          },
          {
            ...baseImageRow,
            request_id: 'req-long-context-absent',
          },
        ],
        loading: false,
        columns: [],
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    expect(wrapper.findAll('[data-testid="long-context-billing-marker"]')).toHaveLength(1)
    // Round 18 (G2): a 7px amber dot before the amount, named for screen readers; its tip says it in words
    const marker = wrapper.get('[data-request-id="req-long-context-enabled"] [data-testid="long-context-billing-marker"]')
    expect(marker.classes()).toContain('ut-lc')
    expect(marker.attributes('role')).toBe('img')
    expect(marker.text()).toBe('')
    expect(marker.attributes('aria-label')).toBe(label)
    expect(marker.attributes('title')).toBe(`${label}: ${tooltip}`)
    expect(wrapper.find('[data-request-id="req-long-context-disabled"] [data-testid="long-context-billing-marker"]').exists()).toBe(false)
    expect(wrapper.find('[data-request-id="req-long-context-absent"] [data-testid="long-context-billing-marker"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('x2')
  })

  it('keeps the request type badge and adds a separate badge only for native compaction rows', () => {
    const DataTableStreamStub = {
      props: ['data'],
      template: `
        <div>
          <div v-for="row in data" :key="row.request_id">
            <slot name="cell-stream" :row="row" />
            <slot name="cell-native_compaction" :row="row" />
          </div>
        </div>
      `,
    }
    const wrapper = mount(UsageTable, {
      props: {
        data: [
          {
            ...baseImageRow,
            request_id: 'req-compaction-stream',
            request_type: 'stream',
            stream: true,
            native_compaction_v2: true,
          },
          {
            ...baseImageRow,
            request_id: 'req-historical-sync',
            request_type: 'sync',
            stream: false,
            native_compaction_v2: false,
          },
        ],
        loading: false,
        columns: [],
      },
      global: {
        stubs: {
          DataTable: DataTableStreamStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    const requestBadges = wrapper.findAll('[data-testid="request-type-badge"]')
    expect(requestBadges).toHaveLength(2)
    expect(requestBadges[0].text()).toBe('Stream')
    expect(requestBadges[1].text()).toBe('Sync')
    // Round 18 (G1): the native compaction is a column of its own, beside the type (no longer appended to it)
    expect(wrapper.findAll('[data-testid="native-compaction-badge"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="native-compaction-badge"]').text()).toBe('Compaction')
    expect(requestBadges[0].element.contains(wrapper.get('[data-testid="native-compaction-badge"]').element)).toBe(false)
  })

  it.each([
    // Rates as the list pages write them (formatRate): at least one decimal, trailing zeros dropped.
    [0, '0.0x'],
    [0.5, '0.5x'],
    [undefined, '1.0x'],
  ])('shows the stored user rate %s in cost details', async (rate, expected) => {
    const wrapper = mount(UsageTable, {
      props: { data: [{ ...baseImageRow, rate_multiplier: rate }], loading: false, columns: [] },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    const triggers = wrapper.findAll('.hint-host.relative')
    await triggers[triggers.length - 1].trigger('mouseenter')
    const rateLabel = wrapper.get('.fixed').findAll('span').find(span => span.text() === 'Rate')!
    expect(rateLabel.element.parentElement?.textContent).toContain(expected)
    wrapper.unmount()
  })

  it.each([true, false])('opens keyboard-accessible tier evidence, admin fields=%s', async admin => {
    const details = {
      version: 1, client_presence: 'null', outbound_tier: 'ultrafast', observed_tier: 'priority', settled_tier: 'priority',
      price_source: 'channel', price_revision: 'card-12', tier_multiplier: 2.5, free_tier: 'ultrafast',
      standard_actual_cost: 1234.00000001, actual_cost: 0, cap_reason: 'outbound_quote', origin_group_id: 34, serving_group_id: 56,
      response_tier_evidence: ['private-observation'],
    }
    const wrapper = mount(UsageTable, {
      props: { data: [{ ...baseImageRow, service_tier_details: details }], columns: [], viewer: admin ? 'admin' : 'user', showFallbackOrigin: !admin },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true,
        BaseDialog: { template: '<div role="dialog"><slot /></div>' } } },
    })
    const button = wrapper.get('[data-testid="usage-tier-details"]')
    expect(button.element.tagName).toBe('BUTTON')
    await button.trigger('click')
    const text = wrapper.get('[role="dialog"]').text()
    expect(text).toContain('usage.tierDetails.explicitNull')
    expect(text).toContain('Ultrafast')
    expect(text).toContain('$1,234.00000001')
    expect(text.includes('card-12')).toBe(admin)
    expect(text.includes('private-observation')).toBe(admin)
    expect(text).toContain('$0.00000000')
    expect(text.includes('usage.tierDetails.origin_group_id')).toBe(admin)
    expect(text.includes('usage.tierDetails.serving_group_id')).toBe(admin)
    wrapper.unmount()
  })

  it('shows a missing historical tier as unrecorded', async () => {
    const wrapper = mount(UsageTable, {
      props: { data: [{ ...baseImageRow, service_tier: null }], columns: [] },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true,
        BaseDialog: { template: '<div role="dialog"><slot /></div>' } } },
    })
    await wrapper.get('[data-testid="usage-tier-details"]').trigger('click')
    expect(wrapper.get('[role="dialog"]').text()).toContain('usage.tierDetails.notRecorded')
    expect(wrapper.get('[role="dialog"]').text()).not.toContain('Standard')
    wrapper.unmount()
  })

  it('shows service tier and billing breakdown in cost tooltip', async () => {
    const row = {
      request_id: 'req-admin-1',
      actual_cost: 0.092883,
      total_cost: 0.092883,
      account_rate_multiplier: 1,
      rate_multiplier: 1,
      service_tier: 'priority',
      input_cost: 0.020285,
      output_cost: 0.00303,
      cache_creation_cost: 0,
      cache_read_cost: 0.069568,
      input_tokens: 4057,
      output_tokens: 101,
    }

    const wrapper = mount(UsageTable, {
      props: {
        data: [row],
        loading: false,
        columns: [], viewer: 'admin',
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    const tooltipTriggers = wrapper.findAll('.hint-host.relative')
    await tooltipTriggers[tooltipTriggers.length - 1].trigger('mouseenter')
    await nextTick()

    const text = wrapper.text()
    expect(text).toContain('Service tier')
    expect(text).toContain('Fast')
    expect(text).toContain('Rate')
    expect(text).toContain('1.0x')
    expect(text).not.toContain('1.00x')
    expect(text).toContain('Account rate')
    expect(text).toContain('User billed')
    expect(text).toContain('Account billed')
    expect(text).toContain('$0.092883')
    expect(text).toContain('$5.0000 / 1M tokens')
    expect(text).toContain('$30.0000 / 1M tokens')
    expect(text).toContain('$0.069568')
  })

  // Review ruling (mobile list plan, typesetting): the breakdown's amounts read as the table's cost, six decimals with
  // thousands separators (they were eight).
  it.each(['token', 'image', 'per_request'])('shows six decimals with separators in %s cost details', async (billingMode) => {
    const row = {
      ...baseImageRow,
      billing_mode: billingMode,
      image_count: billingMode === 'image' ? 2 : 0,
      input_cost: 0.000001,
      image_input_cost: 0.000002,
      output_cost: 0.000003,
      image_output_cost: 0.000004,
      cache_creation_cost: 0.000005,
      cache_read_cost: 0.000006,
      total_cost: 1234.000022,
      actual_cost: 0.000042,
      account_stats_cost: 0.000012,
      account_rate_multiplier: 1.5,
    }
    const wrapper = mount(UsageTable, {
      props: { data: [row], loading: false, columns: [], viewer: 'admin' },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    const triggers = wrapper.findAll('.hint-host.relative')
    await triggers[triggers.length - 1].trigger('mouseenter')
    const amounts = wrapper.get('.fixed').findAll('span').map(span => span.text())
    expect(amounts).toEqual(expect.arrayContaining([
      '$0.000001', '$0.000002', '$0.000003', '$0.000004',
      '$0.000005', '$0.000006', '$1,234.000022', '$0.000042', '$0.000018',
    ]))
    expect(amounts.some((text) => /\$\d+\.\d{7,}/.test(text))).toBe(false)
    if (billingMode === 'image') expect(amounts).toContain('$617.000011')
    wrapper.unmount()
  })

  it('shows six-decimal zeros for missing cost values', async () => {
    const wrapper = mount(UsageTable, {
      props: {
        data: [{ ...baseImageRow, billing_mode: 'per_request', image_count: 0, total_cost: undefined, actual_cost: undefined }],
        loading: false,
        columns: [], viewer: 'admin',
      },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    const triggers = wrapper.findAll('.hint-host.relative')
    await triggers[triggers.length - 1].trigger('mouseenter')
    const amounts = wrapper.get('.fixed').findAll('span').map(span => span.text()).filter(text => text.startsWith('$'))
    expect(amounts).toEqual(['$0.000000', '$0.000000', '$0.000000', '$0.000000'])
    wrapper.unmount()
  })

  it('shows requested and upstream models separately for admin rows', () => {
    const row = {
      request_id: 'req-admin-model-1',
      model: 'claude-sonnet-4',
      upstream_model: 'claude-sonnet-4-20250514',
      actual_cost: 0,
      total_cost: 0,
      account_rate_multiplier: 1,
      rate_multiplier: 1,
      input_cost: 0,
      output_cost: 0,
      cache_creation_cost: 0,
      cache_read_cost: 0,
      input_tokens: 0,
      output_tokens: 0,
    }

    const wrapper = mount(UsageTable, {
      props: {
        data: [row],
        loading: false,
        columns: [],
        viewer: 'admin',
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    const text = wrapper.text()
    expect(text).toContain('claude-sonnet-4')
    expect(text).toContain('claude-sonnet-4-20250514')
  })

  it('shows requested and forwarded reasoning effort separately when they differ', () => {
    const wrapper = mount(UsageTable, {
      props: {
        data: [{
          request_id: 'req-admin-effort-1',
          model: 'gpt-5.4',
          reasoning_effort: 'max',
          upstream_reasoning_effort: 'xhigh',
        }],
        loading: false,
        columns: [],
        viewer: 'admin',
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    // Round 18 (G1): the requested effort in its column, the forwarded one in the 上游推理强度 column (no "→" pair)
    expect(wrapper.get('[data-testid="reasoning-effort-cell"]').text()).toBe('Max')
    expect(wrapper.get('[data-testid="upstream-reasoning-effort-cell"]').text()).toBe('XHigh')
    expect(wrapper.text()).not.toContain('→')
  })

  it('shows a single reasoning effort when requested matches forwarded', () => {
    const wrapper = mount(UsageTable, {
      props: {
        data: [{
          request_id: 'req-admin-effort-2',
          model: 'gpt-5.6-sol',
          reasoning_effort: 'max',
        }],
        loading: false,
        columns: [], viewer: 'admin',
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    const text = wrapper.text()
    expect(text).toContain('Max')
    expect(text).not.toContain('→')
  })

  it('hides mapped reasoning effort for user rows that only have the requested value', () => {
    const wrapper = mount(UsageTable, {
      props: {
        data: [{
          request_id: 'req-user-effort-1',
          model: 'gpt-5.4',
          reasoning_effort: 'max',
        }],
        loading: false,
        columns: [], viewer: 'admin',
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    expect(wrapper.text()).toContain('Max')
    expect(wrapper.text()).not.toContain('XHigh')
    expect(wrapper.text()).not.toContain('→')
  })

	it.each([
		{
			name: 'possible version variant',
			responseModel: 'gpt-5.5-2026-08-01',
			expectedBadge: 'Possible version variant',
		},
		{
			name: 'different upstream model',
			responseModel: 'gpt-5.4',
			expectedBadge: 'Different model',
		},
	])('shows a compact upstream response audit marker for $name', ({ responseModel, expectedBadge }) => {
		const wrapper = mount(UsageTable, {
			props: {
				data: [{
					request_id: `req-${responseModel}`,
					model: 'gpt-5.6-sol',
					upstream_model: 'gpt-5.5',
					model_mapping_chain: 'gpt-5.6-sol→gpt-5.5',
					upstream_response_model: responseModel,
					upstream_model_mismatch: true,
				}],
				loading: false,
				columns: [],
				viewer: 'admin',
			},
			global: {
				stubs: {
					DataTable: DataTableStub,
					Icon: true,
					Teleport: true,
				},
			},
		})

		const text = wrapper.text()
		expect(text).toContain('gpt-5.6-sol')
		expect(text).toContain('gpt-5.5')
		expect(text).toContain(responseModel)
		expect(text).toContain(expectedBadge)
	})

  it.each([
    {
      name: 'defaulted row',
      row: {
        ...baseImageRow,
        request_id: 'req-admin-default-image',
        image_size: '2K',
        image_input_size: 'auto',
        image_output_size: null,
        image_size_source: 'default',
      },
      expected: ['2K', 'Default billing tier', 'auto', 'unknown'],
    },
    {
      name: 'output-sourced row',
      row: {
        ...baseImageRow,
        request_id: 'req-admin-output-image',
        image_size: '4K',
        image_input_size: '1024x1024',
        image_output_size: '3840x2160',
        image_size_source: 'output',
        image_size_breakdown: { '4K': 1 },
      },
      expected: ['4K', 'Upstream output', '1024x1024', '3840x2160', '4K x 1'],
    },
    {
      name: 'input-sourced row',
      row: {
        ...baseImageRow,
        request_id: 'req-admin-input-image',
        image_size: '1K',
        image_input_size: '1024x1024',
        image_output_size: null,
        image_size_source: 'input',
      },
      expected: ['1K', 'Request input', '1024x1024', 'unknown'],
    },
    {
      name: 'legacy unstandardized row',
      row: {
        ...baseImageRow,
        request_id: 'req-admin-legacy-unstandardized-image',
        image_size: '512x512',
        image_input_size: null,
        image_output_size: null,
        image_size_source: null,
      },
      expected: ['legacy unstandardized: 512x512', 'Legacy record', 'unknown'],
    },
  ])('shows image usage metadata for $name', async ({ row, expected }) => {
    const wrapper = mount(UsageTable, {
      props: {
        data: [row],
        loading: false,
        columns: [],
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    await wrapper.find('.hint-host.relative').trigger('mouseenter')
    await nextTick()

    const text = wrapper.text()
    expect(text).toContain('Image count')
    expect(text).toContain('Billing size')
    expect(text).toContain('Size source')
    expect(text).toContain('Input size')
    expect(text).toContain('Output size')
    expect(text).toContain('Per-image price')
    expect(text).toContain('Image total price')
    for (const value of expected) {
      expect(text).toContain(value)
    }
  })

  it('displays historical image rows with missing billing_mode as image usage without a 2K fallback', async () => {
    const wrapper = mount(UsageTable, {
      props: {
        data: [
          {
            ...baseImageRow,
            request_id: 'req-admin-legacy-missing-image',
            billing_mode: null,
            image_size: null,
            image_input_size: null,
            image_output_size: null,
            image_size_source: null,
            image_size_breakdown: null,
          },
        ],
        loading: false,
        columns: [],
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    await wrapper.find('.hint-host.relative').trigger('mouseenter')
    await nextTick()

    const text = wrapper.text()
    expect(text).toContain('Image')
    expect(text).toContain('Image count')
    expect(text).toContain('Per-image price')
    expect(text).toContain('not recorded')
    expect(text).not.toContain('(2K)')
  })
})

describe('admin UsageTable request ID column', () => {
  beforeEach(() => {
    appStoreMocks.showSuccess.mockReset()
    appStoreMocks.showError.mockReset()
  })

  it('renders and copies the request ID', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('isSecureContext', true)

    const wrapper = mount(UsageTable, {
      props: {
        data: [{ ...baseImageRow, request_id: 'req-admin-visible-id' }],
        loading: false,
        columns: [{ key: 'request_id', label: 'Request ID' }],
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    expect(wrapper.text()).toContain('req-admin-visible-id')
    await wrapper.get('button[title="Copy to clipboard"]').trigger('click')

    expect(writeText).toHaveBeenCalledWith('req-admin-visible-id')
    // 4E: the button turns to "copied" in place; no toast.
    expect(wrapper.get('button[title="Copied"]').exists()).toBe(true)
    expect(appStoreMocks.showSuccess).not.toHaveBeenCalled()
  })

  it('renders and copies the upstream ID', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('isSecureContext', true)

    const wrapper = mount(UsageTable, {
      props: {
        data: [{ ...baseImageRow, request_id: '', upstream_request_id: '20260903082826779695' }],
        loading: false,
        columns: [{ key: 'upstream_request_id', label: 'Upstream ID' }],
      },
      global: {
        stubs: {
          DataTable: DataTableStub,
          Icon: true,
          Teleport: true,
        },
      },
    })

    expect(wrapper.text()).toContain('20260903082826779695')
    const copyButtons = wrapper.findAll('button[title="Copy to clipboard"]')
    expect(copyButtons).toHaveLength(1)
    await copyButtons[0].trigger('click')

    expect(writeText).toHaveBeenCalledWith('20260903082826779695')
    expect(wrapper.get('button[title="Copied"]').exists()).toBe(true)
    expect(appStoreMocks.showSuccess).not.toHaveBeenCalled()
  })
})

describe('admin UsageTable IP geolocation batch toolbar', () => {
  const DataTableStubWithIp = {
    props: ['data'],
    template: `
      <div>
        <div v-for="row in data" :key="row.request_id">
          <slot name="cell-ip_address" :row="row" />
          <slot name="cell-ip_geo" :row="row" />
        </div>
      </div>
    `,
  }
  // Round 18 (G1): the IP and its region are two columns; the lookup bar comes with the region column (it fills it).
  const IP_COLUMNS = [{ key: 'ip_address', label: 'IP' }, { key: 'ip_geo', label: 'Region' }]

  beforeEach(() => {
    ipGeoMocks.getEntry.mockReset()
    ipGeoMocks.fetchOne.mockReset()
    ipGeoMocks.fetchBatch.mockReset()
    ipGeoMocks.getEntry.mockReturnValue({ status: 'idle' })
  })

  it('does not render the batch toolbar when the region column is not visible', () => {
    const wrapper = mount(UsageTable, {
      props: {
        data: [{ request_id: 'r1', ip_address: '8.8.8.8' }],
        loading: false,
        columns: [],
      },
      global: { stubs: { DataTable: DataTableStubWithIp, Teleport: true } },
    })
    expect(wrapper.text()).not.toContain('usage.ipGeo.batchFetch')
  })

  it('renders the batch toolbar with a pending count when the region column is visible', () => {
    const wrapper = mount(UsageTable, {
      props: {
        data: [
          { request_id: 'r1', ip_address: '8.8.8.8' },
          { request_id: 'r2', ip_address: '8.8.8.8' },
          { request_id: 'r3', ip_address: '1.1.1.1' },
        ],
        loading: false,
        columns: IP_COLUMNS,
      },
      global: { stubs: { DataTable: DataTableStubWithIp, Teleport: true } },
    })
    expect(wrapper.text()).toContain('usage.ipGeo.pending')
    const button = wrapper.find('button')
    expect(button.exists()).toBe(true)
    expect((button.element as HTMLButtonElement).disabled).toBe(false)
  })

  it('fetches deduplicated IPs from the current page when the batch button is clicked', async () => {
    ipGeoMocks.fetchBatch.mockResolvedValue(true)
    const wrapper = mount(UsageTable, {
      props: {
        data: [
          { request_id: 'r1', ip_address: '8.8.8.8' },
          { request_id: 'r2', ip_address: '8.8.8.8' },
          { request_id: 'r3', ip_address: '1.1.1.1' },
        ],
        loading: false,
        columns: IP_COLUMNS,
      },
      global: { stubs: { DataTable: DataTableStubWithIp, Teleport: true } },
    })
    await wrapper.find('button').trigger('click')
    expect(ipGeoMocks.fetchBatch).toHaveBeenCalledWith(['8.8.8.8', '1.1.1.1'])
    expect(wrapper.emitted('ipGeoBatchFailed')).toBeUndefined()
  })

  it('emits ipGeoBatchFailed when the batch request reports a network-level failure', async () => {
    ipGeoMocks.fetchBatch.mockResolvedValue(false)
    const wrapper = mount(UsageTable, {
      props: {
        data: [{ request_id: 'r1', ip_address: '8.8.8.8' }],
        loading: false,
        columns: IP_COLUMNS,
      },
      global: { stubs: { DataTable: DataTableStubWithIp, Teleport: true } },
    })
    await wrapper.find('button').trigger('click')
    expect(wrapper.emitted('ipGeoBatchFailed')).toHaveLength(1)
  })

  it('renders the address and its IpGeoCell region in two cells', () => {
    ipGeoMocks.getEntry.mockReturnValue({ status: 'success', label: 'CN · Guangdong · Shenzhen', detail: {} })
    const wrapper = mount(UsageTable, {
      props: {
        data: [{ request_id: 'r1', ip_address: '121.35.47.43' }],
        loading: false,
        columns: IP_COLUMNS,
      },
      global: { stubs: { DataTable: DataTableStubWithIp, Teleport: true } },
    })
    // the address in its column, the region in the next one
    expect(wrapper.get('[data-testid="usage-ip"]').text()).toBe('121.35.47.43')
    expect(wrapper.text()).toContain('CN · Guangdong · Shenzhen')
    expect(wrapper.get('[data-testid="usage-ip"]').text()).not.toContain('Shenzhen')
  })
})

// A DataTable stub that also renders cell-email (round 18: the e-mail column), so the deleted badge can be asserted.
const DataTableStubWithUser = {
  props: ['data'],
  template: `
    <div>
      <div v-for="row in data" :key="row.request_id">
        <slot name="cell-email" :row="row" />
        <slot name="cell-model" :row="row" :value="row.model" />
        <slot name="cell-reasoning_effort" :row="row" :value="row.reasoning_effort" />
        <slot name="cell-billing_mode" :row="row" />
        <slot name="cell-tokens" :row="row" />
        <slot name="cell-cost" :row="row" />
      </div>
    </div>
  `,
}

describe('admin UsageTable deleted-user badge', () => {
  it('renders deleted badge for a soft-deleted user row', () => {
    const row = {
      request_id: 'req-deleted-user-1',
      model: 'claude-3',
      user_id: 2,
      user: { id: 2, email: 'd@test.com', deleted_at: '2026-05-28T00:00:00Z' },
      actual_cost: 0,
      total_cost: 0,
      input_cost: 0,
      output_cost: 0,
      rate_multiplier: 1,
      input_tokens: 1,
      output_tokens: 1,
    }

    const wrapper = mount(UsageTable, {
      props: {
        data: [row],
        loading: false,
        columns: [{ key: 'email', label: 'Email' }],
      },
      global: {
        stubs: {
          DataTable: DataTableStubWithUser,
          Icon: true,
          Teleport: true,
        },
      },
    })

    // a small mark after the e-mail (round 18: the user id is a column of its own, not written here)
    expect(wrapper.get('[data-testid="usage-user-deleted"]').text()).toBe('Deleted')
    expect(wrapper.get('[data-testid="usage-user-email"]').text()).toBe('d@test.com')
    expect(wrapper.get('[data-testid="usage-user-cell"]').text()).not.toContain('#2')
  })

  it('does NOT render deleted badge for an active user row', () => {
    const row = {
      request_id: 'req-active-user-1',
      model: 'claude-3',
      user_id: 3,
      user: { id: 3, email: 'active@test.com', deleted_at: null },
      actual_cost: 0,
      total_cost: 0,
      input_cost: 0,
      output_cost: 0,
      rate_multiplier: 1,
      input_tokens: 1,
      output_tokens: 1,
    }

    const wrapper = mount(UsageTable, {
      props: {
        data: [row],
        loading: false,
        columns: [{ key: 'email', label: 'Email' }],
      },
      global: {
        stubs: {
          DataTable: DataTableStubWithUser,
          Icon: true,
          Teleport: true,
        },
      },
    })

    expect(wrapper.text()).not.toContain('Deleted')
    expect(wrapper.text()).toContain('active@test.com')
  })
})


describe('admin usage metric visibility', () => {
  const row = { ...baseImageRow, billing_mode: 'token', image_count: 0, input_tokens: 500, cache_read_tokens: 1500, output_tokens: 100, duration_ms: 3000, first_token_ms: 1000 }
  const mountMetrics = (props = {}, data = [row]) => mount(UsageTable, {
    props: { data, columns: [], ...props },
    global: { stubs: { DataTable: { props: ['data'], template: '<div><template v-for="row in data"><slot name="cell-tokens" :row="row"/><slot name="cell-latency" :row="row"/><slot name="cell-created_at" :row="row" :value="row.created_at"/></template></div>' }, Icon: true, Teleport: true } },
  })
  // Both metrics show in the request detail; the cache share in the Token cell's second line beside the cache read, the
  // rate in its own optional 输出速度 column (round 18, G1: never inside the latency cell); the settings decide them.
  it('hides both metrics by default for shared user rendering', async () => {
    const wrapper = mountMetrics()
    const detail = await openDetail(wrapper)
    expect(detail.find('[data-testid="usage-cache-hit-rate"]').exists()).toBe(false)
    expect(detail.find('[data-testid="usage-token-speed"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(' t/s')
    expect(wrapper.text()).not.toContain('Avg TPS')
  })
  it.each([[true,true],[true,false],[false,true],[false,false]])('obeys independent flags %s / %s', async (showCacheHitRate, showTokenSpeed) => {
    const wrapper = mountMetrics({ showCacheHitRate, showTokenSpeed })
    expect(wrapper.find('[data-testid="usage-cache-hit-rate"]').exists()).toBe(showCacheHitRate)
    // the latency cell never carries the rate (the 输出速度 column does, where the page adds it)
    expect(wrapper.find('[data-testid="usage-token-speed"]').exists()).toBe(false)
    if (showCacheHitRate) {
      const share = wrapper.get('[data-testid="usage-cache-hit-rate"]')
      expect(share.text()).toBe('75.0%')
      // one line with the cache read it is the share of: the cell's second (last) line
      const line = share.element.parentElement!
      expect(line.classList.contains('ut-fig__line')).toBe(true)
      expect(line.querySelector('[data-testid="usage-cache-read"]')).not.toBeNull()
      expect(wrapper.findAll('[data-testid="usage-token-cell"] .ut-fig__line')).toHaveLength(2)
    }
    const detail = await openDetail(wrapper)
    expect(detail.find('[data-testid="usage-cache-hit-rate"]').exists()).toBe(showCacheHitRate)
    expect(detail.find('[data-testid="usage-token-speed"]').exists()).toBe(showTokenSpeed)
    if (showCacheHitRate) {
      const percent = detail.get('[data-testid="usage-cache-hit-rate"]')
      expect(percent.text()).toBe('75.0%')
      expect(percent.element.previousElementSibling?.textContent).toBe('usage.cacheHitRate')
    }
    if (showTokenSpeed) expect(detail.get('[data-testid="usage-token-speed"]').text()).toBe('33.3 t/s')
    else expect(wrapper.text()).not.toContain(' t/s')
    await closeDetail(wrapper)
    // The token tip on hover is the original one: the share is in the cell, not repeated there.
    await wrapper.get('[data-testid="usage-token-tip"]').trigger('mouseenter')
    expect(wrapper.get('.fixed').find('[data-testid="usage-cache-hit-rate"]').exists()).toBe(false)
  })
  it('updates reactively after changing settings', async () => {
    const wrapper = mountMetrics({ showCacheHitRate: true, showTokenSpeed: true })
    const detail = await openDetail(wrapper)
    expect(detail.find('[data-testid="usage-token-speed"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="usage-cache-hit-rate"]').exists()).toBe(true)
    await wrapper.setProps({ showCacheHitRate: false, showTokenSpeed: false })
    expect(wrapper.find('[data-testid="usage-cache-hit-rate"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="usage-token-speed"]').exists()).toBe(false)
  })
  it('uses the same rate and explanation when first-token time is missing', async () => {
    const wrapper = mountMetrics({ showEndToEnd: true, showTokenSpeed: true }, [{ ...row, first_token_ms: null } as unknown as typeof row])
    const detail = await openDetail(wrapper)
    const speed = detail.get('[data-testid="usage-token-speed"]')
    expect(speed.text()).toBe('33.3 t/s')
    expect(speed.element.previousElementSibling?.getAttribute('title')).toBe('usage.outputTpsHint')
  })
  it('does not label media requests with token speed or cache rate', async () => {
    const wrapper = mountMetrics({ showCacheHitRate: true, showTokenSpeed: true }, [{ ...row, image_count: 2, billing_mode: 'image' }])
    const detail = await openDetail(wrapper)
    expect(detail.find('[data-testid="usage-cache-hit-rate"]').exists()).toBe(false)
    expect(detail.find('[data-testid="usage-token-speed"]').exists()).toBe(false)
  })
})

describe('admin usage latency: the user wait first', () => {
  const row = { ...baseImageRow, billing_mode: 'token', image_count: 0, duration_ms: 70_000, first_token_ms: 800, end_to_end_first_output_ms: 51_000 }
  const mountLatency = (props = {}, data: unknown[] = [row]) => mount(UsageTable, {
    props: { data: data as never[], columns: [], ...props },
    global: { stubs: { DataTable: { props: ['data'], template: '<div><template v-for="row in data"><div data-test="latency"><slot name="cell-latency" :row="row"/></div><slot name="cell-created_at" :row="row" :value="row.created_at"/></template></div>' }, Icon: true, Teleport: true } },
  })
  const cell = (w: ReturnType<typeof mountLatency>) => w.get('[data-test="latency"]')
  // The grid's labels and values in reading order (two per line; round 18: two lines, first token then duration).
  const parts = (w: ReturnType<typeof mountLatency>) => cell(w).findAll('[data-testid="usage-latency-cell"] > div > span').map((el) => el.text())

  // Owner, 2026-11-21: the original lines with short labels. Round 18 (G5, rows ≈ 60px; G3, one right edge): two lines,
  // the last attempt's first token and its duration, each graded; the user wait (end to end) is the request drawer's.
  // The labels' tips still say they are the last attempt's.
  it('shows the last first token and the duration graded in two lines; the user wait is the detail\'s', async () => {
    const wrapper = mountLatency({ showEndToEnd: true })
    expect(wrapper.find('[data-testid="usage-latency-e2e"]').exists()).toBe(false)
    const last = wrapper.get('[data-testid="usage-latency-last-attempt"]')
    expect(last.text()).toBe('800ms')
    expect(last.classes()).toContain('text-(--lat-good)')
    expect(wrapper.get('[data-testid="usage-latency-duration"]').classes()).toContain('text-(--lat-warn)')
    expect(parts(wrapper)).toEqual(['usage.latencyFirstToken', '800ms', 'usage.duration', '1m 10s'])
    expect(cell(wrapper).text()).not.toContain('usage.latencyLastAttempt')
    expect(cell(wrapper).text()).not.toContain('51.00s')
    const labels = cell(wrapper).findAll('[data-testid="usage-latency-cell"] > div > span:nth-child(odd)')
    expect(labels.map((l) => l.attributes('title'))).toEqual(['usage.latencyLastAttemptHint', 'usage.latencyLastAttemptDurationHint'])
    expect(wrapper.get('span[aria-hidden="true"]').classes()).toEqual(expect.arrayContaining(['from-(--lat-good-bar)', 'to-(--lat-warn-bar)']))
    // the block spans the cell: the bar on its left, the figures on the column's right edge
    expect(readFileSync(resolve(__dirname, '../UsageTable.vue'), 'utf8')).toMatch(/\.ut-lat__grid \{ margin-left: auto; \}/)
    const detail = await openDetail(wrapper)
    expect(detail.get('[data-testid="usage-detail-e2e"]').text()).toBe('51.00s')
  })

  it.each([
    [800, ['from-(--lat-good-bar)', 'to-(--lat-none-bar)']],
    [null, ['bg-(--lat-none-bar)']],
  ] as const)('shows missing duration in neutral colors with first-token value %s', async (firstTokenMs, expectedBar) => {
    const wrapper = mountLatency({ showEndToEnd: true }, [{ ...row, first_token_ms: firstTokenMs, duration_ms: null }])
    expect(wrapper.get('span[aria-hidden="true"]').classes()).toEqual(expect.arrayContaining([...expectedBar]))
    const detail = await openDetail(wrapper)
    const duration = detail.get('[data-testid="usage-detail-duration"]')
    expect(duration.element.previousElementSibling?.textContent).toBe('usage.latencyLastAttemptDuration')
    expect(duration.text()).toBe('—')
    expect(duration.classes()).toContain('tx-empty')
  })

  // Review item 9: each value stands on its own; a missing one is unknown, never filled from the other. The row and the
  // request detail judge it the same way.
  it.each([
    ['no end-to-end value', { end_to_end_first_output_ms: null, first_token_ms: 800 }, { e2e: null, last: '800ms' }],
    ['no last-attempt value', { end_to_end_first_output_ms: 51_000, first_token_ms: null }, { e2e: '51.00s', last: null }],
    ['neither', { end_to_end_first_output_ms: null, first_token_ms: null }, { e2e: null, last: null }]
  ])('shows each value or unknown with why on its own: %s', async (_, patch, expected) => {
    const wrapper = mountLatency({ showEndToEnd: true }, [{ ...row, ...patch }])
    const rowCell = cell(wrapper)
    const detail = await openDetail(wrapper)
    // Round 18: the end-to-end value is the detail's alone (the row has two lines); the last attempt's is in both.
    expect(rowCell.find('[data-testid="usage-latency-e2e"]').exists()).toBe(false)
    const pairs = [
      [[detail.get('[data-testid="usage-detail-e2e"]')], expected.e2e, 'usage.latencyEndToEndUnknownHint'],
      [[rowCell.get('[data-testid="usage-latency-last-attempt"]'), detail.get('[data-testid="usage-detail-first-token"]')], expected.last, 'usage.latencyLastAttemptUnknownHint'],
    ] as const
    for (const [els, value, hint] of pairs) {
      for (const el of els) {
        if (value) {
          expect(el.text()).toBe(value)
          expect(el.attributes('title')).toBeUndefined()
        } else {
          expect(el.text()).toBe('usage.latencyUnknown')
          expect(el.attributes('title')).toBe(hint)
        }
      }
    }
    if (!expected.last) expect(wrapper.get('span[aria-hidden="true"]').classes()).toContain('bg-(--lat-warn-bar)')
    expect(detail.get('[data-testid="usage-detail-duration"]').text()).toBe('1m 10s')
  })

  // Browser check #5: duration_ms is the last attempt's; on the admin page, under the user wait, it is named so.
  it('names the duration "last attempt" with why on the admin page, and keeps "total" without a tip on the user page', async () => {
    const label = (detail: Awaited<ReturnType<typeof openDetail>>) => detail.get('[data-testid="usage-detail-duration"]').element.previousElementSibling as HTMLElement
    const admin = mountLatency({ showEndToEnd: true })
    const adminLabel = label(await openDetail(admin))
    expect(adminLabel.textContent).toBe('usage.latencyLastAttemptDuration')
    expect(adminLabel.getAttribute('title')).toBe('usage.latencyLastAttemptDurationHint')
    const user = mountLatency()
    const userLabel = label(await openDetail(user))
    expect(userLabel.textContent).toBe('usage.latencyDuration')
    expect(userLabel.hasAttribute('title')).toBe(false)
  })

  // The cell has its two lines itself (no hover tip), the same short labels on both pages (round 18: "duration" for the
  // user page too, so the column fits its budget); the detail keeps every line with its full name.
  it.each([
    ['admin', { showEndToEnd: true, showTokenSpeed: true },
      ['usage.latencyFirstToken', '800ms', 'usage.duration', '1m 10s'],
      ['usage.latencyEndToEnd', '51.00s', 'usage.latencyLastAttempt', '800ms', 'usage.latencyLastAttemptDuration', '1m 10s', 'Avg TPS', '—']],
    ['user', { showTokenSpeed: true },
      ['usage.latencyFirstToken', '800ms', 'usage.duration', '1m 10s'],
      ['usage.latencyFirstToken', '800ms', 'usage.latencyDuration', '1m 10s', 'Avg TPS', '—']],
  ] as const)('lists the %s page\'s latency lines in the cell, with the full names in the detail', async (_, props, inCell, inDetail) => {
    const wrapper = mountLatency(props)
    expect(parts(wrapper)).toEqual(inCell)
    expect(wrapper.find('[data-testid="usage-latency-tip"]').exists()).toBe(false)
    const detail = await openDetail(wrapper)
    expect(detail.findAll('dt, dd').slice(0, inDetail.length).map((el) => el.text())).toEqual(inDetail)
  })

  // The user page's original lines: first token, total duration (each graded), average TPS; no admin-only figure or tip.
  it('keeps the first token on the shared user page, whose answer has no end-to-end value', async () => {
    const wrapper = mountLatency({ showTokenSpeed: true })
    expect(wrapper.find('[data-testid="usage-latency-e2e"]').exists()).toBe(false)
    expect(parts(wrapper)).toEqual(['usage.latencyFirstToken', '800ms', 'usage.duration', '1m 10s'])
    expect(wrapper.get('[data-testid="usage-latency-first-token"]').classes()).toContain('text-(--lat-good)')
    expect(wrapper.get('[data-testid="usage-latency-duration"]').classes()).toContain('text-(--lat-warn)')
    expect(cell(wrapper).find('[title]').exists()).toBe(false)
    const detail = await openDetail(wrapper)
    expect(detail.find('[data-testid="usage-detail-e2e"]').exists()).toBe(false)
    expect(detail.text()).toContain('Avg TPS')
    // No latency hint: the only tip left is the request ID's copy button (the user page shows that ID, not the upstream's).
    const tipped = detail.findAll('[title]')
    expect(tipped.length).toBeGreaterThan(0)
    expect(tipped.every((el) => el.element.closest('[data-testid="usage-detail-request_id"]') != null)).toBe(true)
    expect(detail.find('[data-testid="usage-detail-upstream_request_id"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('51.00s')
  })
})
