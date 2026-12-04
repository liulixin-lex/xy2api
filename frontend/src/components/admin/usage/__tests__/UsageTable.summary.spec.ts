// Usage records: the endpoint, token, cost and latency cells as they were before the mobile list plan (owner, 2026-11-21),
// the same in every width; the rest of the plan stays: one-line cells elsewhere and a per-row request detail dialog
// (click, Enter or Space) that shows only what the page may show.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import UsageTable from '../UsageTable.vue'
import { adminUsageColumns, userUsageColumns } from '../usageColumns'

vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
}))

const thisYear = new Date().getFullYear()
const createdAt = new Date(thisYear, 10, 20, 6, 54, 11).toISOString()

const row = {
  id: 9, source: 'usage', result: 1, switches: 0, request_id: 'r-1', created_at: createdAt,
  user_id: 12, user: { id: 12, email: 'alice@example.com', deleted_at: '2026-01-01T00:00:00Z' }, api_key: { id: 3, name: 'prod-key' },
  model: 'gpt-6.1-sol', upstream_model: 'gpt-6.1', account: { id: 1, name: 'acc-1' },
  input_tokens: 12345, output_tokens: 678, cache_read_tokens: 1500, cache_creation_tokens: 40,
  cache_creation_5m_tokens: 0, cache_creation_1h_tokens: 0, cache_ttl_overridden: false,
  input_cost: 0.01, output_cost: 0.002, cache_creation_cost: 0, cache_read_cost: 0.000345,
  actual_cost: 1234.012345, total_cost: 0.012345, rate_multiplier: 1, account_rate_multiplier: 0.5, account_stats_cost: 0.000474,
  billing_mode: 'token', image_count: 0, duration_ms: 3000, first_token_ms: 900, end_to_end_first_output_ms: 1200,
  inbound_endpoint: '/v1/messages', upstream_endpoint: '/v1/responses',
  group_id: 8, group: { id: 8, name: 'Backup' }, origin_group_id: 3, origin_group_name: 'Main',
}

// Round 18 (G1): one field a column (usageColumns.ts keys); the stub draws each column's cell slot.
const CELLS = ['email', 'user_id', 'api_key', 'account', 'result', 'switches', 'model', 'upstream_model', 'inbound_endpoint', 'upstream_endpoint',
  'group', 'served_group', 'tokens', 'cost', 'latency', 'created_at', 'actions']
const DataTableStub = {
  props: ['data'],
  template: `<div><div v-for="row in data" :key="row.id" :data-row="row.id">
    ${CELLS.map((key) => `<div data-cell="${key}"><slot name="cell-${key}" :row="row" :value="row.${key}" /></div>`).join('')}
  </div></div>`
}

// The admin page always lists the e-mail column (it marks the page that may show admin-only detail).
const ADMIN = { viewer: 'admin', showEndToEnd: true, showFallbackOrigin: true, showTokenSpeed: true, showCacheHitRate: true, columns: [{ key: 'email', label: 'Email' }] }
const USER = { viewer: 'user', showAccountBilling: false, showUpstreamEndpoint: false, showTokenSpeed: true, showCacheHitRate: true }

function mountTable(props: Record<string, unknown>, data: unknown[] = [row]) {
  return mount(UsageTable, {
    props: { data: data as never, columns: [], ...props },
    global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    attachTo: document.body,
  })
}

const cell = (w: ReturnType<typeof mountTable>, key: string) => w.get(`[data-cell="${key}"]`)

/** A matchMedia answering by width (min-width queries) and by primary input: a touch-first device has no hover. */
const setMedia = (width: number, mouseFirst: boolean) => vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
  const min = /min-width:\s*(\d+)px/.exec(query)
  return {
    matches: query.includes('hover: hover') ? mouseFirst : min ? width >= Number(min[1]) : true, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList
})
// Most tests open the request detail from "Details" beside the time: they render a touch-first desktop, which has it.
beforeEach(() => { setMedia(1280, false) })

// Each test's dialogs leave the shared overlay stack with their wrapper (focus return reads the stack).
enableAutoUnmount(afterEach)
afterEach(() => { document.body.innerHTML = '' })

