import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { UserMonitorView } from '@/api/channelMonitor'
import type { MonitorQuotaSnapshot } from '@/api/admin/channelMonitor'
import MonitorRow from '../monitor/MonitorRow.vue'
import MonitorDetailDialog from '../MonitorDetailDialog.vue'

/* A quota monitor's snapshot (round 17 kept it on the status row, between its header line and its strip; round 18, the
   owner's layout 「B」, makes the row a line of a table, so the snapshot moves to the detail, between the record and the
   models). The guards are the card's: shown only when the system switch is on and a snapshot exists; the "quota"
   placeholder model never leaks as a model name. */

const { isQuotaVisible } = vi.hoisted(() => ({
  isQuotaVisible: vi.fn(() => false),
}))

vi.mock('@/utils/featureFlags', () => ({
  isChannelMonitorQuotaVisible: () => isQuotaVisible(),
}))

vi.mock('@/api/channelMonitor', () => ({
  status: vi.fn(async () => ({ id: 1, name: 'claude-main', provider: 'kimi', group_name: '', models: [] })),
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key, te: () => true, locale: { value: 'en' } }),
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

const SNAPSHOT: MonitorQuotaSnapshot = {
  source: 'cn_quota',
  success: true,
  plan_level: 'kimi-plus',
  tiers: [{ window: 'daily', label: 'requests', used_percent: 60 }],
  fetched_at: '2026-08-18T00:00:00Z',
}

function mountRow(item: UserMonitorView) {
  return mount(MonitorRow, {
    props: { item, availabilityValue: 100 },
    global: { stubs: { MonitorTimeline: true } },
  })
}

async function openDetail(quota: MonitorQuotaSnapshot | null) {
  const wrapper = mount(MonitorDetailDialog, {
    props: { show: true, monitorId: 1, title: 'claude-main', timeline: [], quota, countdownSeconds: 10 },
    global: { stubs: { BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /></div>' } } },
  })
  await flushPromises()
  return wrapper
}

describe('a quota monitor’s snapshot (round 18: in the detail, not on the row)', () => {
  it('never draws the snapshot on the row, even with the switch on and a snapshot', () => {
    isQuotaVisible.mockReturnValue(true)
    const wrapper = mountRow(makeItem({ latest_quota: SNAPSHOT }))
    expect(wrapper.find('[data-testid="monitor-quota-view"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('kimi-plus')
  })

  it('shows it in the detail between the record and the models when the switch is on and a snapshot exists', async () => {
    isQuotaVisible.mockReturnValue(true)
    const wrapper = await openDetail(SNAPSHOT)
    const quota = wrapper.get('[data-testid="monitor-quota-view"]')
    expect(quota.classes()).toContain('md-quota')
    expect(quota.text()).toContain('kimi-plus')
    const parts = Array.from(wrapper.element.children).map((el) => (el as HTMLElement).className)
    const at = (needle: string) => parts.findIndex((c) => c.includes(needle))
    expect(at('md-hist')).toBeLessThan(at('md-quota'))
    expect(at('md-quota')).toBeLessThan(Math.max(at('md-scroll'), at('md-state')))
  })

  it('hides it in the detail when the system switch is off even if data exists, and without a snapshot', async () => {
    isQuotaVisible.mockReturnValue(false)
    expect((await openDetail(SNAPSHOT)).find('[data-testid="monitor-quota-view"]').exists()).toBe(false)
    isQuotaVisible.mockReturnValue(true)
    expect((await openDetail(null)).find('[data-testid="monitor-quota-view"]').exists()).toBe(false)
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
