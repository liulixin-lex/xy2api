import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import type { Column } from '@/components/common/types'
import ProxiesView from '../ProxiesView.vue'

const { list, update, getAllWithCount, checkProxyQuality } = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn(), getAllWithCount: vi.fn(), checkProxyQuality: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { proxies: { list, update, getAllWithCount, checkProxyQuality } } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...await vi.importActual<typeof import('vue-i18n')>('vue-i18n'),
  useI18n: () => ({ t: (key: string) => key }),
}))
const mountView = () => shallowMount(ProxiesView, {
  global: { stubs: {
    AppLayout: { template: '<div><slot /></div>' },
    TablePageLayout: { template: '<div><slot name="table" /></div>' },
    DataTable: {
      name: 'DataTable',
      props: ['data', 'columns'],
      template: `<div v-for="row in data" :key="row.id ?? row.target"><div v-for="col in columns" :key="col.key" :data-col="col.key"><slot :name="'cell-' + col.key" :row="row" :value="row[col.key]" /></div></div>`
    },
    BreakText: false,
    ListToolRow: { template: '<div><slot name="tools" /></div>' },
    BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /><slot name="footer" /></div>' },
  } },
})
let wrapper: ReturnType<typeof mountView>
beforeEach(() => {
  vi.clearAllMocks()
  list.mockResolvedValue({ items: [{ id: 9, name: 'proxy', protocol: 'http', host: 'proxy.example', port: 8080, username: 'old-user', status: 'active' }], total: 1, pages: 1 })
  getAllWithCount.mockResolvedValue([])
  update.mockResolvedValue({})
})
afterEach(() => wrapper?.unmount())
async function edit() {
  wrapper = mountView(); await flushPromises()
  await wrapper.get('[data-test="row-edit"]').trigger('click')
}
async function submit() {
  await wrapper.get('#edit-proxy-form').trigger('submit'); await flushPromises()
  expect(update).toHaveBeenCalledTimes(1)
  return update.mock.calls[0][1]
}

describe('proxy credential updates', () => {
  it('sends an explicit empty username when cleared', async () => {
    await edit()
    const username = wrapper.findAll<HTMLInputElement>('#edit-proxy-form input').find(input => input.element.value === 'old-user')!
    await username.setValue('')
    const payload = await submit()
    expect(payload.username).toBe('')
    expect(payload).not.toHaveProperty('password')
  })

  it('sends an explicit empty password when the user clears the field', async () => {
    await edit()
    await wrapper.get('#edit-proxy-form input[type="password"]').setValue('')
    expect((await submit()).password).toBe('')
  })

  it('omits an untouched password when saving other settings', async () => {
    await edit()
    const payload = await submit()
    expect(payload.username).toBe('old-user')
    expect(payload).not.toHaveProperty('password')
  })

  it('keeps trimming a replacement password', async () => {
    await edit()
    await wrapper.get('#edit-proxy-form input[type="password"]').setValue(' new-password ')
    expect((await submit()).password).toBe('new-password')
  })
})

describe('proxy table fields', () => {
  it('keeps identity, login and quality separate and only reveals the CF-Ray column on request', async () => {
    list.mockResolvedValue({ items: [{ id: 9, name: 'Tokyo-04（已过期）', protocol: 'http', host: 'proxy.example', port: 8080, username: 'worker', password: 'test-only', status: 'expired', account_count: 2, latency_ms: 125, quality_checked: 1, quality_grade: 'A', quality_score: 95 }], total: 1, pages: 1 })
    checkProxyQuality.mockResolvedValue({ score: 95, grade: 'A', checked_at: 1, items: [{ target: 'sample', status: 'pass', message: 'OK', cf_ray: '1234-TEST', latency_ms: 125, http_status: 200 }] })
    wrapper = mountView()
    await flushPromises()
    const mainColumns = wrapper.getComponent({ name: 'DataTable' }).props('columns') as Column[]
    expect(mainColumns.map(column => column.key)).toEqual(['name', 'protocol', 'address', 'location', 'account_count', 'latency', 'quality', 'expiry', 'status', 'actions'])
    expect(mainColumns.filter(column => column.align === 'right').map(column => column.key)).toEqual(['account_count', 'latency', 'actions'])
    const picker = wrapper.getComponent({ name: 'ListColumnSettings' })
    picker.vm.$emit('toggle', 'id')
    picker.vm.$emit('toggle', 'username')
    await flushPromises()
    expect(wrapper.get('[data-col="id"]').text()).toBe('9')
    expect(wrapper.get('[data-col="name"]').text()).toBe('Tokyo-04（已过期）')
    expect(wrapper.get('[data-col="username"]').text()).toBe('worker')
    expect(wrapper.get('[data-col="address"]').text()).toBe('proxy.example:8080')
    expect(wrapper.get('[data-col="latency"]').text()).toBe('125 ms')
    expect(wrapper.get('[data-col="quality"]').text()).toContain('A/95')
    expect(wrapper.text()).not.toContain('test-only')
    picker.vm.$emit('reset')
    await wrapper.get('[data-test="row-more"]').trigger('click')
    const menu = wrapper.findAllComponents({ name: 'UiMenu' }).find(menu => menu.props('open'))!
    menu.vm.$emit('select', { key: 'quality' })
    await flushPromises()
    const report = wrapper.get('[data-test="proxy-quality-report"]')
    expect(report.get('[data-col="message"]').text()).toBe('OK')
    expect(report.find('[data-col="cf_ray"]').exists()).toBe(false)
    await report.get('input[type="checkbox"]').setValue(true)
    expect(report.get('[data-col="cf_ray"]').text()).toBe('1234-TEST')
  })
})
