import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { UserMonitorView } from '@/api/channelMonitor'
import MonitorRow from '../monitor/MonitorRow.vue'

/* The quota snapshot on a status row (round 17: the row replaces round 11's card; the guards are the card's): shown only
   when the system switch is on and a snapshot exists, compactly between the header line and the strip; the "quota"
   placeholder model never leaks as a model name. */

const { isQuotaVisible } = vi.hoisted(() => ({
  isQuotaVisible: vi.fn(() => false),
}))

vi.mock('@/utils/featureFlags', () => ({
  isChannelMonitorQuotaVisible: () => isQuotaVisible(),
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key, te: () => true }),
  }
})

function makeItem(overrides: Partial<UserMonitorView> = {}): UserMonitorView {
  return {
    id: 1,
    name: 'claude-main',
    provider: 'kimi',
    group_name: '',
    primary_model: 'quota',
    primary_status: 'operational',
    primary_latency_ms: null,
    primary_ping_latency_ms: null,
    availability_7d: 100,
    extra_models: [],
    timeline: [],
    ...overrides,
  }
}

function mountRow(item: UserMonitorView) {
  return mount(MonitorRow, {
    props: { item, availabilityValue: 100, countdownSeconds: 0 },
    global: { stubs: { MonitorTimeline: true } },
  })
}

describe('MonitorRow quota snapshot visibility', () => {
  it('hides the quota block when the system switch is off even if data exists', () => {
    isQuotaVisible.mockReturnValue(false)
    const wrapper = mountRow(
      makeItem({
        latest_quota: { source: 'cn_quota', success: true, fetched_at: '2026-08-18T00:00:00Z' },
      }),
    )
    expect(wrapper.find('[data-testid="monitor-quota-view"]').exists()).toBe(false)
  })

  it('renders the quota block between the header line and the strip when the switch is on and a snapshot exists', () => {
    isQuotaVisible.mockReturnValue(true)
    const wrapper = mountRow(
      makeItem({
        latest_quota: {
          source: 'cn_quota',
          success: true,
          plan_level: 'kimi-plus',
          tiers: [{ window: 'daily', label: 'requests', used_percent: 60 }],
          fetched_at: '2026-08-18T00:00:00Z',
        },
      }),
    )
    const quota = wrapper.get('[data-testid="monitor-quota-view"]')
    expect(quota.classes()).toContain('mr-quota')
    expect(wrapper.text()).toContain('kimi-plus')
    const parts = Array.from(wrapper.element.children).map((el) => el.className || el.tagName.toLowerCase())
    const at = (needle: string) => parts.findIndex((c) => c.includes(needle))
    expect(at('mr-head')).toBeLessThan(at('mr-quota'))
    expect(at('mr-quota')).toBeLessThan(at('mr-strip'))
  })

  it('never renders the quota block without a snapshot', () => {
    isQuotaVisible.mockReturnValue(true)
    const wrapper = mountRow(makeItem())
    expect(wrapper.find('[data-testid="monitor-quota-view"]').exists()).toBe(false)
  })

  // 占位符 "quota" 是主模型存储值，不得作为假模型名直接透出到用户端。
  it('shows the localized quota label instead of the raw placeholder model', () => {
    const wrapper = mountRow(makeItem())
    expect(wrapper.get('.mr-model').text()).toBe('monitorCommon.checkMode.quota')
  })

  it('keeps the real model name for probe monitors', () => {
    const wrapper = mountRow(makeItem({ primary_model: 'claude-sonnet-4-5' }))
    expect(wrapper.get('.mr-model').text()).toBe('claude-sonnet-4-5')
    expect(wrapper.text()).not.toContain('monitorCommon.checkMode.quota')
  })
})
