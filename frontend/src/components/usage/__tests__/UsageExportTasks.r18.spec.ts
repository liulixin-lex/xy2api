// Round 18 (G1/G3): the export tasks a table — format, created, state, rows (right-aligned), snapshot, then the actions at
// the right; a failed task's reason on its own line under it (it used to stack everything in one left block).
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import UsageExportTasks from '../UsageExportTasks.vue'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, te: () => true, locale: ref('en') }),
}))
const tasks = ref([
  { id: 'a', format: 'csv', status: 'succeeded', phase: null, created_at: '2026-12-01T08:00:00Z', total_rows: 12000, processed_rows: 12000, snapshot_at: '2026-12-01T08:00:05Z', error_code: null },
  { id: 'b', format: 'xlsx', status: 'failed', phase: null, created_at: '2026-12-01T09:00:00Z', total_rows: null, processed_rows: 30, snapshot_at: null, error_code: 'EXPORT_TIMEOUT' },
])
vi.mock('@/composables/useUsageExports', () => ({
  useUsageExports: () => ({
    tasks, total: ref(2), page: ref(1), loading: ref(false), busy: ref(false), pendingAction: ref(null), error: ref(null),
    waiting: ref(false), create: vi.fn(), refresh: vi.fn(), action: vi.fn(),
  }),
}))

describe('UsageExportTasks columns', () => {
  it('writes each task field in its own column, the rows right-aligned, the reason under a failed task', () => {
    const wrapper = mount(UsageExportTasks, { props: { scope: 'user' } })
    const table = wrapper.get('[data-testid="export-tasks"]')
    expect(table.findAll('thead th').map((th) => th.text())).toEqual([
      'usageExports.cols.format', 'usageExports.cols.created', 'usageExports.cols.status', 'usageExports.cols.rows', 'usageExports.cols.snapshot', '', 'common.actions',
    ])
    const rows = table.findAll('tbody tr')
    expect(rows).toHaveLength(3)
    const first = rows[0].findAll('td')
    expect(first[0].text()).toBe('CSV')
    expect(first[2].text()).toBe('usageExports.states.succeeded')
    expect(first[3].text()).toBe((12000).toLocaleString())
    expect(first[3].classes()).toContain('is-num')
    expect(rows[1].findAll('td')[4].text()).toBe('—')
    expect(rows[2].text()).toBe('usageExports.errors.EXPORT_TIMEOUT')
  })
})