describe('UsageTable cells', () => {
  // Round 9 (owner, 11-29): the original Token and cost cells. Input ↓ and output ↑ on one line, the cache read and write
  // on the next, then the cache share; the breakdown tip on the small icon. Round 13 (owner, 12-01): the cache read and
  // its share in the console's cache violet, the write in coral (styles/inkTiers.css).
  // Round 18 (G5, the owner: rows from 99px to about 60px): two lines at most — input and output, then the cache read
  // beside its share; the cache write is the tip's and the drawer's. The tip's mark sits left of the figures (G3).
  it('lists input and output, then the cache read and its share, in two lines; the cache write is the tip\'s', () => {
    const tokens = cell(mountTable(ADMIN), 'tokens').get('[data-testid="usage-token-cell"]')
    const lines = tokens.findAll('.ut-fig__line').map((line) => line.text())
    expect(lines).toEqual(['12,345678', expect.stringMatching(/^1\.5K[\d.]+%$/)])
    expect(tokens.element.firstElementChild?.getAttribute('data-testid')).toBe('usage-token-tip')
    expect(tokens.get('[data-testid="usage-cache-read"]').text()).toBe('1.5K')
    expect(tokens.get('[data-testid="usage-cache-read"] span').classes()).toEqual(['tok-cache-ink'])
    expect(tokens.get('[data-testid="usage-cache-read"] svg').classes()).toContain('tok-cache')
    expect(tokens.get('[data-testid="usage-cache-hit-rate"]').classes()).toEqual(['tok-cache-ink'])
    expect(tokens.find('[data-testid="usage-cache-creation"]').exists()).toBe(false)
    expect(tokens.get('[data-testid="usage-token-tip"] > span').classes()).toEqual(expect.arrayContaining(['h-4', 'w-4']))
  })

  it('writes the charged cost in green with six decimals, the account cost "A $…" in orange on its own line in 11px', () => {
    const admin = cell(mountTable(ADMIN), 'cost')
    // Round 18: two lines on the column's right edge, the tier-detail mark on their left
    const charged = admin.get('[data-testid="usage-cost-cell"] .ut-fig__lines > .ut-fig__line:first-child')
    expect(admin.get('[data-testid="usage-cost-cell"]').element.firstElementChild?.getAttribute('data-testid')).toBe('usage-tier-details')
    expect(charged.text()).toContain('$1,234.012345')
    // The site's paid green (styles/status.css .amt-paid → --amt-paid): -700 in light, which keeps 4.5:1 under a
    // hovered or selected row, where text-green-600 sat at exactly 4.50:1.
    expect(charged.get('span').classes()).toContain('amt-paid')
    expect(charged.get('span').classes()).not.toContain('text-green-600')
    expect(charged.find('[data-testid="usage-account-billed"]').exists()).toBe(false)
    const billed = admin.get('[data-testid="usage-account-billed"]')
    expect(billed.text()).toBe('A $0.000237')
    expect(billed.classes()).toEqual(expect.arrayContaining(['text-[12px]', 'amt-account']))
    const user = cell(mountTable(USER), 'cost')
    expect(user.find('[data-testid="usage-account-billed"]').exists()).toBe(false)
    expect(user.text()).not.toContain('A $')
  })

  // Round 18 (G1): the requested and the upstream model a column each, 12px; the inbound and the upstream endpoint too,
  // with no label. The user list has neither upstream column (userUsageColumns).
  it('puts the requested and the upstream model, and the inbound and the upstream endpoint, in columns of their own', () => {
    const admin = mountTable(ADMIN)
    const steps = cell(admin, 'model').get('[data-testid="usage-model-steps"]')
    expect(steps.text()).toBe('gpt-6.1-sol')
    expect(steps.classes()).toContain('text-xs')
    expect(cell(admin, 'upstream_model').get('[data-testid="usage-upstream-model"]').text()).toBe('gpt-6.1')
    expect(cell(admin, 'upstream_model').get('[data-testid="usage-upstream-model"]').classes()).toContain('text-xs')
    expect(cell(mountTable(USER), 'model').get('[data-testid="usage-model-steps"]').text()).toBe('gpt-6.1-sol')
    expect(cell(admin, 'inbound_endpoint').text()).toBe('/v1/messages')
    expect(cell(admin, 'upstream_endpoint').text()).toBe('/v1/responses')
    expect(admin.text()).not.toContain('usage.inbound')
    const userKeys = userUsageColumns((k) => k, { tokenSpeed: true }).map((c) => c.key)
    expect(userKeys).toContain('inbound_endpoint')
    expect(userKeys).not.toContain('upstream_endpoint')
    expect(userKeys).not.toContain('upstream_model')
  })

  // Round 13 (as upstream): every billing mode in its colour, the default (by token, or none) green. Round 13 (owner,
  // 12-01: "token 列的输入输出箭头也应该着色区分"): the in arrow green, the out arrow blue, their figures in the value tier.
  it('colours every billing mode, the default too, and the token arrows in / out apart', () => {
    const BillingStub = { props: ['data'], template: '<div><div v-for="row in data" :key="row.id"><slot name="cell-billing_mode" :row="row" /></div></div>' }
    const modes = mount(UsageTable, {
      props: { data: [
        { ...row, id: 1, billing_mode: 'token' },
        { ...row, id: 2, billing_mode: null },
        { ...row, id: 3, billing_mode: 'per_request' },
        { ...row, id: 4, billing_mode: 'video' },
      ] as never, columns: [], ...ADMIN },
      global: { stubs: { DataTable: BillingStub, Icon: true, Teleport: true } },
    })
    const tags = modes.findAll('[data-testid="usage-billing-mode"]')
    expect(tags.map((t) => t.classes())).toEqual(Array(4).fill(['cat-tag']))
    expect(tags.map((t) => t.attributes('data-cat'))).toEqual(['7', '7', '6', '8'])
    const tokens = cell(mountTable(ADMIN), 'tokens')
    for (const [id, tone] of [['usage-token-in-arrow', 'tok-in'], ['usage-token-out-arrow', 'tok-out']]) {
      const arrow = tokens.get(`[data-testid="${id}"]`)
      expect(arrow.classes()).toContain(tone)
      expect(arrow.classes().filter((c) => /^(dark:)?text-/.test(c))).toEqual([])
      expect(arrow.element.nextElementSibling?.className).toBe('tx-1')
    }
  })

  // Round 11 D1 wrote a shared path once under a label naming both. Round 18 (G1): each endpoint is its own column, so a
  // request that went upstream on the path it came in on reads the same path in both (trimmed); a missing one is "—".
  it('writes each endpoint in its own column, trimmed, and "—" for a missing one', () => {
    const same = mountTable(ADMIN, [{ ...row, upstream_endpoint: ' /v1/messages ' }])
    expect(cell(same, 'inbound_endpoint').text()).toBe('/v1/messages')
    expect(cell(same, 'upstream_endpoint').text()).toBe('/v1/messages')
    const unknown = mountTable(ADMIN, [{ ...row, upstream_endpoint: '' }])
    expect(cell(unknown, 'upstream_endpoint').get('[data-test="cell-empty"]').text()).toBe('—')
  })

  // Round 18 (G1): the account alone; the request's result and its account switches are columns of their own. The group
  // stays one capsule (platform mark, name, rate); a fallback is a small mark after it, the serving group its own column.
  it('keeps the account alone, the result and switches apart, and the group capsule with its fallback mark', () => {
    const wrapper = mountTable(ADMIN, [{ ...row, result: 2, switches: 1 }])
    expect(cell(wrapper, 'account').text()).toBe('acc-1')
    expect(cell(wrapper, 'account').find('[data-testid="usage-request-marks"]').exists()).toBe(false)
    const result = cell(wrapper, 'result').get('[data-testid="usage-result"]')
    expect(result.text()).toBe('admin.usage.resultRescued')
    expect(result.attributes('data-tone')).toBe('warn')
    expect(cell(wrapper, 'switches').get('[data-testid="usage-switches"]').text()).toBe('1')
    const group = cell(wrapper, 'group').get('[data-testid="usage-group"]')
    expect(group.text()).toContain('Main')
    // round 11 (reference two): the group is one pill — the platform's icon and colour, the name, the rate block
    expect(group.get('.group-badge').exists()).toBe(true)
    expect(group.find('[data-testid="usage-fallback-marker"]').exists()).toBe(true)
    expect(cell(wrapper, 'served_group').get('[data-testid="usage-served-group"]').text()).toContain('Backup')
  })

  it('shows this year\'s time without the year, next to the row\'s Details button on a touch-first desktop', () => {
    // Round 18 (D10): the time over its date, two short lines
    const time = cell(mountTable(ADMIN), 'created_at')
    expect(time.get('[data-testid="usage-time"]').findAll(':scope > span').map((el) => el.text())).toEqual(['06:54:11', '11-20'])
    expect(time.text()).not.toContain('#9')
    expect(time.get('button').text()).toBe('usage.requestDetail.button')
  })

  // A mouse-first desktop (one with a touch screen too) shows only the time: a row click opens the detail, the cells
  // and their hover tips carry the breakdown, and the cost icon opens tier details. The keyboard reaches the detail
  // through a button that takes no room and rings the time while focused (review item 16).
  it.each([1280, 1920])('shows only the time on a mouse-first desktop, with a keyboard-only detail button (%ipx)', async (width) => {
    vi.restoreAllMocks()
    setMedia(width, true)
    const wrapper = mountTable(ADMIN)
    expect(cell(wrapper, 'created_at').get('[data-testid="usage-time"]').findAll(':scope > span').map((el) => el.text())).toEqual(['06:54:11', '11-20'])
    const buttons = cell(wrapper, 'created_at').findAll('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.classes()).toEqual(['usage-detail-quiet'])
    expect(buttons[0]!.attributes('aria-haspopup')).toBe('dialog')
    expect(cell(wrapper, 'cost').find('[data-testid="usage-tier-details"]').exists()).toBe(true)
    await buttons[0]!.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="usage-request-detail"]').exists()).toBe(true)
  })

  // Round 18 (G4): the e-mail and the key name wrap inside their column's cap (Column.wrap: 180 / 150px, DataTable's box)
  // at their natural points only (BreakText), at every width from 768px; no 240px class of their own any more.
  it('wraps the e-mail and the API key inside their column caps, at natural points only', () => {
    const t = (k: string) => k
    expect(adminUsageColumns(t, { tokenSpeed: false }).find((c) => c.key === 'email')!.wrap).toBe(180)
    expect(userUsageColumns(t, { tokenSpeed: false }).find((c) => c.key === 'api_key')!.wrap).toBe(150)
    const userCell = cell(mountTable(ADMIN), 'email').get('[data-testid="usage-user-cell"]')
    const keyCell = cell(mountTable(USER), 'api_key').get('[data-testid="usage-key-name"]')
    expect(userCell.get('.bt').classes()).toContain('bt--email')
    expect(keyCell.get('.bt').classes()).toContain('bt--slug')
    for (const el of [userCell, keyCell]) expect(el.html()).not.toMatch(/max-lg:max-w-\[240px\]|anywhere/)
  })

  // The shared empty cell (mobile list plan, copy): one light "—", the unknown endpoint's too (round 18: no label).
  it('shows the shared light dash for an empty account, group and endpoint', () => {
    const wrapper = mountTable(USER, [{ ...row, account: null, inbound_endpoint: '', group: null, group_id: null, origin_group_id: null }])
    for (const key of ['account', 'group', 'inbound_endpoint']) {
      expect(cell(wrapper, key).get('[data-test="cell-empty"]').text()).toBe('—')
    }
  })
})

