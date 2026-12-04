import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { audit: { get } } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import AuditLogDrawer from '../AuditLogDrawer.vue'
import { breakPoints, auditStatusTone } from '../auditRows'
import { rangeQuery, shortLocal } from '../auditRange'

const row = {
  id: 7,
  created_at: '2026-11-29T02:31:36Z',
  actor_email: 'ops@example.test',
  actor_role: 'admin',
  auth_method: 'admin_api_key',
  credential_masked: 'ak-****9f',
  action: 'admin.support_tickets.summary.read',
  method: 'GET',
  path: '/api/v1/admin/support-tickets/summary',
  request_id: 'synthetic-1',
  client_ip: '127.0.0.1',
  user_agent: 'agent/1.0',
  status_code: 503,
  latency_ms: 58
}

describe('audit log pieces', () => {
  it('reads a preset window back from now and a custom one as given', () => {
    const now = Date.parse('2026-11-29T10:00:00Z')
    expect(rangeQuery('', '', '', now)).toEqual({})
    expect(rangeQuery('1h', '', '', now)).toEqual({ start_time: '2026-11-29T09:00:00.000Z' })
    const custom = rangeQuery('custom', '2026-11-28T09:30', '2026-11-29T09:30', now)
    expect(custom.start_time).toBe(new Date('2026-11-28T09:30').toISOString())
    expect(custom.end_time).toBe(new Date('2026-11-29T09:30').toISOString())
    expect(shortLocal('2026-11-28T09:30')).toBe('11-28 09:30')
  })

  it('wraps identifiers between their words and colours results by class', () => {
    expect(breakPoints('admin.support_tickets.read')).toEqual(['admin.', 'support_', 'tickets.', 'read'])
    expect(breakPoints('/api/v1')).toEqual(['/', 'api/', 'v1'])
    // Round 18 (G4): after a colon too — a Gemini entry spilled over the next column without a break after "models:".
    expect(breakPoints('/v1beta/models:streamGenerateContent')).toEqual(['/', 'v1beta/', 'models:', 'streamGenerateContent'])
    expect([200, 404, 503].map(auditStatusTone)).toEqual(['ok', 'back', 'error'])
  })

  it('shows the row at once, reads the record once for its body, and walks the page', async () => {
    get.mockResolvedValue({ ...row, request_body: '{"name":"x"}', extra: { query: 'a=1' } })
    const wrapper = mount(AuditLogDrawer, { attachTo: document.body, props: { open: true, log: row as never, ids: [6, 7, 8] } })
    expect(document.body.querySelector('[data-test="audit-drawer-title"]')!.textContent).toBe(row.action)
    expect(document.body.querySelector('[data-test="audit-drawer-head"]')!.textContent).toContain('503')
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith(7)
    expect(document.body.querySelector('[data-test="audit-drawer-body-json"]')!.textContent).toContain('"name": "x"')
    ;(document.body.querySelector('[aria-label="nav.nextItem"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('navigate')!.at(-1)).toEqual([8])
    // Back to the same record: no second read.
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})
