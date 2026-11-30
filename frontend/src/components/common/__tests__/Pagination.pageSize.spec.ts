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

// Review 11 (G1 #1): a list whose API caps a page (the risk records: 100) offers no larger size, and a larger size
// given counts as the cap: the range, the page count and the select all go by it.
describe('Pagination under a page-size cap', () => {
  type AppWindow = Window & { __APP_CONFIG__?: Record<string, unknown> }
  afterEach(() => { delete (window as AppWindow).__APP_CONFIG__ })

  it('drops the sizes above the cap and pages by the cap', () => {
    ;(window as AppWindow).__APP_CONFIG__ = { table_page_size_options: [20, 100, 200] }
    const wrapper = mount(Pagination, { props: { page: 1, pageSize: 200, total: 185, maxPageSize: 100 }, global: { stubs: { Icon: true, Select: SelectStub } } })
    for (const select of wrapper.findAllComponents(SelectStub)) {
      expect((select.props('options') as { value: number }[]).map((o) => o.value)).toEqual([20, 100])
      expect(select.props('modelValue')).toBe(100)
    }
    expect(wrapper.get('[data-test="pagination-range"]').text()).toContain('"to":"100","total":"185"')
    expect(wrapper.get('[data-test="pagination-page"]').text()).toContain('"total":2')
  })
})

