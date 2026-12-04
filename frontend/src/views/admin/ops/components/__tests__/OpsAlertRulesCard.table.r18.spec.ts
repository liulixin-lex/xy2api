import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, shallowMount } from '@vue/test-utils'
import { ref } from 'vue'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('vue-i18n')>(),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('@vueuse/core', async (importOriginal) => ({ ...(await importOriginal<typeof import('@vueuse/core')>()), useMediaQuery: () => ref(true) }))
vi.mock('@/api', () => ({ adminAPI: { groups: { getAll: vi.fn().mockResolvedValue([{ id: 3, name: 'GPT-企业专线（不降智）', platform: 'openai' }]) } } }))
vi.mock('@/api/admin/ops', () => ({
  opsAPI: {
    listAlertRules: vi.fn().mockResolvedValue([
      { id: 1, name: 'CPU high', description: 'on the API nodes', enabled: true, metric_type: 'cpu_usage_percent', operator: '>', threshold: 90, window_minutes: 5, sustained_minutes: 3, cooldown_minutes: 30, severity: 'P1', notify_email: true, updated_at: '2026-11-11T00:00:00Z', filters: {} },
      { id: 2, name: 'Group errors', description: '', enabled: false, metric_type: 'group_error_rate', operator: '>=', threshold: 8.5, window_minutes: 15, sustained_minutes: 5, cooldown_minutes: 60, severity: 'P0', notify_email: false, updated_at: '', filters: { group_id: 3 } }
    ])
  }
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
enableAutoUnmount(afterEach)

import OpsAlertRulesCard from '../OpsAlertRulesCard.vue'

/* Round 18 (G1, G2, G3): the alert rules are a table, one field a column; the figures right-aligned; the description and
   the last change are read in the editor; the blank before the actions takes the room the columns leave. */
describe('alert rules table (round 18)', () => {
  it('writes one field a column, the minute counts right-aligned, the blank before the actions', async () => {
    const w = shallowMount(OpsAlertRulesCard, {
      global: { stubs: { BaseDialog: true, SettingsSection: { template: '<section><slot name="actions" /><slot /></section>' }, BreakText: false } }
    })
    await flushPromises()
    const table = w.get('[data-test="ops-alert-rules-table"]')
    expect(table.classes()).toContain('ops-tbl--fit')
    const heads = table.findAll('thead th')
    expect(heads.map((th) => th.attributes('data-col') ?? th.classes().join(' '))).toEqual(['name', 'severity', 'condition', 'group', 'window', 'sustained', 'cooldown', 'state', 'notify', 'ops-fill', 'ops-act'])
    expect(heads.filter((th) => th.classes().includes('is-num')).map((th) => th.attributes('data-col'))).toEqual(['window', 'sustained', 'cooldown'])
    const [second, first] = table.findAll('tbody tr') // newest (highest id) first
    const cell = (tr: typeof first, col: string) => tr.get(`td[data-col="${col}"]`).text().replace(/\u200b/g, '')
    expect(cell(first, 'name')).toBe('CPU high') // the description and the last change are not in the name's cell
    expect(cell(first, 'severity')).toBe('P1')
    expect(cell(first, 'window')).toBe('5')
    expect(cell(first, 'cooldown')).toBe('30')
    expect(first.get('td[data-col="window"]').classes()).toContain('is-num')
    expect(cell(first, 'group')).toBe('admin.ops.alertRules.form.allGroups')
    expect(cell(second, 'group')).toContain('GPT-企业专线（不降智）')
    expect(w.text()).not.toContain('on the API nodes')
  })
})
