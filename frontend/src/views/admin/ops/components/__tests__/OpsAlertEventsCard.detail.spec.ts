import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('vue-i18n')>(),
  useI18n: () => ({ t: (key: string) => key }),
}))
const { listAlertEvents, getAlertEvent, createAlertSilence, updateAlertEventStatus, showError, showSuccess } = vi.hoisted(() => ({
  listAlertEvents: vi.fn(),
  getAlertEvent: vi.fn(),
  createAlertSilence: vi.fn(),
  updateAlertEventStatus: vi.fn(),
  showError: vi.fn(),
  showSuccess: vi.fn(),
}))
vi.mock('@vueuse/core', () => ({ useMediaQuery: () => ref(true) }))
vi.mock('@/api/admin/ops', () => ({ opsAPI: { listAlertEvents, getAlertEvent, createAlertSilence, updateAlertEventStatus } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError, showSuccess }) }))
enableAutoUnmount(afterEach)

import OpsAlertEventsCard from '../OpsAlertEventsCard.vue'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}
const event = (id: number, rule: number, title: string) => ({
  id, rule_id: rule, title, severity: 'P1', status: 'firing', created_at: '2026-11-29T00:00:00Z', fired_at: '2026-11-29T00:00:00Z', dimensions: { platform: 'openai' },
})
const A = event(1, 11, 'alert A')
const B = event(2, 22, 'alert B')

type Exposed = { openDetail: (row: unknown) => Promise<void> }
const DrawerStub = {
  name: 'UiDrawer',
  props: ['open', 'title'],
  emits: ['update:open', 'prev', 'next'],
  template: '<div v-if="open" class="drawer-stub" :data-title="title"><slot name="header" /><slot /></div>',
}
const mountCard = () => mount(OpsAlertEventsCard, { global: { stubs: { UiDrawer: DrawerStub, UiPopover: true, UiSegmented: true } } })
const press = (wrapper: ReturnType<typeof mountCard>, id: string) => wrapper.get(`[data-od-id="${id}"]`).trigger('click')

/* Review item 3: walking the drawer quickly must not let a late answer for the previous event take over the actions. */
describe('alert drawer reads claimed by event and ticket', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    listAlertEvents.mockImplementation(async (q: { limit?: number }) => (q.limit === 20 ? [] : [A, B]))
    createAlertSilence.mockResolvedValue({})
    updateAlertEventStatus.mockResolvedValue({})
  })

  it('keeps B when A\'s detail lands after B\'s, and silences and resolves B', async () => {
    const dA = deferred<typeof A>()
    const dB = deferred<typeof B>()
    getAlertEvent.mockImplementation((id: number) => (id === 1 ? dA.promise : id === 2 ? dB.promise : Promise.resolve(B)))
    const wrapper = mountCard()
    await flushPromises()
    const vm = wrapper.vm as unknown as Exposed

    void vm.openDetail(A)
    await wrapper.findComponent({ name: 'UiDrawer' }).vm.$emit('next')
    dB.resolve({ ...B, description: 'B detail' })
    await flushPromises()
    dA.resolve({ ...A, description: 'A detail' })
    await flushPromises()

    expect(wrapper.get('.drawer-stub').attributes('data-title')).toBe('alert B')
    expect(wrapper.text()).toContain('B detail')
    expect(wrapper.text()).not.toContain('admin.ops.alertEvents.detail.loading')

    await press(wrapper, 'ops-alert-silence')
    await flushPromises()
    expect(createAlertSilence).toHaveBeenCalledWith(expect.objectContaining({ rule_id: 22 }))
    await press(wrapper, 'ops-alert-resolve')
    await flushPromises()
    expect(updateAlertEventStatus).toHaveBeenCalledWith(2, 'manual_resolved')
  })

  it('drops the history of an event that is no longer open', async () => {
    const hA = deferred<unknown[]>()
    const hB = deferred<unknown[]>()
    let historyCalls = 0
    listAlertEvents.mockImplementation((q: { limit?: number }) => {
      if (q.limit !== 20) return Promise.resolve([A, B])
      historyCalls++
      return historyCalls === 1 ? hA.promise : hB.promise
    })
    getAlertEvent.mockImplementation(async (id: number) => (id === 1 ? A : B))
    const wrapper = mountCard()
    await flushPromises()
    const vm = wrapper.vm as unknown as Exposed
    void vm.openDetail(A)
    void vm.openDetail(B)
    hB.resolve([])
    await flushPromises()
    hA.resolve([{ ...A, id: 9 }])
    await flushPromises()
    expect(wrapper.find('.ops-dtable').exists()).toBe(false)
    expect(wrapper.text()).toContain('admin.ops.alertEvents.detail.historyEmpty')
    expect(wrapper.text()).not.toContain('admin.ops.alertEvents.detail.historyLoading')
  })

  it('closing voids the open reads: a late answer for the closed event does not replace the next one', async () => {
    const dA = deferred<typeof A>()
    getAlertEvent.mockImplementation((id: number) => (id === 1 ? dA.promise : Promise.resolve(B)))
    const wrapper = mountCard()
    await flushPromises()
    const vm = wrapper.vm as unknown as Exposed
    void vm.openDetail(A)
    await flushPromises()
    await wrapper.findComponent({ name: 'UiDrawer' }).vm.$emit('update:open', false)
    expect(wrapper.find('.drawer-stub').exists()).toBe(false)
    void vm.openDetail(B)
    await flushPromises()
    dA.resolve(A)
    await flushPromises()
    expect(wrapper.get('.drawer-stub').attributes('data-title')).toBe('alert B')
    await press(wrapper, 'ops-alert-silence')
    await flushPromises()
    expect(createAlertSilence).toHaveBeenCalledWith(expect.objectContaining({ rule_id: 22 }))
  })
})
