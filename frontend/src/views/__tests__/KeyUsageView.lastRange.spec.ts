import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import KeyUsageView from '../KeyUsageView.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'

const { showInfo, showSuccess, showError, fetchPublicSettings } = vi.hoisted(() => ({
  showInfo: vi.fn(),
  showSuccess: vi.fn(),
  showError: vi.fn(),
  fetchPublicSettings: vi.fn(),
}))

const messages: Record<string, string> = {
  'keyUsage.title': 'API Key Usage',
  'keyUsage.subtitle': 'Usage status',
  'keyUsage.placeholder': 'sk-test',
  'keyUsage.query': 'Query',
  'keyUsage.querying': 'Querying...',
  'keyUsage.privacyNote': 'Privacy note',
  'keyUsage.dateRange': 'Date Range:',
  'keyUsage.dateRangeToday': 'Today',
  'keyUsage.dateRange7d': '7 Days',
  'keyUsage.dateRange30d': '30 Days',
  'keyUsage.dateRange90d': '90 Days',
  'keyUsage.dateRangeCustom': 'Custom',
  'keyUsage.apply': 'Apply',
  'keyUsage.used': 'Used',
  'keyUsage.detailInfo': 'Detail Information',
  'keyUsage.tokenStats': 'Token Statistics',
  'keyUsage.dailyDetail': 'Daily Detail',
  'keyUsage.date': 'Date',
  'keyUsage.requests': 'Requests',
  'keyUsage.inputTokens': 'Input Tokens',
  'keyUsage.outputTokens': 'Output Tokens',
  'keyUsage.cacheReadTokens': 'Cache Read',
  'keyUsage.cacheWriteTokens': 'Cache Write',
  'keyUsage.cost': 'Cost',
  'keyUsage.quotaMode': 'Key Quota Mode',
  'keyUsage.walletBalance': 'Wallet Balance',
  'keyUsage.totalQuota': 'Total Quota',
  'keyUsage.limit5h': '5-Hour Limit',
  'keyUsage.limitDaily': 'Daily Limit',
  'keyUsage.limit7d': '7-Day Limit',
  'keyUsage.limitWeekly': 'Weekly Limit',
  'keyUsage.limitMonthly': 'Monthly Limit',
  'keyUsage.remainingQuota': 'Remaining Quota',
  'keyUsage.usedQuota': 'Used Quota',
  'keyUsage.subscriptionType': 'Subscription Type',
  'keyUsage.billingType': 'Billing Type',
  'keyUsage.todayRequests': 'Today Requests',
  'keyUsage.todayInputTokens': 'Today Input',
  'keyUsage.todayOutputTokens': 'Today Output',
  'keyUsage.todayTokens': 'Today Tokens',
  'keyUsage.todayCacheCreation': 'Today Cache Creation',
  'keyUsage.todayCacheRead': 'Today Cache Read',
  'keyUsage.todayCost': 'Today Cost',
  'keyUsage.rpmTpm': 'RPM / TPM',
  'keyUsage.totalRequests': 'Total Requests',
  'keyUsage.totalInputTokens': 'Total Input',
  'keyUsage.totalOutputTokens': 'Total Output',
  'keyUsage.totalTokensLabel': 'Total Tokens',
  'keyUsage.totalCacheCreation': 'Total Cache Creation',
  'keyUsage.totalCacheRead': 'Total Cache Read',
  'keyUsage.totalCost': 'Total Cost',
  'keyUsage.avgDuration': 'Avg Duration',
  'keyUsage.querySuccess': 'Query successful',
  'keyUsage.queryFailed': 'Query failed',
  'keyUsage.queryFailedRetry': 'Query failed, please try again later',
  'home.viewDocs': 'Docs',
  'home.switchToLight': 'Light',
  'home.switchToDark': 'Dark',
  'home.footer.allRightsReserved': 'All rights reserved.',
}

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => messages[key] ?? key,
      locale: { value: 'en' },
    }),
  }
})