describe('UsageTable request detail', () => {
  it('opens from a named native button and closes with Escape', async () => {
    const wrapper = mountTable(ADMIN)
    const button = cell(wrapper, 'created_at').get('button')
    // A native button: Enter and Space press it like a click, and it stays in the Tab order.
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('tabindex')).toBeUndefined()
    expect(button.attributes('aria-haspopup')).toBe('dialog')
    expect(button.attributes('aria-label')).toBe('usage.requestDetail.open:{"time":"11-20 06:54:11"}')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)

    await button.trigger('click')
    await nextTick()
    const dialog = wrapper.get('[role="dialog"]')
    expect(dialog.attributes('aria-modal')).toBe('true')
    expect(wrapper.get(`#${dialog.attributes('aria-labelledby')}`).text()).toBe('usage.requestDetail.title')
    expect(dialog.get('[data-testid="usage-request-detail-time"]').text()).toBe(`${thisYear}-11-20 06:54:11`)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('lists the admin page\'s full breakdown: user wait, last attempt, account billing, upstream endpoint, fallback', async () => {
    const wrapper = mountTable(ADMIN)
    await cell(wrapper, 'created_at').get('button').trigger('click')
    const detail = wrapper.get('[data-testid="usage-request-detail"]')
    expect(detail.get('[data-testid="usage-detail-e2e"]').text()).toBe('1.20s')
    expect(detail.get('[data-testid="usage-detail-first-token"]').text()).toBe('900ms')
    expect(detail.get('[data-testid="usage-detail-duration"]').text()).toBe('3.00s')
    expect(detail.get('[data-testid="usage-token-speed"]').text()).toBe('226.0 t/s')
    expect(detail.text()).toContain('admin.usage.cacheReadTokens')
    expect(detail.text()).toContain('1,500')
    expect(detail.get('[data-testid="usage-cache-hit-rate"]').text()).toBe('10.8%')
    expect(detail.text()).toContain('usage.accountBilled')
    expect(detail.text()).toContain('$0.000237')
    expect(detail.get('[data-testid="usage-detail-upstream-endpoint"]').text()).toContain('/v1/responses')
    expect(detail.get('[data-testid="usage-detail-fallback"]').text()).toBe('admin.resilience.usage.fallback:{"group":"Backup"}')
    expect(detail.get('[data-testid="usage-detail-model"]').text()).toBe('gpt-6.1-sol → gpt-6.1')
  })

  it('shows the admin what a compensated row took off the bill and what awaits settlement, at the procurement cost', async () => {
    const compensated = {
      ...row, supplier_cost_estimate: 0.000111,
      metering_adjustment: { v: 1, adjustments: [
        { kind: 'openai_voluntary_compensation', amount: 0.0021, estimated_amount: 0.003 },
        { kind: 'openai_voluntary_compensation_pending', amount: 0, estimated_amount: 0.0009 }
      ] }
    }
    const wrapper = mountTable(ADMIN, [compensated])
    await cell(wrapper, 'created_at').get('button').trigger('click')
    const detail = wrapper.get('[data-testid="usage-request-detail"]')
    expect(detail.get('[data-testid="usage-compensation-credited"]').text()).toContain('−$0.002100')
    expect(detail.get('[data-testid="usage-compensation-pending"]').text()).toContain('$0.000900')
    expect(detail.text()).toContain('$0.000111')
    expect(detail.text()).not.toContain('$0.000237')

    const user = mountTable(USER, [compensated])
    await cell(user, 'created_at').get('button').trigger('click')
    expect(user.find('[data-testid="usage-compensation-credited"]').exists()).toBe(false)
    expect(user.find('[data-testid="usage-compensation-pending"]').exists()).toBe(false)
  })

  it.each([
    ['full_chain_cost_unknown', '$0.000000'],
    ['pricing_unavailable', '—'],
  ])('shows a pending voucher priced at zero as $0 and an unpriced one as a dash (%s)', async (reason, shown) => {
    const pending = { ...row, metering_adjustment: { v: 1, adjustments: [{ kind: 'openai_voluntary_compensation_pending', amount: 0, estimated_amount: 0, reason }] } }
    const wrapper = mountTable(ADMIN, [pending])
    await cell(wrapper, 'created_at').get('button').trigger('click')
    expect(wrapper.get('[data-testid="usage-compensation-pending"]').text()).toBe(`admin.usage.compensationPending${shown}`)
  })

  it('projects the user page: no account billing, upstream endpoint, fallback or user wait, even if the answer has them', async () => {
    const wrapper = mountTable(USER)
    await cell(wrapper, 'created_at').get('button').trigger('click')
    const detail = wrapper.get('[data-testid="usage-request-detail"]')
    expect(detail.text()).not.toContain('usage.accountBilled')
    expect(detail.text()).not.toContain('usage.accountMultiplier')
    expect(detail.find('[data-testid="usage-detail-upstream-endpoint"]').exists()).toBe(false)
    expect(detail.text()).not.toContain('/v1/responses')
    expect(detail.find('[data-testid="usage-detail-fallback"]').exists()).toBe(false)
    expect(detail.text()).not.toContain('admin.resilience.usage.fallback')
    expect(detail.text()).not.toContain('Main')
    expect(detail.find('[data-testid="usage-detail-e2e"]').exists()).toBe(false)
    expect(detail.text()).not.toContain('1.20s')
    expect(detail.text()).toContain('usage.userBilled')
    expect(detail.text()).toContain('usage.inboundEndpoint')
  })

  it('says a request without a bill was not billed, with its result, and invents no token counts', async () => {
    const unbilled = { ...row, id: 4, source: 'unbilled', result: 3, actual_cost: null, total_cost: null, input_tokens: null, output_tokens: null }
    const wrapper = mountTable(ADMIN, [unbilled])
    await cell(wrapper, 'created_at').get('button').trigger('click')
    const detail = wrapper.get('[data-testid="usage-request-detail"]')
    expect(detail.get('[data-testid="usage-detail-unbilled"]').text().replace(/\s+/g, ' ')).toBe('— usage.requestDetail.unbilled · admin.usage.resultFailed')
    expect(detail.text()).not.toContain('usage.tierDetails.title')
    expect(detail.text()).not.toContain('usage.userBilled')
    expect(detail.text()).not.toContain('admin.usage.inputTokens')
  })
})

