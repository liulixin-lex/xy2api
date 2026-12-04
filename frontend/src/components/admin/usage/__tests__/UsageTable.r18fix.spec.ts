// Round 18 fix pass (reviews R-logic / R-rules / R-render): the usage table's drill-down on fallback rows, the viewer
// contract, the upstream answer's colours, the phone's deleted-user mark and the click-to-filter button in a frozen cell.
const viewport = vi.hoisted(() => ({ phone: false }))
vi.mock('@/composables/useTableViewport', async () => {
  const { computed } = await vi.importActual<typeof import('vue')>('vue')
  return {
    useTableViewport: () => ({
      phone: computed(() => viewport.phone),
      tablet: computed(() => false),
      desktop: computed(() => !viewport.phone),
      coarse: computed(() => false),
    }),
  }
})
vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }),
}))

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import UsageTable from '../UsageTable.vue'
import { USER_FORBIDDEN_USAGE_KEYS, adminUsageColumns, userUsageColumns } from '../usageColumns'

/** Renders every column's cell slot, per row; the columns it was given are on the root. */
const DataTableStub = {
  props: ['columns', 'data'],
  template: `
    <div class="dt-stub" :data-keys="columns.map((c) => c.key).join(',')">
      <div v-for="row in data" :key="row.request_id" :data-row="row.request_id">
        <div v-for="col in columns" :key="col.key" :data-cell="col.key"><slot :name="'cell-' + col.key" :row="row" /></div>
      </div>
    </div>`,
}
const base = {
  model: 'gpt-6', actual_cost: 0.1, total_cost: 0.1, rate_multiplier: 1, input_tokens: 1, output_tokens: 1,
  cache_creation_tokens: 0, cache_read_tokens: 0, cache_creation_5m_tokens: 0, cache_creation_1h_tokens: 0, cache_ttl_overridden: false,
  user_id: 7, user: { id: 7, email: 'gone@example.com', deleted_at: '2026-11-01T00:00:00Z' },
}
const fallbackRow = { ...base, id: 1, request_id: 'fb', group_id: 20, group: { id: 20, name: 'Backup' }, origin_group_id: 10, origin_group_name: 'Main' }
const plainRow = { ...base, id: 2, request_id: 'plain', group_id: 10, group: { id: 10, name: 'Main' } }
const t = (k: string) => k

afterEach(() => {
  viewport.phone = false
})

function mountTable(props: Record<string, unknown>) {
  return mount(UsageTable, {
    props: { data: [fallbackRow, plainRow], loading: false, columns: [], ...props },
    global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
  })
}

describe('group drill-down on a fallback row (R-logic #2 / R-rules F1)', () => {
  const columns = adminUsageColumns(t, { tokenSpeed: false }).filter((c) => ['group', 'served_group'].includes(c.key))

  it('offers "only this group" on the serving group, never on the requested group of a fallback row', async () => {
    const w = mountTable({ viewer: 'admin', showFallbackOrigin: true, columns, picks: { group: { value: undefined } } })
    const fb = w.get('[data-row="fb"]')
    expect(fb.get('[data-cell="group"]').find('[data-testid="usage-pick-group"]').exists()).toBe(false)
    const served = fb.get('[data-cell="served_group"]').get('[data-testid="usage-pick-served-group"]')
    await served.trigger('click')
    expect(w.emitted('cellPick')).toEqual([['group', fallbackRow]])
    // an ordinary row is unchanged: its group cell offers it, its 服务分组 cell is empty
    const plain = w.get('[data-row="plain"]')
    expect(plain.get('[data-cell="group"]').find('[data-testid="usage-pick-group"]').exists()).toBe(true)
    expect(plain.get('[data-cell="served_group"]').find('[data-testid="usage-pick-served-group"]').exists()).toBe(false)
  })

  it('marks the serving group as filtered (the id the admin list filters by)', () => {
    const w = mountTable({ viewer: 'admin', showFallbackOrigin: true, columns, picks: { group: { value: 20 } } })
    expect(w.get('[data-row="fb"] [data-testid="usage-pick-served-group"]').classes()).toContain('is-on')
    expect(w.get('[data-row="plain"] [data-testid="usage-pick-group"]').classes()).not.toContain('is-on')
  })
})

