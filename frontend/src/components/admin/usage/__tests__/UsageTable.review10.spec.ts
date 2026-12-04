// Round 10 (T4): the admin usage page carries the IP lookup bar in its own list header (the tabs' row), so the table
// has no row of its own above it for two words and a button. The user page and a phone keep the bar in place.
const ipGeoMocks = vi.hoisted(() => ({
  getEntry: vi.fn(() => ({ status: 'idle' as const })),
  fetchOne: vi.fn(),
  fetchBatch: vi.fn(),
}))
vi.mock('@/utils/ipGeoLookup', () => ipGeoMocks)
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }),
}))

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import UsageTable from '../UsageTable.vue'

const DataTableStub = { name: 'DataTable', template: '<div data-test="table" />' }
// Round 18: the IP and its region are two columns; the lookup bar comes with the region column (it fills it).
const columns = [{ key: 'ip_address', label: 'IP' }, { key: 'ip_geo', label: 'Region' }]

describe('admin UsageTable, round 10: the IP lookup bar in the page header', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('moves the bar into the page header slot it is given', async () => {
    const head = document.createElement('span')
    head.id = 'ux-ipgeo-slot'
    document.body.appendChild(head)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const wrapper = mount(UsageTable, {
      attachTo: host,
      props: { data: [], loading: false, columns, ipToolbarTo: '#ux-ipgeo-slot' },
      global: { stubs: { DataTable: DataTableStub, Icon: true } },
    })
    await flushPromises()
    const bar = head.querySelector('[data-testid="usage-ip-geo-toolbar"]')
    expect(bar).not.toBeNull()
    expect(bar!.classList.contains('usage-ipgeo--head')).toBe(true)
    // no bordered row of its own above the table any more
    expect(bar!.className).not.toMatch(/border-b/)
    expect(wrapper.element.querySelector('[data-testid="usage-ip-geo-toolbar"]')).toBeNull()
    expect(head.textContent).toContain('usage.ipGeo.batchFetch')
    wrapper.unmount()
  })

  it('keeps the bar above the table without a header slot (user page, phone)', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const wrapper = mount(UsageTable, {
      attachTo: host,
      props: { data: [], loading: false, columns },
      global: { stubs: { DataTable: DataTableStub, Icon: true } },
    })
    await flushPromises()
    const bar = wrapper.element.querySelector('[data-testid="usage-ip-geo-toolbar"]')
    expect(bar).not.toBeNull()
    expect(bar!.className).toMatch(/border-b/)
    wrapper.unmount()
  })

  it('has no lookup bar while the region column is hidden (the IP column alone does not ask for it)', async () => {
    const wrapper = mount(UsageTable, {
      attachTo: document.body,
      props: { data: [], loading: false, columns: [{ key: 'ip_address', label: 'IP' }] },
      global: { stubs: { DataTable: DataTableStub, Icon: true } },
    })
    await flushPromises()
    expect(document.querySelector('[data-testid="usage-ip-geo-toolbar"]')).toBeNull()
    wrapper.unmount()
  })
})