describe('UsageTable on the shared table layout (B)', () => {
  const setPhone = (phone: boolean) => vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: query.includes('hover: hover') ? false : query.includes('min-width') ? !phone : true, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }) as unknown as MediaQueryList)
  afterEach(() => { vi.restoreAllMocks() })

  // Owner ruling: one line on a phone (rows near 53px, about ten a screen); the id and the deleted mark are in the detail.
  // Review: the email is a 40px-high target (a pseudo-element), and the detail opens from the frozen right column.
  it('makes the admin page\'s first column a one-line identity cell on a phone, the email still opening the balance', async () => {
    setPhone(true)
    const wrapper = mountTable({ ...ADMIN, columns: [{ key: 'email', label: 'Email' }, { key: 'account', label: 'Account' }, { key: 'created_at', label: 'Time' }] })
    const email = cell(wrapper, 'email').get('[data-testid="usage-identity-user"]')
    expect(email.text()).toBe('alice@example.com')
    expect(email.classes()).toEqual(expect.arrayContaining(['relative', 'before:absolute', 'before:-inset-y-3']))
    // Text is never cut (redesign): the whole email wraps in the frozen column, before its "@" first, then at a "."
    // (round 18: BreakText, never anywhere).
    const text = email.get('.bt')
    expect(text.classes()).toContain('bt--email')
    expect(text.findAll('.bt-part').map((p) => p.text())).toEqual(['alice', '@example.com'])
    expect(text.html()).not.toMatch(/anywhere|truncate/)
    expect(cell(wrapper, 'email').text()).not.toContain('#12')
    await email.trigger('click')
    expect(wrapper.emitted('userClick')).toEqual([[12, 'alice@example.com']])
    // Only the frozen first column: the API key is a plain cell here.
    expect(cell(wrapper, 'api_key').find('[data-test="table-identity"]').exists()).toBe(false)
    // What the second line carried is in the row's detail.
    await cell(wrapper, 'actions').get('button').trigger('click')
    const user = wrapper.get('[data-testid="usage-detail-user"]')
    expect(user.get('dt').text()).toBe('admin.usage.user')
    expect(user.findAll('dd > span').map((el) => el.text())).toEqual(['alice@example.com', '#12', '· admin.usage.userDeletedBadge'])
  })

  it('opens tier details from the frozen row action with the cost column hidden, and returns to the row detail', async () => {
    setPhone(true)
    const wrapper = mountTable({ ...USER, columns: [{ key: 'api_key', label: 'Key' }] }, [{
      ...row, service_tier_details: { version: 1, settled_tier: 'ultrafast', price_revision: 'private-card' }
    }])
    await cell(wrapper, 'actions').get('button').trigger('click')
    const trigger = wrapper.get<HTMLButtonElement>('[data-testid="usage-request-detail"] section button')
    expect(trigger.text()).toBe('usage.tierDetails.title')
    trigger.element.focus()
    await trigger.trigger('click')
    const dialogs = wrapper.findAll('[role="dialog"]')
    expect(dialogs).toHaveLength(2)
    const tierDialog = dialogs.find(dialog => dialog.get('h3').text() === 'usage.tierDetails.title')!
    expect(tierDialog.text()).toContain('usage.serviceTierUltrafast')
    expect(tierDialog.text()).not.toContain('private-card')
    // Escape is a separate input after the opening click has finished.
    await new Promise(resolve => setTimeout(resolve, 0))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1)
    expect(document.activeElement).toBe(trigger.element)
  })

  it('names no user in the user page\'s detail', async () => {
    const wrapper = mountTable({ ...USER, columns: [{ key: 'api_key', label: 'Key' }, { key: 'created_at', label: 'Time' }] })
    await cell(wrapper, 'created_at').get('button').trigger('click')
    expect(wrapper.find('[data-testid="usage-detail-user"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="usage-request-detail"]').text()).not.toContain('alice@example.com')
  })

  it('makes the user page\'s API key the identity cell on a phone, and keeps the one-line cells from 768px', () => {
    setPhone(true)
    const phone = mountTable({ ...USER, columns: [{ key: 'api_key', label: 'Key' }, { key: 'model', label: 'Model' }] })
    expect(cell(phone, 'api_key').get('[data-test="table-identity"]').text()).toBe('prod-key')
    vi.restoreAllMocks()
    setPhone(false)
    const wide = mountTable({ ...ADMIN, columns: [{ key: 'email', label: 'Email' }] })
    expect(cell(wide, 'email').find('[data-test="table-identity"]').exists()).toBe(false)
    expect(cell(wide, 'email').text()).toContain('alice@example.com')
  })
})

