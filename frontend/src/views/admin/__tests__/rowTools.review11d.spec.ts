import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import RedeemView from '../RedeemView.vue'
import PromoCodesView from '../PromoCodesView.vue'
import AuditLogView from '../AuditLogView.vue'
import CopyValue from '@/features/prompt-audit/components/CopyValue.vue'
import { PageBarStub } from './accountsViewStubs'

const { redeemList, promoList, auditList } = vi.hoisted(() => ({ redeemList: vi.fn(), promoList: vi.fn(), auditList: vi.fn() }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    redeem: { list: redeemList, generate: vi.fn(), delete: vi.fn(), batchDelete: vi.fn(), batchUpdate: vi.fn(), exportCodes: vi.fn() },
    promo: { list: promoList, create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    audit: { list: auditList, clear: vi.fn() },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
  }
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn() }) }))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn().mockResolvedValue(true) }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const css = readFileSync(resolve(__dirname, '../../../components/admin/rowTools.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const DataTable = {
  props: ['columns', 'data'],
  template: '<table><tbody><tr v-for="row in data" :key="row.id" data-test="row"><td><slot name="cell-code" :row="row" :value="row.code" /></td><td><slot name="cell-actions" :row="row" /></td></tr></tbody></table>'
}
const stubs = { AppLayout: { template: '<div><slot /></div>' }, PageBar: PageBarStub, TablePageLayout: { template: '<div><slot name="table" /></div>' }, DataTable, Pagination: true, RedeemDrawer: true, PromoDrawer: true, BaseDialog: true, ConfirmDialog: true }

// Round 11 D1 (less noise): a row's secondary inline tools (copy, show password, a shortcut) are drawn only on the
// row's hover or keyboard focus where the pointer can hover; touch keeps them; a just-used or open one stays shown.
describe('quiet row tools (round 11 D1)', () => {
  it('hides the tools only for a hovering pointer and shows them on the row\'s hover and focus', () => {
    const media = css.match(/@media \(hover: hover\) and \(pointer: fine\) \{([\s\S]*)\}\s*$/)
    expect(media).not.toBeNull()
    const body = media![1]
    expect(body).toMatch(/\.row-tool \{[^}]*opacity: 0;/)
    expect(body).toMatch(/transition: opacity var\(--motion-fast\)/)
    const reveal = body.match(/([^{}]+)\{\s*opacity: 1;\s*\}/)![1].split(',').map((s) => s.trim())
    expect(reveal).toEqual(['tr:hover .row-tool', 'tr:focus-within .row-tool', '.row-tool:focus-visible', '.row-tool.is-done', '.row-tool.is-open'])
    // Outside the hover media nothing hides them (touch).
    expect(css.replace(media![0], '')).not.toMatch(/opacity/)
  })

  it('makes the copy button beside each redeem code a row tool', async () => {
    redeemList.mockResolvedValue({ items: [{ id: 1, code: 'CODE-1', type: 'balance', value: 1, status: 'unused', used_by: null, used_at: null, created_at: '2026-01-01T00:00:00Z', expires_at: null }], total: 1, page: 1, page_size: 20, pages: 1 })
    const w = mount(RedeemView, { global: { stubs } })
    await flushPromises()
    expect(w.get('[data-test="redeem-copy"]').classes()).toEqual(expect.arrayContaining(['cd-copy', 'row-tool']))
  })

  it('makes the copy button beside each promo code a row tool', async () => {
    promoList.mockResolvedValue({ items: [{ id: 2, code: 'WELCOME', bonus_amount: 5, max_uses: 10, used_count: 1, status: 'active', expires_at: null, notes: '', created_at: '2026-01-01T00:00:00Z' }], total: 1, page: 1, page_size: 20, pages: 1 })
    const w = mount(PromoCodesView, { global: { stubs } })
    await flushPromises()
    expect(w.get('[data-test="promo-copy"]').classes()).toEqual(expect.arrayContaining(['cd-copy', 'row-tool']))
  })

  it('keeps the prompt audit\'s copy button a row tool, shown while it reports the copy', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    const w = mount(CopyValue, { props: { value: 'a@example.com', label: 'Email' } })
    const button = w.get('[data-test="copy-value"]')
    expect(button.classes()).toContain('row-tool')
    expect(button.classes()).not.toContain('is-done')
    await button.trigger('click')
    await flushPromises()
    expect(w.get('[data-test="copy-value"]').classes()).toEqual(expect.arrayContaining(['row-tool', 'is-done']))
  })

  it('makes the audit log\'s open arrow a row tool: the whole row opens the entry', async () => {
    auditList.mockResolvedValue({ items: [{ id: 5, created_at: '2026-01-01T00:00:00Z', method: 'POST', path: '/api/v1/auth/login', action: 'auth.login', status_code: 200, duration_ms: 12, client_ip: '127.0.0.1', success: true }], total: 1, page: 1, page_size: 20, pages: 1 })
    const w = mount(AuditLogView, { global: { stubs } })
    await flushPromises()
    expect(w.get('[data-test="audit-open"]').classes()).toEqual(expect.arrayContaining(['ld-op', 'row-tool']))
  })
})

