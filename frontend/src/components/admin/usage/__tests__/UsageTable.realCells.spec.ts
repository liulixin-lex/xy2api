// Review 9, suggestion 1: the usage list through the real DataTable (real rows and td, not a slot stand-in), styled by
// the app's compiled CSS and the components' own scoped CSS, so a cell's final white-space and colour are read the way
// the browser resolves them. Widths and wrapping themselves need layout (jsdom has none): the report measures those in
// Chrome.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import UsageTable from '../UsageTable.vue'
import DataTable from '@/components/common/DataTable.vue'
import BreakText from '@/components/common/BreakText.vue'
import { adminUsageColumns, userUsageColumns } from '../usageColumns'
import { applyAppStyles, contrast, MEASURED_PAPER, over, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

/** Review 9 #3's long values: a 126-character e-mail and a 110-character key name. */
const LONG_EMAIL = 'long.mailbox.name.'.repeat(7).slice(0, 114) + '@example.com'
const LONG_KEY = `prod-${'shared-ingest-'.repeat(8)}`.slice(0, 110)

const row = {
  id: 9, source: 'usage', result: 1, switches: 0, request_id: 'r-1', created_at: '2026-11-20T06:54:11Z',
  user_id: 12, user: { id: 12, email: LONG_EMAIL }, api_key: { id: 3, name: LONG_KEY },
  model: 'gpt-6.1-sol', account: { id: 1, name: 'acc-1' },
  input_tokens: 12345, output_tokens: 678, cache_read_tokens: 0, cache_creation_tokens: 0,
  cache_creation_5m_tokens: 0, cache_creation_1h_tokens: 0, cache_ttl_overridden: false,
  input_cost: 0.01, output_cost: 0.002, cache_creation_cost: 0, cache_read_cost: 0,
  actual_cost: 0.012345, total_cost: 0.012345, rate_multiplier: 1, account_rate_multiplier: 0.4, account_stats_cost: 0.005,
  billing_mode: 'token', image_count: 0, duration_ms: 3000, first_token_ms: 900,
  inbound_endpoint: '/v1/messages', group_id: 8, group: { id: 8, name: 'Main' }
}

// Round 18: the pages' own column definitions (one field each, with their wrap caps), the key shown on both.
const pick = (cols: Array<{ key: string }>, keys: string[]) => cols.filter((c) => keys.includes(c.key))
const ADMIN_COLUMNS = pick(adminUsageColumns((k) => k, { tokenSpeed: false }), ['email', 'api_key', 'account', 'model', 'tokens', 'cost', 'latency', 'created_at'])
const USER_COLUMNS = pick(userUsageColumns((k) => k, { tokenSpeed: false }), ['api_key', 'model', 'tokens', 'cost', 'latency', 'created_at'])

/** A viewport `width` px wide with a mouse (min-width queries by width; no coarse pointer). */
const setWidth = (width: number) => vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
  const min = /min-width:\s*(\d+)px/.exec(query)
  const max = /max-width:\s*(\d+)px/.exec(query)
  return {
    matches: query.includes('pointer: coarse') ? false : min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : true,
    media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()
  } as unknown as MediaQueryList
})

let remove: (() => void) | undefined
afterEach(() => {
  remove?.()
  remove = undefined
  document.body.innerHTML = ''
  setTheme('light')
  vi.restoreAllMocks()
})

async function mountTable(props: Record<string, unknown>) {
  const w = mount(UsageTable, {
    props: { data: [row] as never, ...props },
    global: { stubs: { Icon: true, Teleport: true } },
    attachTo: document.body
  })
  await w.vm.$nextTick()
  remove = await applyAppStyles({
    files: ['components/admin/usage/usage.css'],
    sfc: [['components/admin/usage/UsageTable.vue', UsageTable], ['components/common/DataTable.vue', DataTable], ['components/common/BreakText.vue', BreakText]]
  })
  return w
}

