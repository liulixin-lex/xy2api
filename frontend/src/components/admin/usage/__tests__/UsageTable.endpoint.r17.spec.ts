// Round 17 (owner: the endpoint column broke its own label, "入\n站:", and its paths mid-word, "streamGenerateCo\nntent").
// Round 18 (G1/G4): the inbound and the upstream path are a column each (入站端点 / 上游端点), with no label; each path
// breaks only after "/" or ":" (BreakText kind "path": unbreakable pieces with break marks between them), never inside
// a piece; the column's cap (wrap, usageColumns.ts) decides where it wraps.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import UsageTable from '../UsageTable.vue'
import { adminUsageColumns, userUsageColumns } from '../usageColumns'

vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const row = {
  id: 9, source: 'usage', result: 1, request_id: 'r-1', created_at: new Date().toISOString(),
  user_id: 12, user: { id: 12, email: 'alice@example.com' }, model: 'gemini-3-pro',
  inbound_endpoint: '/v1beta/models:streamGenerateContent', upstream_endpoint: '/v1/chat/completions',
}
const DataTableStub = {
  props: ['data'],
  template: `<div><div v-for="row in data" :key="row.id">
    <div class="in"><slot name="cell-inbound_endpoint" :row="row" :value="row.inbound_endpoint" /></div>
    <div class="up"><slot name="cell-upstream_endpoint" :row="row" :value="row.upstream_endpoint" /></div>
  </div></div>`
}
const mountRow = (props: Record<string, unknown>, data: Record<string, unknown> = row) =>
  mount(UsageTable, {
    props: { data: [data] as never, columns: [], viewer: 'admin', ...props },
    global: { stubs: { DataTable: DataTableStub, Icon: true, Teleport: true } },
    attachTo: document.body,
  })

/** A path cell's unbreakable pieces, in order (BreakText's .bt-seg). */
const pieces = (el: { findAll: (s: string) => Array<{ text: () => string }> }) => el.findAll('.bt-seg').map((p) => p.text())

enableAutoUnmount(afterEach)
afterEach(() => { document.body.innerHTML = '' })

describe('UsageTable endpoint columns (round 17 → round 18)', () => {
  it('writes each path in its own column, no label, breaking only after "/" or ":"', () => {
    const w = mountRow({})
    const inbound = w.get('.in [data-testid="usage-endpoint"]')
    const upstream = w.get('.up [data-testid="usage-upstream-endpoint"]')
    expect(pieces(inbound)).toEqual(['/v1beta/', 'models:', 'streamGenerateContent'])
    expect(pieces(upstream)).toEqual(['/v1/', 'chat/', 'completions'])
    // a break mark between pieces, no "入站:" label and no break-anywhere
    expect(inbound.findAll('.bt-br')).toHaveLength(2)
    expect(w.text()).not.toContain('usage.inbound')
    expect(w.html()).not.toContain('wrap-anywhere')
  })

  it('shows "—" for a missing path, and a single slash as one whole piece', () => {
    const missing = mountRow({}, { ...row, upstream_endpoint: '' })
    expect(missing.find('.up [data-testid="usage-upstream-endpoint"]').exists()).toBe(false)
    expect(missing.get('.up').text()).toBe('—')
    const root = mountRow({}, { ...row, inbound_endpoint: '/', upstream_endpoint: '/v1/messages' })
    expect(pieces(root.get('.in [data-testid="usage-endpoint"]'))).toEqual(['/'])
    expect(pieces(root.get('.up [data-testid="usage-upstream-endpoint"]'))).toEqual(['/v1/', 'messages'])
  })

  it('keeps each piece one unbreakable run, so a hyphen inside a piece is never a break (review, round 17)', () => {
    const w = mountRow({}, { ...row, inbound_endpoint: '/v1beta/models/production-gemini-regional-stream-endpoint:streamGenerateContent' })
    expect(pieces(w.get('.in [data-testid="usage-endpoint"]'))).toEqual(['/v1beta/', 'models/', 'production-gemini-regional-stream-endpoint:', 'streamGenerateContent'])
  })

  it('gives both endpoint columns a wrap cap; the admin list has the upstream one, the user list only the inbound one', () => {
    const t = (k: string) => k
    const admin = adminUsageColumns(t, { tokenSpeed: false })
    const user = userUsageColumns(t, { tokenSpeed: false })
    for (const key of ['inbound_endpoint', 'upstream_endpoint']) {
      const col = admin.find((c) => c.key === key)!
      expect(col.wrap).toBeGreaterThan(0)
      expect(col.wrap).toBeLessThanOrEqual(170)
    }
    expect(user.some((c) => c.key === 'inbound_endpoint')).toBe(true)
    expect(user.some((c) => c.key === 'upstream_endpoint')).toBe(false)
    expect(admin.some((c) => c.key === 'endpoint')).toBe(false)
    // the old one-cell grid and its label are gone
    const src = readFileSync(resolve(__dirname, '../UsageTable.vue'), 'utf8')
    expect(src).not.toMatch(/\.ut-ep\b/)
    expect(src).not.toContain('#cell-endpoint')
  })
})