// Review fixes (mobile list plan, step 1 review): items 3, 5, 8 and the adopted suggestions on the detail.
describe('UsageTable after review', () => {
  const setWidth = (width: number) => vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query)
    return {
      matches: query.includes('hover: hover') ? false : min ? width >= Number(min[1]) : true, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
  })
  afterEach(() => { vi.restoreAllMocks() })

  it.each([390, 834])('puts "Details" in a frozen right column below 1024px (%ipx), not beside the time', async (width) => {
    setWidth(width)
    const wrapper = mountTable(ADMIN)
    expect(cell(wrapper, 'created_at').find('button').exists()).toBe(false)
    const button = cell(wrapper, 'actions').get('[data-testid="usage-detail-open"]')
    expect(button.attributes('aria-label')).toBe('usage.requestDetail.open:{"time":"11-20 06:54:11"}')
    expect(button.classes()).toEqual(expect.arrayContaining(['h-10', 'w-10']))
    await button.trigger('click')
    expect(wrapper.find('[data-testid="usage-request-detail"]').exists()).toBe(true)
  })

  it('names the actions column "Details" below 1024px and adds none from 1024px', () => {
    const ColumnsStub = { props: ['data', 'columns'], template: '<div />' }
    const mountWith = () => mount(UsageTable, {
      props: { data: [row] as never, ...ADMIN },
      global: { stubs: { DataTable: ColumnsStub, Icon: true, Teleport: true } },
    })
    setWidth(834)
    expect(mountWith().findComponent(ColumnsStub).props('columns').map((c: { key: string }) => c.key)).toEqual(['email', 'actions'])
    vi.restoreAllMocks()
    setWidth(1280)
    expect(mountWith().findComponent(ColumnsStub).props('columns').map((c: { key: string }) => c.key)).toEqual(['email'])
  })

  it('flips a hover tip to the left of its icon, and keeps it inside the viewport, when it would leave on the right', async () => {
    const wrapper = mountTable(ADMIN)
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1100)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120)
    const trigger = cell(wrapper, 'tokens').get('[data-testid="usage-token-tip"]')
    vi.spyOn(trigger.element, 'getBoundingClientRect').mockReturnValue({ left: 1070, right: 1086, top: 580, bottom: 596, width: 16, height: 16, x: 1070, y: 580, toJSON: () => ({}) } as DOMRect)
    await trigger.trigger('mouseenter')
    await nextTick()
    await nextTick()
    const tip = wrapper.get('.fixed')
    expect(tip.attributes('style')).toContain('left: 862px') // 1070 - 8 - 200
    expect(tip.attributes('style')).toContain('top: 532px') // 600 - 8 - 120 / 2
    expect(tip.find('.left-full').exists()).toBe(true)
    expect(tip.find('.right-full').exists()).toBe(false)
  })

  it('hides the hover-only token icon on touch screens, where the drawer carries it; the latency cell has no tip', () => {
    const wrapper = mountTable(ADMIN)
    expect(cell(wrapper, 'tokens').get('[data-testid="usage-token-tip"]').classes()).toContain('[@media(hover:none)]:hidden')
    expect(cell(wrapper, 'latency').find('.group').exists()).toBe(false)
  })

  // Owner's desk is mouse plus touch screen (any-pointer: coarse): only a touch primary pointer gets the 40px target, the
  // icon itself stays the original 16px everywhere.
  it('keeps the tier details icon 16px, with a 40px target only for a touch primary pointer', () => {
    const button = cell(mountTable(ADMIN), 'cost').get('button[data-testid="usage-tier-details"]')
    expect(button.classes()).toEqual(expect.arrayContaining(['h-4', 'w-4', '[@media(pointer:coarse)]:before:-inset-3']))
    expect(button.classes().some((c) => c.includes('any-pointer'))).toBe(false)
    expect(button.classes()).not.toContain('[@media(hover:none)]:hidden')
  })

  it('lists account and rescue marks, API key, IP, copyable request IDs and UA on the admin page', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
    const wrapper = mountTable(ADMIN, [{ ...row, result: 2, switches: 1, ip_address: '203.0.113.7', upstream_request_id: 'up-9', user_agent: 'curl/8' }])
    await cell(wrapper, 'created_at').get('button').trigger('click')
    const detail = wrapper.get('[data-testid="usage-request-detail"]')
    expect(detail.get('[data-testid="usage-detail-account"] dd').findAll('span').map((el) => el.text()))
      .toEqual(['acc-1', 'admin.usage.resultRescued', 'admin.usage.switches:{"n":1}'])
    expect(detail.get('[data-testid="usage-detail-api-key"] dd').text()).toBe('prod-key')
    expect(detail.get('[data-testid="usage-detail-ip"] dd').text()).toBe('203.0.113.7')
    expect(detail.get('[data-testid="usage-detail-user-agent"] dd').text()).toBe('curl/8')
    expect(detail.get('[data-testid="usage-detail-request_id"]').text()).toContain('r-1')
    await detail.get('[data-testid="usage-detail-copy-request_id"]').trigger('click')
    await detail.get('[data-testid="usage-detail-copy-upstream_request_id"]').trigger('click')
    expect(writeText.mock.calls).toEqual([['r-1'], ['up-9']])
    // Browser acceptance, item 7, and the review after it, item 4: each copy button is a 40×40 box in its own 40px row,
    // no target reaching past the button (the targets overlapped, and one stuck out past the body's edge).
    for (const key of ['request_id', 'upstream_request_id']) {
      // 40px high and 8px from the row before: the two 40×40 buttons are 8px apart.
      expect(detail.get(`[data-testid="usage-detail-${key}"]`).classes()).toEqual(expect.arrayContaining(['min-h-10', '!mt-2']))
      const copy = detail.get(`[data-testid="usage-detail-copy-${key}"]`).classes()
      expect(copy).toEqual(expect.arrayContaining(['h-10', 'w-10', 'justify-end']))
      expect(copy.some((c) => c.startsWith('before:') || /^-m[xy]?-|^-m[trbl]-/.test(c))).toBe(false)
    }
  })

  // Re-review: the user page is projected by role everywhere (cells, tips, detail): the model and reasoning effort asked
  // for only; its detail shows the request ID (users quote it when reporting a problem), never the upstream one.
  it('shows the user page the model and effort asked for only, its request ID, and no account or upstream ID', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
    const synthetic = {
      ...row, result: 2, switches: 1, upstream_model_mismatch: true, upstream_response_model: 'gpt-6.1-x',
      model_mapping_chain: 'gpt-6.1-sol→gpt-6.1', reasoning_effort: 'medium', upstream_reasoning_effort: 'xhigh', upstream_request_id: 'up-9',
    }
    const ModelStub = { props: ['data'], template: '<div><div v-for="row in data" :key="row.id"><div data-cell="model"><slot name="cell-model" :row="row" /></div><div data-cell="reasoning_effort"><slot name="cell-reasoning_effort" :row="row" /></div><div data-cell="created_at"><slot name="cell-created_at" :row="row" :value="row.created_at" /></div></div></div>' }
    const wrapper = mount(UsageTable, {
      props: { data: [synthetic] as never, columns: [{ key: 'api_key', label: 'Key' }], ...USER },
      global: { stubs: { DataTable: ModelStub, Icon: true, Teleport: true } },
      attachTo: document.body,
    })
    const model = wrapper.get('[data-cell="model"]')
    expect(model.get('[data-testid="usage-model-steps"]').text()).toBe('gpt-6.1-sol')
    expect(model.text()).not.toContain('gpt-6.1-x')
    expect(wrapper.get('[data-cell="reasoning_effort"]').text()).not.toContain('→')
    await wrapper.get('[data-cell="created_at"] button').trigger('click')
    const detail = wrapper.get('[data-testid="usage-request-detail"]')
    expect(detail.get('[data-testid="usage-detail-model"]').text()).toBe('gpt-6.1-sol')
    expect(detail.text()).not.toContain('gpt-6.1-x')
    expect(detail.text()).not.toContain('→ XHigh')
    for (const id of ['usage-detail-account', 'usage-detail-upstream_request_id', 'usage-detail-user']) {
      expect(detail.find(`[data-testid="${id}"]`).exists()).toBe(false)
    }
    expect(detail.get('[data-testid="usage-detail-api-key"] dd').text()).toBe('prod-key')
    expect(detail.get('[data-testid="usage-detail-request_id"]').text()).toContain('r-1')
    await detail.get('[data-testid="usage-detail-copy-request_id"]').trigger('click')
    expect(writeText).toHaveBeenCalledWith('r-1')
  })

  // Review item 5: buckets that cover part of the cache creation are listed under its known total.
  it('keeps the cache-creation total when only part of it was reported by TTL bucket', async () => {
    const partial = { ...row, cache_creation_tokens: 450, cache_creation_5m_tokens: 100, cache_creation_1h_tokens: 20, anthropic_cache_ttl_policy: '1h' }
    const wrapper = mountTable(ADMIN, [partial])
    await cell(wrapper, 'created_at').get('button').trigger('click')
    const detail = wrapper.get('[data-testid="usage-request-detail"]')
    expect(detail.get('[data-testid="usage-cache-creation-total"]').text()).toBe('admin.usage.cacheCreationTokens450')
    expect(detail.get('[data-testid="usage-cache-creation-5m"]').text()).toContain('100')
    expect(detail.get('[data-testid="usage-cache-creation-1h"]').text()).toContain('20')
    expect(detail.get('[data-testid="usage-cache-creation-5m"]').classes()).toContain('pl-3')
    expect(detail.text()).toContain('usage.anthropicCacheTTL.partialDetail')
    // Fully reported: the two buckets alone, as before.
    const full = mountTable(ADMIN, [{ ...partial, cache_creation_tokens: 120 }])
    await cell(full, 'created_at').get('button').trigger('click')
    expect(full.find('[data-testid="usage-cache-creation-total"]').exists()).toBe(false)
    expect(full.get('[data-testid="usage-cache-creation-5m"]').classes()).not.toContain('pl-3')
  })
})

