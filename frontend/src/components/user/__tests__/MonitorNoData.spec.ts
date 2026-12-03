import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { UserMonitorView } from '@/api/channelMonitor'
import zh from '@/i18n/locales/zh/dashboard'
import en from '@/i18n/locales/en/dashboard'
import ChannelStatusV1View from '@/views/user/ChannelStatusV1View.vue'
import MonitorRows from '../monitor/MonitorRows.vue'
import MonitorDetailDialog from '../MonitorDetailDialog.vue'

const mocks = vi.hoisted(() => ({ list: vi.fn(), status: vi.fn() }))
vi.mock('@/api/channelMonitor', () => mocks)
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ cachedPublicSettings: { channel_monitor_enabled: true }, showError: vi.fn() }) }))
vi.mock('@/utils/featureFlags', () => ({ isChannelMonitorQuotaVisible: () => false }))
/** The real empty mark; every other key reads as itself. */
const EMPTY = zh.monitorCommon.latencyEmpty
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => (key === 'monitorCommon.latencyEmpty' ? EMPTY : key), te: () => true }),
}))

enableAutoUnmount(afterEach)
beforeEach(() => vi.clearAllMocks())

const HUE = /(^|:)text-\(--(ok|warn|err)-(ink|display)\)$/
/** The hue classes on an element and everything inside it. */
const hues = (w: { classes(): string[]; findAll(s: string): Array<{ classes(): string[] }> }) =>
  [w, ...w.findAll('*')].flatMap((e) => e.classes()).filter((c) => HUE.test(c))

/** A channel the backend has never checked: an empty state, 0 availability, no latency, no history (MonitorStatusSummary). */
function unchecked(overrides: Partial<UserMonitorView> = {}): UserMonitorView {
  return {
    id: 1,
    name: 'Fresh',
    provider: 'openai',
    group_name: '',
    primary_model: 'gpt-5.5',
    primary_status: '' as UserMonitorView['primary_status'],
    primary_latency_ms: null,
    primary_ping_latency_ms: null,
    availability_7d: 0,
    extra_models: [],
    timeline: [],
    ...overrides,
  }
}

