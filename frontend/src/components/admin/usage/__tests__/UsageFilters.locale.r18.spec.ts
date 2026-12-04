// R18 fix (R-logic #17): the filter options are labelled in the language shown now — a locale switch relabels the
// selects and the header pickers (no label captured once in setup), and the loaded groups stay apart from the
// localised "all groups" choice.
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

const locale = vi.hoisted(() => ({ current: null as null | { value: 'zh' | 'en' } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => `${locale.current!.value}:${key}` }) }
})
vi.mock('@/api/admin', () => ({
  adminAPI: {
    usage: { searchUsers: vi.fn().mockResolvedValue([]), searchApiKeys: vi.fn().mockResolvedValue([]) },
    groups: { list: vi.fn().mockResolvedValue({ items: [{ id: 3, name: 'Main' }, { id: 4, name: 'Backup' }] }) },
    dashboard: { getModelStats: vi.fn().mockResolvedValue({ models: [] }) },
    accounts: { list: vi.fn().mockResolvedValue({ items: [] }) },
  },
}))

import UsageFilters from '../UsageFilters.vue'

describe('UsageFilters — options follow the locale', () => {
  it('relabels every static option and the "all groups" choice, keeping the loaded groups', async () => {
    locale.current = ref<'zh' | 'en'>('zh')
    const w = mount(UsageFilters, {
      props: {
        modelValue: { start_date: '', end_date: '' },
        exporting: false,
        startDate: '2026-05-01',
        endDate: '2026-05-28',
        showActions: false,
        modelOptions: [],
      },
      global: { stubs: { Select: true, Teleport: true } },
    })
    await flushPromises()
    const options = () => (w.vm as unknown as { fieldOptions: Record<string, { value: unknown; label: string }[]> }).fieldOptions
    const fields = ['request_type', 'native_compaction_v2', 'billing_type', 'billing_mode', 'result', 'upstream_model_mismatch', 'group_id', 'model']
    for (const f of fields) expect(options()[f][0].label.startsWith('zh:'), f).toBe(true)
    expect(options().group_id.map((o) => o.value)).toEqual([null, 3, 4])
    expect(options().request_type.map((o) => o.label)).toContain('zh:usage.stream')

    locale.current.value = 'en'
    await flushPromises()
    for (const f of fields) expect(options()[f][0].label.startsWith('en:'), f).toBe(true)
    expect(options().request_type.map((o) => o.label)).toContain('en:usage.stream')
    expect(options().request_type.map((o) => o.label).some((l) => l.startsWith('zh:'))).toBe(false)
    // the groups loaded from the server are kept as they are, after the relabelled "all groups"
    expect(options().group_id).toEqual([
      { value: null, label: 'en:admin.usage.allGroups' },
      { value: 3, label: 'Main' },
      { value: 4, label: 'Backup' },
    ])
  })
})
