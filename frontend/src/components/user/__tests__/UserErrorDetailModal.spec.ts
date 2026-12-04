import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import UserErrorDetailModal from '../UserErrorDetailModal.vue'

const { getDetail } = vi.hoisted(() => ({ getDetail: vi.fn() }))
vi.mock('@/api/usage', () => ({ getMyErrorDetail: getDetail }))
vi.mock('@/utils/format', () => ({ formatDateTime: (value: string) => value }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
enableAutoUnmount(afterEach)
beforeEach(() => { getDetail.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => vi.restoreAllMocks())
function deferred() {
  let resolve!: (value: unknown) => void
  let reject!: (error: Error) => void
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const detail = (model: string) => ({ model, status_code: 500, category: 'upstream', created_at: '2026-09-20' })
async function open() {
  const wrapper = mount(UserErrorDetailModal, {
    props: { show: false, errorId: 1 },
    global: { stubs: { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' } } },
  })
  await wrapper.setProps({ show: true })
  return wrapper
}

describe('user error detail requests', () => {
  it('keeps the newer detail when an earlier request finishes last', async () => {
    const old = deferred(); const current = deferred()
    getDetail.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const wrapper = await open()
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true, errorId: 2 })
    current.resolve(detail('current-model')); await flushPromises()
    old.resolve(detail('old-model')); await flushPromises()
    expect(wrapper.text()).toContain('current-model')
    expect(wrapper.text()).not.toContain('old-model')
  })

  it('keeps loading until the current request settles', async () => {
    const old = deferred(); const current = deferred()
    getDetail.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const wrapper = await open()
    await wrapper.setProps({ errorId: 2 })
    old.resolve(detail('old-model')); await flushPromises()
    expect(wrapper.find('.animate-spin').exists()).toBe(true)
    current.resolve(detail('current-model')); await flushPromises()
    expect(wrapper.find('.animate-spin').exists()).toBe(false)
    expect(wrapper.text()).toContain('current-model')
  })

  it('ignores an obsolete failure, including when reopening the same record', async () => {
    const old = deferred()
    getDetail.mockReturnValueOnce(old.promise).mockResolvedValueOnce(detail('current-model'))
    const wrapper = await open()
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true }); await flushPromises()
    old.reject(new Error('obsolete')); await flushPromises()
    expect(wrapper.text()).toContain('current-model')
    expect(wrapper.text()).not.toContain('usage.errors.detail.loadFailed')
  })

  it('still reports a failure for the current record', async () => {
    getDetail.mockRejectedValueOnce(new Error('current failure'))
    const wrapper = await open(); await flushPromises()
    expect(wrapper.text()).toContain('usage.errors.detail.loadFailed')
    expect(wrapper.find('.animate-spin').exists()).toBe(false)
  })
})

describe('user error detail key', () => {
  // Second re-review: the detail (a tap on the row) has the key name whole, wrapped. Round 18 (G1): the key's state is
  // an item of its own; the grid is one column on a narrow dialog, and the endpoint spans the row, breaking at "/" ":".
  it('shows the whole key name, wrapping, and the key state as its own item', async () => {
    const name = 'production-key-for-the-billing-and-analytics-pipeline-with-a-very-long-name-xyz'
    getDetail.mockResolvedValueOnce({ ...detail('gpt-6.1-sol'), key_name: name, key_deleted: true, inbound_endpoint: '/v1beta/models:streamGenerateContent' })
    const wrapper = await open(); await flushPromises()
    const key = wrapper.get('[data-testid="error-detail-key"]')
    expect(key.classes()).toContain('sm:col-span-2')
    expect(key.element.parentElement!.className).toMatch(/grid-cols-1 .*sm:grid-cols-2/)
    const text = key.get('p')
    expect(text.text()).toBe(name)
    expect(text.html()).not.toContain('truncate')
    expect(wrapper.get('[data-testid="error-detail-key-status"] p').text()).toBe('usage.errors.keyDeleted')
    const endpoint = wrapper.get('[data-testid="error-detail-endpoint"]')
    expect(endpoint.classes()).toContain('sm:col-span-2')
    expect(endpoint.get('p').text()).toBe('/v1beta/models:streamGenerateContent')
  })

  it('shows a dash for an error without a key name', async () => {
    getDetail.mockResolvedValueOnce({ ...detail('gpt-6.1-sol'), key_name: '', key_deleted: false })
    const wrapper = await open(); await flushPromises()
    expect(wrapper.get('[data-testid="error-detail-key"] p').text()).toBe('-')
  })
})