describe('V1 channel status: no data reports no state', () => {
  const mountPage = () =>
    mount(ChannelStatusV1View, {
      global: {
        stubs: {
          AppLayout: { template: '<div><slot /></div>' },
          PageBar: { template: '<div><slot name="scope" /><slot name="filters" /><slot name="actions" /></div>' },
          UiSegmented: true,
          UiMenu: true,
          Icon: true,
          EmptyState: { props: ['title'], template: '<p class="empty">{{ title }}</p>' },
          MonitorDetailDialog: true,
        },
      },
    })

  it('shows no overall capsule for an empty list, so no 「全部正常」 beside 「暂无可显示的渠道」', async () => {
    mocks.list.mockResolvedValue({ items: [] })
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('.empty').text()).toBe('channelStatus.empty.title')
    expect(wrapper.find('[data-testid="monitor-overall"]').exists()).toBe(false)
  })

  // Round 11, third wave: at 980t the capsule's arrival folded the bar onto two lines and pushed the page 42px (CLS 0.10)
  it('holds the overall capsule’s place, invisible, while the first list loads, and lets it go when nothing is judged', async () => {
    let resolve: (v: { items: UserMonitorView[] }) => void = () => {}
    mocks.list.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    const wrapper = mountPage()
    await wrapper.vm.$nextTick()
    const hold = wrapper.get('[data-testid="monitor-overall-hold"]')
    expect(hold.attributes('aria-hidden')).toBe('true')
    expect(hold.classes()).toContain('mh-hold')
    expect(hold.text()).toBe('monitorDesk.overall.operational')
    resolve({ items: [unchecked()] })
    await flushPromises()
    expect(wrapper.find('[data-testid="monitor-overall-hold"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="monitor-overall"]').exists()).toBe(false)
  })

  it('shows no overall capsule while only unchecked channels exist, and judges the checked ones alone', async () => {
    mocks.list.mockResolvedValue({ items: [unchecked()] })
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('[data-testid="monitor-overall"]').exists()).toBe(false)

    mocks.list.mockResolvedValue({ items: [unchecked(), unchecked({ id: 2, primary_status: 'operational', availability_7d: 99.5 })] })
    const ok = mountPage()
    await flushPromises()
    expect(ok.get('[data-testid="monitor-overall"]').text()).toBe('monitorDesk.overall.operational')

    mocks.list.mockResolvedValue({ items: [unchecked(), unchecked({ id: 2, primary_status: 'failed' })] })
    const bad = mountPage()
    await flushPromises()
    expect(bad.get('[data-testid="monitor-overall"]').text()).toBe('monitorDesk.overall.degraded')
  })

  it('writes an unchecked row’s availability and latency as the empty mark in the quiet ink, never a 0.00%', () => {
    const wrapper = mount(MonitorRows, {
      props: { items: [unchecked()], window: '7d', countdownSeconds: 30, loading: false, detailCache: {} },
    })
    const response = wrapper.get('[data-testid="monitor-latency"]')
    const ping = wrapper.get('[data-testid="monitor-ping"]')
    const availability = wrapper.get('[data-testid="monitor-availability"]')
    for (const fig of [response, ping, availability]) {
      expect(fig.text().trim()).toBe('—')
      expect(fig.classes()).toContain('is-none')
      expect(hues(fig)).toEqual([])
    }
  })

  it('reads the 15 / 30 day availability through the primary model’s own latest state', () => {
    const detail = {
      id: 1, name: 'Fresh', provider: 'openai', group_name: '',
      models: [{ model: 'gpt-5.5', latest_status: '', latest_latency_ms: null, availability_7d: 0, availability_15d: 0, availability_30d: 0, avg_latency_7d_ms: null }],
    }
    const wrapper = mount(MonitorRows, {
      props: { items: [unchecked()], window: '30d', countdownSeconds: 30, loading: false, detailCache: { 1: detail as never } },
    })
    const availability = wrapper.get('[data-testid="monitor-availability"]')
    expect(availability.text().trim()).toBe('—')
    expect(availability.classes()).toContain('is-none')
  })

  // Round 17 (the owner's 「丙」): the availability is never coloured; a real 0% is still a figure, not the empty mark,
  // while the failed state shows in the red icon and the 30 s response in the red ink.
  it('keeps a real 0% (plain, not the empty mark) when the channel was checked and failed every time', () => {
    const wrapper = mount(MonitorRows, {
      props: { items: [unchecked({ primary_status: 'failed', primary_latency_ms: 30000 })], window: '7d', countdownSeconds: 30, loading: false, detailCache: {} },
    })
    const availability = wrapper.get('[data-testid="monitor-availability"]')
    expect(availability.text().trim()).toBe('0.00%')
    expect(availability.classes()).toEqual(['mf-v'])
    expect(wrapper.get('[data-testid="monitor-latency"]').classes()).toContain('text-(--err-ink)')
    expect(wrapper.get('[data-testid="monitor-state"]').attributes('data-band')).toBe('err')
  })

  it('writes an unchecked model’s readings in the detail as the empty mark, and keeps a failed model’s real (plain) 0%', async () => {
    mocks.status.mockResolvedValue({
      id: 1, name: 'Fresh', provider: 'openai', group_name: '',
      models: [
        { model: 'gpt-5.5', latest_status: '', latest_latency_ms: null, availability_7d: 0, availability_15d: 0, availability_30d: 0, avg_latency_7d_ms: null },
        { model: 'gpt-5.5-mini', latest_status: 'failed', latest_latency_ms: null, availability_7d: 0, availability_15d: 0, availability_30d: 0, avg_latency_7d_ms: null },
      ],
    })
    const wrapper = mount(MonitorDetailDialog, {
      props: { show: true, monitorId: 1, title: 'Fresh' },
      global: { stubs: { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' } } },
    })
    await flushPromises()
    const [fresh, failed] = wrapper.findAll('tbody tr').map((tr) => tr.findAll('td.md-num'))
    for (const td of fresh) {
      expect(td.text()).toBe('—')
      expect(hues(td)).toEqual([])
    }
    expect(failed[1].text()).toBe('0.00%')
    expect(hues(failed[1])).toEqual([])
    expect(failed[1].find('.is-none').exists()).toBe(false)
  })

  it('uses the em dash as the empty mark in both languages', () => {
    expect(zh.monitorCommon.latencyEmpty).toBe('—')
    expect(en.monitorCommon.latencyEmpty).toBe('—')
  })
})