const appStoreState = vi.hoisted(() => ({
  cachedPublicSettings: null as Record<string, unknown> | null,
}))

vi.mock('@/stores', () => ({
  useAppStore: () => ({
    get cachedPublicSettings() {
      return appStoreState.cachedPublicSettings
    },
    siteName: 'XY2API',
    siteLogo: '',
    docUrl: '',
    publicSettingsLoaded: true,
    fetchPublicSettings,
    showInfo,
    showSuccess,
    showError,
  }),
}))

function answer(model: string) {
  return {
    mode: 'quota_limited',
    isValid: true,
    status: 'active',
    quota: { limit: 10, used: 1, remaining: 9, unit: 'USD' },
    usage: { today: { requests: 1 }, total: { requests: 1 }, rpm: 0, tpm: 0 },
    daily_usage: [],
    model_stats: [{ model, requests: 1, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: 2, actual_cost: 0.01 }],
  }
}
type FetchAnswer = { ok: boolean; json: () => Promise<unknown> }
function deferred() {
  let resolve!: (value: FetchAnswer) => void
  const promise = new Promise<FetchAnswer>((r) => { resolve = r })
  return { promise, resolve }
}
const ok = (body: unknown): FetchAnswer => ({ ok: true, json: async () => body })
const dates = (url: unknown) => {
  const q = new URL(String(url), 'http://x').searchParams
  return [q.get('start_date'), q.get('end_date')]
}

function mountView() {
  return mount(KeyUsageView, {
    global: { stubs: { RouterLink: { template: '<a><slot /></a>' }, LocaleSwitcher: true, Icon: true } },
  })
}

describe('KeyUsageView · the range asked for last', () => {
  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockReturnValue({ matches: false }) })
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0))
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 4, 20, 10, 0))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('queries and shows the last range clicked while an earlier range is still loading', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(ok(answer('today-model')))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await wrapper.find('input').setValue('sk-test-key')
    await wrapper.find('input').trigger('keydown.enter')
    await flushPromises()

    const seven = deferred()
    const thirty = deferred()
    fetchMock.mockImplementationOnce(() => seven.promise).mockImplementationOnce(() => thirty.promise)
    const range = () => wrapper.findAllComponents(UiSegmented).find((c) => c.attributes('data-testid') === 'kq-range')!
    range().vm.$emit('update:model-value', '7d')
    await flushPromises()
    range().vm.$emit('update:model-value', '30d')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(dates(fetchMock.mock.calls[2][0])).toEqual(['2026-04-21', '2026-05-20'])

    thirty.resolve(ok(answer('thirty-model')))
    await flushPromises()
    seven.resolve(ok(answer('seven-model')))
    await flushPromises()

    const tabs = wrapper.findAllComponents(UiSegmented).find((c) => c.attributes('data-testid') === 'kq-tabs')!
    tabs.vm.$emit('update:model-value', 'models')
    await flushPromises()
    expect(range().props('modelValue')).toBe('30d')
    expect(wrapper.get('[data-testid="kq-models"]').text()).toContain('thirty-model')
    expect(wrapper.get('[data-testid="kq-models"]').text()).not.toContain('seven-model')
    expect(wrapper.get('[data-testid="kq-query"]').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('asks for 7 and 30 calendar days, both ends included', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok(answer('m')))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await wrapper.find('input').setValue('sk-test-key')
    await wrapper.find('input').trigger('keydown.enter')
    await flushPromises()
    const range = () => wrapper.findAllComponents(UiSegmented).find((c) => c.attributes('data-testid') === 'kq-range')!

    range().vm.$emit('update:model-value', '7d')
    await flushPromises()
    expect(dates(fetchMock.mock.calls.at(-1)![0])).toEqual(['2026-05-14', '2026-05-20'])

    range().vm.$emit('update:model-value', '30d')
    await flushPromises()
    expect(dates(fetchMock.mock.calls.at(-1)![0])).toEqual(['2026-04-21', '2026-05-20'])
    wrapper.unmount()
  })
})
