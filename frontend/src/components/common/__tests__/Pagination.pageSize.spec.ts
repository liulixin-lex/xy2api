import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import Pagination from '../Pagination.vue'

// Round 11 (P3 → P1, shared pager): a page size the configured list lacks (a request for 12 a page, a saved
// preference) is one of the choices, so the per-page select shows it instead of its placeholder.

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key) })
}))
enableAutoUnmount(afterEach)

const SelectStub = { name: 'Select', props: ['modelValue', 'options'], template: '<div class="select-stub" />' }
const mountPager = (pageSize: number) =>
  mount(Pagination, { props: { page: 1, pageSize, total: 200 }, global: { stubs: { Icon: true, Select: SelectStub } } })

describe('Pagination per-page choices', () => {
  it('offers a page size outside the configured list, so the select shows it', () => {
    for (const select of mountPager(12).findAllComponents(SelectStub)) {
      const values = (select.props('options') as { value: number }[]).map((o) => o.value)
      expect(values).toContain(12)
      expect(values).toContain(select.props('modelValue'))
    }
  })

  it('keeps the configured list as it is when the size is one of them', () => {
    const select = mountPager(20).findAllComponents(SelectStub)[0]
    const values = (select.props('options') as { value: number }[]).map((o) => o.value)
    expect(values.filter((v) => v === 20)).toHaveLength(1)
    expect(values).toEqual([...values].sort((a, b) => a - b))
  })
})