// Re-review fixes (items 2–4).
describe('UsageTable after the re-review', () => {
  // A matchMedia whose answers change with the width and tell their listeners (vueuse's useMediaQuery listens).
  const media = (() => {
    let width = 1280
    const lists: { query: string; listeners: Set<(e: { matches: boolean }) => void> }[] = []
    // A touch device (an iPad turning from portrait to landscape): no hover.
    const matches = (query: string) => { if (query.includes('hover: hover')) return false; const min = /min-width:\s*(\d+)px/.exec(query); return min ? width >= Number(min[1]) : true }
    return {
      install() {
        vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
          const entry = { query, listeners: new Set<(e: { matches: boolean }) => void>() }
          lists.push(entry)
          return {
            get matches() { return matches(query) }, media: query, onchange: null,
            addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => entry.listeners.add(fn),
            removeEventListener: (_: string, fn: (e: { matches: boolean }) => void) => entry.listeners.delete(fn),
            addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
          } as unknown as MediaQueryList
        })
      },
      set(next: number) {
        width = next
        for (const entry of lists) for (const fn of entry.listeners) fn({ matches: matches(entry.query) })
      },
    }
  })()
  afterEach(() => { vi.restoreAllMocks() })

  it('keeps the details column 44px wide with a name for screen readers only, below 1024px', () => {
    media.install()
    media.set(834)
    const ColumnsStub = { props: ['data', 'columns'], template: '<div><span data-test="actions-header"><slot name="header-actions" /></span></div>' }
    const wrapper = mount(UsageTable, { props: { data: [row] as never, ...ADMIN }, global: { stubs: { DataTable: ColumnsStub, Icon: true, Teleport: true } } })
    const actions = wrapper.findComponent(ColumnsStub).props('columns').find((c: { key: string }) => c.key === 'actions')
    expect(actions.class.split(' ')).toEqual(expect.arrayContaining(['w-11', 'min-w-11', '!px-0']))
    // The header's words never widen or clip in the column: its icon, named by aria-label for screen readers.
    const header = wrapper.get('[data-test="actions-header"] [data-testid="usage-detail-header"]')
    expect(header.attributes('role')).toBe('img')
    expect(header.attributes('aria-label')).toBe('usage.requestDetail.button')
    expect(header.text()).toBe('')
    expect(wrapper.find('[data-test="actions-header"] .sr-only').exists()).toBe(false)
  })

  it('gives the tablet\'s email a 40px-high target too', () => {
    media.install()
    media.set(834)
    const email = cell(mountTable(ADMIN), 'email').get('[data-testid="usage-user-email"]')
    // Round 18: the .ut-email button's ::before reaches 10px above and below the address (a 40px-high target)
    expect(email.classes()).toContain('ut-email')
    expect(readFileSync(resolve(__dirname, '../UsageTable.vue'), 'utf8')).toMatch(/\.ut-email::before \{ content: ""; position: absolute; inset: -10px 0; \}/)
    // Written in full (redesign): the email wraps where it must, never an ellipsis.
    expect(email.text()).toBe('alice@example.com')
    expect(email.classes()).not.toContain('truncate')
  })

  // Re-review: opened at 834px from the frozen column, closed at 1180px: focus goes back to the same row's button.
  it('returns focus to the same row\'s details button after the detail crossed 1024px', async () => {
    media.install()
    media.set(834)
    const ColumnsStub = {
      props: ['data', 'columns', 'rowKey'],
      template: `<div><div v-for="r in data" :key="rowKey(r)"><div v-for="col in columns" :key="col.key"><slot :name="'cell-' + col.key" :row="r" :value="r[col.key]" /></div></div></div>`,
    }
    const rows = [row, { ...row, id: 10 }, { ...row, id: 11 }]
    const wrapper = mount(UsageTable, {
      props: { data: rows as never, ...ADMIN, columns: [{ key: 'email', label: 'Email' }, { key: 'created_at', label: 'Time' }] },
      global: { stubs: { DataTable: ColumnsStub, Icon: true, Teleport: true } },
      attachTo: document.body,
    })
    const opener = wrapper.findAll('[data-testid="usage-detail-open"]')[1]
    expect(opener.attributes('data-row-key')).toBe('usage:10')
    ;(opener.element as HTMLElement).focus()
    await opener.trigger('click')
    await nextTick()
    media.set(1180)
    await nextTick()
    expect(wrapper.findAll('[data-testid="usage-detail-open"]').map((b) => b.text())).toEqual(Array(3).fill('usage.requestDetail.button'))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    await nextTick()
    expect((document.activeElement as HTMLElement | null)?.getAttribute('data-row-key')).toBe('usage:10')
    wrapper.unmount()
  })
})

// Review after acceptance, item 3: the usage tables' own "Fetch regions" button is 40px high on touch too, its row
// losing its padding there so the row keeps its 40px (as the errors tables' toolbar).
describe('UsageTable IP lookup bar on touch', () => {
  it('gives the batch button 40px on a coarse pointer', () => {
    const wrapper = mountTable({ ...ADMIN, columns: [{ key: 'email', label: 'Email' }, { key: 'ip_address', label: 'IP' }, { key: 'ip_geo', label: 'Region' }] }, [{ ...row, ip_address: '203.0.113.7' }])
    expect(wrapper.get('[data-testid="usage-ip-geo-toolbar"]').classes()).toEqual(expect.arrayContaining(['py-2', '[@media(pointer:coarse)]:py-0']))
    expect(wrapper.get('[data-testid="usage-ip-geo-batch"]').classes()).toContain('[@media(pointer:coarse)]:min-h-10')
  })
})