describe('UsageTable real cells: long identities wrap only at their natural points (review 9 #3, round 18 G4)', () => {
  // Inside the real td (white-space: nowrap) a column with a wrap cap puts its content in a .dt-wrap box (normal
  // white-space, the cap as max-width); the value is a BreakText that breaks only at its natural points (an e-mail before
  // its "@", then at "."; a key at a space, "-", "_" or "."), never anywhere.
  it.each([900, 1440])('admin at %ipx: the e-mail wraps in its capped box, at its natural points only', async (width) => {
    setWidth(width)
    const w = await mountTable({ viewer: 'admin', columns: ADMIN_COLUMNS })
    const td = w.get('tbody tr td').element
    expect(getComputedStyle(td).whiteSpace).toBe('nowrap')
    expect(td.classList.contains('sticky-col')).toBe(true)
    const email = w.get('[data-testid="usage-user-email"]')
    expect(email.element.textContent).toBe(LONG_EMAIL)
    const box = td.querySelector<HTMLElement>('.dt-wrap')!
    expect(box).not.toBeNull()
    expect(box.style.maxWidth).toMatch(/^calc\(180px \+ var\(--dt-boost-\d+, 0px\)\)$/)
    expect(getComputedStyle(box).whiteSpace).toBe('normal')
    const bt = email.get('.bt').element
    expect(bt.classList.contains('bt--email')).toBe(true)
    expect(getComputedStyle(bt).wordBreak).toBe('keep-all')
    expect(getComputedStyle(bt).overflowWrap).not.toBe('anywhere')
    // the local part and the domain are two blocks: the line breaks before the "@" first
    expect(email.findAll('.bt-part').map((p) => p.text())).toEqual([LONG_EMAIL.slice(0, LONG_EMAIL.indexOf('@')), LONG_EMAIL.slice(LONG_EMAIL.indexOf('@'))])
    // the key name, a column further, wraps in its own 150px box, at its natural points only
    const keyTd = w.findAll('tbody tr td')[1].element
    expect(keyTd.querySelector<HTMLElement>('.dt-wrap')!.style.maxWidth).toMatch(/^calc\(150px \+ var\(--dt-boost-\d+, 0px\)\)$/)
    const key = w.get('[data-testid="usage-key-name"] .bt')
    expect(key.element.textContent).toBe(LONG_KEY)
    expect(key.classes()).toContain('bt--slug')
    expect(key.classes()).not.toContain('table-identity-box')
  })

  it('user page at 900px: the key name wraps inside the frozen first cell, and the row keeps its detail entry', async () => {
    setWidth(900)
    const w = await mountTable({ viewer: 'user', columns: USER_COLUMNS, showAccountBilling: false })
    const cells = w.findAll('tbody tr td')
    expect(cells[0].element.classList.contains('sticky-col')).toBe(true)
    expect(cells[0].element.querySelector<HTMLElement>('.dt-wrap')!.style.maxWidth).toMatch(/^calc\(150px \+ var\(--dt-boost-\d+, 0px\)\)$/)
    const key = cells[0].get('[data-testid="usage-key-name"] .bt')
    expect(key.element.textContent).toBe(LONG_KEY)
    expect(getComputedStyle(key.element).wordBreak).toBe('keep-all')
    // Below 1024px the frozen right column holds the row's "Details".
    const last = cells[cells.length - 1]
    expect(last.element.classList.contains('sticky-col-right')).toBe(true)
    expect(last.find('button').exists()).toBe(true)
  })
})

// Review 9 #7: the account charge reads on every row. Round 14 (the owner: 「原版的字体颜色比较淡，你的版本过深，对比度和饱和度
// 过高」): the account-charge orange is the cost orange's -600 step (--amt-account: var(--m-cost-ink)), ≈ 4:1 on the light
// paper, so 3.3:1 or more on the paper and every row state in light (at most ≈ 5:1 on the paper); 7:1 or more in dark.
// Round 16 (the owner of dark: 「太亮了，会晃眼」; port upstream's colours): the dark orange is upstream's -400 level
// (#fb9048), 6.5:1 or more on the paper and every row state. Round 17 (「方案二」): one notch calmer (oklch .695 .105 52),
// 5.6:1 or more (6.8 on the paper, 5.63 on a ticked row under the pointer).
describe('UsageTable real cells: the account charge reads on every row (review 9 #7, round 14; round 16 dark)', () => {
  it.each<Theme>(['light', 'dark'])('%s: "A $…" in the account-charge orange, on the paper and every row state', async (theme) => {
    setWidth(1440)
    setTheme(theme)
    const w = await mountTable({ viewer: 'admin', columns: ADMIN_COLUMNS })
    const billed = w.get('[data-testid="usage-account-billed"]').element
    const root = getComputedStyle(document.documentElement)
    const got = textColor(billed)
    expect(sameColor(got, parseColor(root.getPropertyValue('--amt-account')))).toBe(true)
    expect(sameColor(got, parseColor(root.getPropertyValue('--m-cost-ink'))), 'the cost orange').toBe(true)
    const paper = MEASURED_PAPER[theme]
    if (theme === 'light') expect(contrast(got, paper), 'light, not round 13\'s deep orange').toBeLessThanOrEqual(5.2)
    // The row's own backgrounds: hover, ticked, ticked under the pointer (tokens over the paper).
    const states = ['--color-bg-row-hover', '--color-bg-selected', '--color-bg-selected-hover'].map((token) => over(parseColor(root.getPropertyValue(token)), paper))
    for (const bg of [paper, ...states]) expect(contrast(got, bg), `on ${bg.map(Math.round)}`).toBeGreaterThanOrEqual(theme === 'light' ? 3.3 : 5.6)
  })
})