describe('viewer contract (R-logic #12)', () => {
  it("drops every admin-only column for viewer='user', whatever keys are passed", () => {
    const all = adminUsageColumns(t, { tokenSpeed: false })
    const w = mountTable({ viewer: 'user', showUpstreamEndpoint: true, columns: all })
    const keys = w.get('.dt-stub').attributes('data-keys')!.split(',')
    for (const key of USER_FORBIDDEN_USAGE_KEYS) expect(keys).not.toContain(key)
    expect(keys).toEqual(expect.arrayContaining(['model', 'group', 'tokens', 'cost', 'created_at']))
    expect(w.find('[data-testid="usage-upstream-model"]').exists()).toBe(false)
    expect(w.find('[data-testid="upstream-reasoning-effort-cell"]').exists()).toBe(false)
    expect(w.find('[data-testid="usage-upstream-endpoint"]').exists()).toBe(false)
  })

  it('no user column is forbidden, and the admin page keeps its columns (the upstream endpoint only where shown)', () => {
    const userKeys = userUsageColumns(t, { tokenSpeed: true }).map((c) => c.key)
    expect(userKeys.filter((k) => USER_FORBIDDEN_USAGE_KEYS.has(k))).toEqual([])
    const all = adminUsageColumns(t, { tokenSpeed: false })
    const admin = mountTable({ viewer: 'admin', columns: all })
    expect(admin.get('.dt-stub').attributes('data-keys')).toBe(all.map((c) => c.key).join(','))
    const noEndpoint = mountTable({ viewer: 'admin', showUpstreamEndpoint: false, columns: all })
    expect(noEndpoint.get('.dt-stub').attributes('data-keys')).not.toContain('upstream_endpoint')
  })
})

describe('the upstream answer keeps its round-17 colours (R-rules F15)', () => {
  const columns = adminUsageColumns(t, { tokenSpeed: false }).filter((c) => c.key === 'upstream_model')
  const audited = (response: string) => ({ ...plainRow, request_id: response, upstream_model: 'claude-x-20250101', upstream_model_mismatch: true, upstream_response_model: response })

  it('mismatch: orange text on its orange wash (no error colour); variant: amber', () => {
    const w = mount(UsageTable, {
      props: { data: [audited('other-model'), audited('claude-x-latest')], loading: false, viewer: 'admin', columns },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    const mismatch = w.get('[data-row="other-model"] [data-testid="usage-model-audit"]')
    expect(mismatch.text()).toBe('usage.modelMismatch')
    expect(mismatch.classes()).toEqual(expect.arrayContaining(['text-orange-700', 'bg-orange-50', 'dark:text-orange-300', 'dark:bg-orange-500/10']))
    expect(mismatch.classes().join(' ')).not.toMatch(/alert|err/)
    const variant = w.get('[data-row="claude-x-latest"] [data-testid="usage-model-audit"]')
    expect(variant.text()).toBe('usage.modelVariant')
    expect(variant.classes()).toEqual(expect.arrayContaining(['text-amber-700', 'bg-amber-50', 'dark:text-amber-300', 'dark:bg-amber-500/10']))
  })
})

describe('the phone keeps the deleted-user mark in the frozen e-mail cell (R-rules F19)', () => {
  it('shows the small mark under a deleted user\'s address below 768px, and only for a deleted one', () => {
    viewport.phone = true
    const columns = adminUsageColumns(t, { tokenSpeed: false }).filter((c) => c.key === 'email')
    const alive = { ...plainRow, request_id: 'alive', user: { id: 8, email: 'here@example.com', deleted_at: null } }
    const w = mount(UsageTable, {
      props: { data: [plainRow, alive], loading: false, viewer: 'admin', columns },
      global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    })
    const cell = w.get('[data-row="plain"] [data-cell="email"]')
    expect(cell.find('[data-testid="usage-identity-user"]').exists()).toBe(true)
    expect(cell.get('[data-testid="usage-user-deleted"]').text()).toBe('admin.usage.userDeletedBadge')
    expect(w.get('[data-row="alive"]').find('[data-testid="usage-user-deleted"]').exists()).toBe(false)
  })
})

describe('click-to-filter in a frozen cell (R-render #1)', () => {
  it('anchors the button to the frozen cell\'s own right end, so it and its target stay inside the cell', () => {
    const src = readFileSync(resolve(__dirname, '../UsageTable.vue'), 'utf8')
    expect(src).toMatch(/\.ut-root td\.sticky-col \.ut-pick \{ position: static; \}/)
    expect(src).toMatch(/\.ut-root td\.sticky-col \.ut-pick__btn \{ left: auto; right: 4px; margin-left: 0; max-width: calc\(100% - 8px\); \}/)
    expect(src).toMatch(/\.ut-root td\.sticky-col \.ut-pick__btn::before \{ inset: -6px -2px; \}/)
  })
})
