import { flushPromises, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MonitorTimelinePoint, UserMonitorView } from '@/api/channelMonitor'
import ChannelStatusV1View from '../ChannelStatusV1View.vue'

/* Review 11 (G1 #3): the detail kept the card object it was opened from; the next refresh replaced the list, so the
   card showed 4 checks while the open detail still showed 3. The detail now follows its channel by id in the current
   list, and closes when the channel leaves the list. */

const { list } = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@/api/channelMonitor', () => ({ list, status: vi.fn().mockResolvedValue({ models: [] }) }))
vi.mock('@/api/groups', () => ({ userGroupsAPI: { getAvailable: vi.fn().mockResolvedValue([]), getUserGroupRates: vi.fn().mockResolvedValue({}) } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ cachedPublicSettings: { channel_monitor_enabled: true }, showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key }),
}))

const point = (minutesAgo: number): MonitorTimelinePoint => ({
  status: 'operational',
  latency_ms: 400,
  ping_latency_ms: 20,
  checked_at: new Date(Date.UTC(2026, 10, 29, 4, 0) - minutesAgo * 60000).toISOString(),
})
const view = (id: number, checks: number, name = `Synthetic ${id}`): UserMonitorView => ({
  id,
  name,
  provider: 'anthropic',
  group_name: 'Synthetic group',
  primary_model: 'synthetic-model-1',
  primary_status: 'operational',
  primary_latency_ms: 400,
  primary_ping_latency_ms: 20,
  availability_7d: 99.5,
  extra_models: [],
  timeline: Array.from({ length: checks }, (_, i) => point(i)),
})

const mountView = () =>
  shallowMount(ChannelStatusV1View, {
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        MonitorCardGrid: {
          props: ['items'],
          emits: ['card-click'],
          template: '<div><button v-for="it in items" :key="it.id" :data-card="it.id" @click="$emit(\'card-click\', it)">{{ it.timeline.length }}</button></div>',
        },
        MonitorDetailDialog: {
          props: ['show', 'monitorId', 'title', 'timeline'],
          template: '<div v-if="show" data-test="detail" :data-id="monitorId" :data-title="title">{{ timeline ? timeline.length : "none" }}</div>',
        },
      },
    },
  })

let wrapper: ReturnType<typeof mountView>
beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  list.mockReset()
})
afterEach(() => {
  wrapper?.unmount()
  vi.useRealTimers()
  localStorage.clear()
})

describe('V1 channel detail follows the refreshed list (review 11, G1 #3)', () => {
  it('shows the new checks of the open channel after an automatic refresh', async () => {
    list.mockResolvedValueOnce({ items: [view(1, 3), view(2, 5)] }).mockResolvedValue({ items: [view(1, 4, 'Synthetic 1 renamed'), view(2, 6)] })
    wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-card="1"]').trigger('click')
    expect(wrapper.get('[data-test="detail"]').text()).toBe('3')

    await vi.advanceTimersByTimeAsync(60000)
    await flushPromises()
    expect(list).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-card="1"]').text()).toBe('4')
    const detail = wrapper.get('[data-test="detail"]')
    expect(detail.text()).toBe('4')
    expect(detail.attributes('data-id')).toBe('1')
    expect(detail.attributes('data-title')).toBe('Synthetic 1 renamed')
  })

  it('closes the detail when its channel is no longer in the list', async () => {
    list.mockResolvedValueOnce({ items: [view(1, 3), view(2, 5)] }).mockResolvedValue({ items: [view(2, 6)] })
    wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-card="1"]').trigger('click')
    expect(wrapper.find('[data-test="detail"]').exists()).toBe(true)

    await vi.advanceTimersByTimeAsync(60000)
    await flushPromises()
    expect(wrapper.find('[data-test="detail"]').exists()).toBe(false)
    // Another card still opens its own detail.
    await wrapper.get('[data-card="2"]').trigger('click')
    expect(wrapper.get('[data-test="detail"]').text()).toBe('6')
  })
})
