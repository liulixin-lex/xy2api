import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import * as scheduler from '@/composables/useRefreshScheduler'

import type { MonitorHealth, MonitorMetric } from '@/api/channelMonitorV2'
import ChannelStatusV2View from '../ChannelStatusV2View.vue'

/*
 * Round 18 (the owner: one field per column, figures right-aligned with their headers, columns as wide as their content,
 * nothing clipped, no empty space for nothing), the V2 channel status's lists:
 *  - the KPI band has as many tracks (and placeholders) as cells: 3 without throughput, not 4 with a quarter empty;
 *  - the model table: 平台 and 模型 in columns of their own (the model with its health mark, the header's word where the
 *    name starts), the latency's second line AVG · P90 (the P50 is the first), a blank at the row's end (G2);
 *  - the ranking: the rank right-aligned at its content's width;
 *  - the header stays: the tab's body is the one scroll area, both ways;
 *  - an error category opens only when it has details (a plain user's never do), an admin's details one field a column.
 */

const api = vi.hoisted(() => ({
  getDimensions: vi.fn(),
  getSnapshot: vi.fn(),
  getMatrix: vi.fn(),
  getModels: vi.fn(),
  getErrors: vi.fn(),
  getUsers: vi.fn(),
}))
const initialViewer = { id: 1, isAdmin: false, operator: false, channels: false, throughputHidden: true, tab: 'models' }
const viewer = reactive({ ...initialViewer })
const ensureLoaded = vi.fn()
vi.mock('@/api/channelMonitorV2', () => api)
vi.mock('vue-router', () => ({ useRoute: () => ({ query: { tab: viewer.tab } }), useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({
  get user() { return { id: viewer.id } },
  get isAdmin() { return viewer.isAdmin },
  get canAccessAdmin() { return viewer.isAdmin || viewer.operator },
}) }))
vi.mock('@/stores/adminAccess', () => ({ useAdminAccessStore: () => ({ can: () => viewer.channels, ensureLoaded }) }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
vi.mock('@/utils/featureFlags', () => ({
  isChannelMonitorThroughputHidden: () => viewer.throughputHidden,
  isChannelMonitorUserRankingHidden: () => false,
}))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, te: () => false, locale: ref('en') }),
}))

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(here, '../../../features/channel-monitor-v2/statusV2.css'), 'utf8')
const rule = (selector: string) => {
  const m = new RegExp(`\\n${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)
  expect(m, selector).not.toBeNull()
  return m![1]
}

const health: MonitorHealth = { overall: 'healthy', error_rate: 'healthy', ttft: 'healthy', cache: 'unknown', score: 90, minimum_sample: 1 }
const latency = { sample_count: 100, p50_ms: 1800, p90_ms: 3700, p95_ms: null, avg_ms: 2300 }
const metrics: MonitorMetric = {
  success_requests: 98, error_requests: 2, request_count: 100, token_count: 0, rpm: 3, tpm: 600, error_rate: 0.02,
  cache_rate: 0.5, cache_rate_numerator: 50, cache_rate_denominator: 100, ttft: latency, duration: latency,
}

async function render() {
  api.getDimensions.mockResolvedValue({ platforms: [], groups: [], models: [] })
  api.getSnapshot.mockResolvedValue({
    config: { refresh_interval_seconds: 300 },
    coverage: { coverage_complete: true, data_through: '2026-11-29T04:00:00Z' },
    metrics,
    health,
    trend: [],
  })
  api.getMatrix.mockResolvedValue({ coverage: { coverage_complete: true }, group_by: 'platform_group', items: [] })
  api.getModels.mockResolvedValue({ items: [{ platform: 'openai', model: 'gpt-5.5', metrics, health }] })
  api.getUsers.mockResolvedValue({ items: [{ rank: 1, user_id: 1, display_label: 'a***@x.com', is_self: true, metrics }] })
  api.getErrors.mockResolvedValue({
    items: [
      {
        category: 'rate_limit',
        rate: 0.01,
        ignored: false,
        details: [{ platform: 'openai', model: 'gpt-5.5', error_type: 'rate_limit', status_code: 429, upstream_status_code: 429, message: 'slow down', count: 7 }],
      },
      { category: 'timeout', rate: 0.002, ignored: false, details: [] },
    ],
  })
  const wrapper = mount(ChannelStatusV2View, {
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: { template: '<div><slot name="scope" /><slot name="actions" /></div>' },
        FilterMultiSelect: true,
        Select: true,
        UiSegmented: true,
        UiButton: true,
        UiHint: true,
        StatusDot: true,
        RelayPulseMatrix: true,
        MonitorTrendChart: true,
      },
    },
  })
  await flushPromises()
  return wrapper
}

afterEach(() => {
  vi.clearAllMocks()
  Object.assign(viewer, initialViewer)
})

describe('the KPI band: one track per cell it shows', () => {
  it('lays 3 tracks for the 3 cells shown without throughput, and 3 placeholders while loading', async () => {
    const wrapper = await render()
    const band = wrapper.get('.v2-kpis')
    expect(band.classes()).toContain('v2-kpis--3')
    expect(band.findAll('.v2-kpi')).toHaveLength(3)
    expect(rule('.v2-kpis--3')).toMatch(/grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/)
    expect(css).not.toMatch(/\.v2-kpis--4/)
    wrapper.unmount()

    api.getSnapshot.mockReturnValueOnce(new Promise(() => {}))
    api.getMatrix.mockReturnValueOnce(new Promise(() => {}))
    const loading = mount(ChannelStatusV2View, { global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, PageBar: true, FilterMultiSelect: true, Select: true, UiSegmented: true, UiButton: true, UiHint: true, StatusDot: true, RelayPulseMatrix: true, MonitorTrendChart: true } } })
    await flushPromises()
    expect(loading.findAll('.v2-kpis .v2-kpi-skel')).toHaveLength(3)
    loading.unmount()
  })

  it('lays 5 tracks with throughput', async () => {
    viewer.throughputHidden = false
    const wrapper = await render()
    expect(wrapper.get('.v2-kpis').classes()).toContain('v2-kpis--5')
    expect(wrapper.findAll('.v2-kpis .v2-kpi')).toHaveLength(5)
    wrapper.unmount()
  })
})

describe('the model table: one field per column, as wide as its content', () => {
  it('puts the platform and the model (with its health mark) in columns of their own, then the figures, then the blank', async () => {
    const wrapper = await render()
    const table = wrapper.get('[data-testid="v2-model-table"]')
    const heads = table.findAll('thead th')
    expect(heads.map((h) => h.text())).toEqual([
      'channelMonitorV2.table.platform',
      'channelMonitorV2.table.model',
      'channelMonitorV2.metrics.successRate',
      'channelMonitorV2.metrics.ttftP50',
      'channelMonitorV2.metrics.cacheRate',
      '',
    ])
    expect(heads[1].classes()).toContain('v2-th-mark')
    expect(heads.slice(2, 5).every((h) => h.classes().includes('is-num'))).toBe(true)
    expect(heads[5].classes()).toContain('v2-fill')
    expect(heads[5].attributes('aria-hidden')).toBe('true')
    const cells = table.findAll('tbody tr:first-child td')
    expect(cells[0].text()).toBe('openai')
    expect(cells[1].find('.v2-dot').exists()).toBe(true)
    expect(cells[1].text()).toBe('gpt-5.5')
    // the latency's second line: AVG · P90 (the P50 is the first line), the full reading in its title
    expect(cells[3].get('.ld-c__p').text()).toBe('1.8s')
    expect(cells[3].get('.ld-c__s').text()).toBe('AVG 2.3s · P90 3.7s')
    expect(cells[3].get('.ld-c__s').attributes('title')).toBe('AVG 2.3s · P50 1.8s · P90 3.7s')
    expect(cells.at(-1)!.classes()).toContain('v2-fill')
    // the header's word starts where the model's name does: past the 7px mark and its 10px gap
    expect(rule('.v2-table th.v2-th-mark')).toMatch(/padding-left: calc\(16px \+ 17px \+ var\(--v2-gap-half, 0px\)\);/)
    wrapper.unmount()
  })

  it('keeps the header with the rows: the tab’s body is the one scroll area, both ways', () => {
    expect(rule('.v2-tabbody')).toMatch(/overflow: auto;/)
    expect(rule('.v2-scroll')).not.toMatch(/overflow/)
    expect(rule('.v2-table thead th')).toMatch(/position: sticky;\s*top: 0;/)
    // never narrower than its content: past the box (a phone) the body scrolls sideways, nothing is squeezed
    expect(rule('.v2-table')).toMatch(/min-width: max-content;/)
  })
})

describe('the ranking: the rank right-aligned at its content’s width', () => {
  it('aligns the rank and its header right, with no fixed width', async () => {
    viewer.tab = 'users'
    const wrapper = await render()
    const table = wrapper.get('[data-testid="v2-user-table"]')
    expect(table.get('thead th').classes()).toEqual(['v2-rank', 'is-num'])
    expect(table.get('tbody td').classes()).toEqual(['v2-rank', 'is-num'])
    expect(css).not.toMatch(/\.v2-rank \{/)
    wrapper.unmount()
  })
})

describe('error categories: a category opens only when it has details', () => {
  it('gives a plain user’s list no chevrons and no button (its details are always empty)', async () => {
    viewer.tab = 'errors'
    const wrapper = await render()
    const list = wrapper.get('[data-testid="v2-errors"]')
    expect(list.classes()).toContain('v2-errs--static')
    const rows = list.findAll('[data-testid="v2-error-row"]')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.element.tagName).toBe('DIV')
      expect(row.attributes('aria-expanded')).toBeUndefined()
      expect(row.find('.v2-err__chev').exists()).toBe(false)
      await row.trigger('click')
    }
    expect(wrapper.find('[data-testid="v2-error-details"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('channelMonitorV2.errorDetail.empty')
    expect(rule('.v2-errs--static .v2-err__row')).toMatch(/grid-template-columns: minmax\(120px, 220px\) minmax\(0, 1fr\) 64px;/)
    wrapper.unmount()
  })

  it('opens an admin’s category with details, each field in its own column; a category without stays shut', async () => {
    viewer.tab = 'errors'
    viewer.isAdmin = true
    const wrapper = await render()
    const [withDetails, without] = wrapper.findAll('[data-testid="v2-error-row"]')
    expect(without.element.tagName).toBe('DIV')
    expect(without.find('.v2-err__chev').attributes('aria-hidden')).toBe('true') // the chevron's slot, kept for alignment
    expect(withDetails.element.tagName).toBe('BUTTON')
    expect(withDetails.attributes('aria-expanded')).toBe('false')
    await withDetails.trigger('click')
    const detail = wrapper.get('[data-testid="v2-error-details"] .v2-err__detail')
    expect(detail.findAll(':scope > *').map((c) => c.classes()[0])).toEqual(['v2-err__plat', 'v2-err__model', 'v2-err__code', 'v2-err__code', 'v2-err__count', 'v2-err__msg'])
    expect(detail.get('.v2-err__model').text()).toBe('gpt-5.5')
    expect(detail.get('.v2-err__count').text()).toBe('×7')
    expect(rule('.v2-err__detail')).toMatch(/grid-template-columns: subgrid;/)
    wrapper.unmount()
  })
})

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const catalog = (name: string) => ({ platforms: [{ value: name, label: name }], models: [], groups: [] })
const ranking = (name: string) => ({ items: [{ rank: 1, user_id: 1, display_label: name, metrics }] })

describe('mounted monitor refreshes', () => {
  it.each(['permission downgrade', 'account switch'])('clears viewer data and drops late responses on %s', async change => {
    Object.assign(viewer, { operator: true, channels: true, tab: 'users' })
    api.getUsers.mockResolvedValueOnce(ranking('Previous viewer'))
    api.getDimensions.mockResolvedValueOnce(catalog('Previous catalog'))
    const wrapper = await render()
    const options = () => wrapper.findAllComponents({ name: 'FilterMultiSelect' })[0].props('options')
    const oldUsers = pending<ReturnType<typeof ranking>>()
    const oldCatalog = pending<ReturnType<typeof catalog>>()
    const newUsers = pending<ReturnType<typeof ranking>>()
    const newCatalog = pending<ReturnType<typeof catalog>>()
    try {
      expect(wrapper.text()).toContain('Previous viewer')
      expect(options()).toEqual([{ value: 'Previous catalog', label: 'Previous catalog' }])
      api.getUsers.mockReturnValueOnce(oldUsers.promise).mockReturnValueOnce(newUsers.promise)
      api.getDimensions.mockReturnValueOnce(oldCatalog.promise).mockReturnValueOnce(newCatalog.promise)
      await wrapper.get('[data-testid="v2-refresh"]').trigger('click')
      await flushPromises()
      expect(api.getUsers).toHaveBeenCalledTimes(2)
      const oldRankingSignal = api.getUsers.mock.lastCall![2] as AbortSignal
      const oldCatalogSignal = api.getDimensions.mock.lastCall![2] as AbortSignal
      if (change === 'account switch') viewer.id++
      else viewer.channels = false
      await flushPromises()
      expect(oldRankingSignal.aborted).toBe(true)
      expect(oldCatalogSignal.aborted).toBe(true)
      expect(wrapper.text()).not.toContain('Previous viewer')
      expect(options()).toEqual([])
      expect(api.getUsers.mock.lastCall![1]).toBe(change === 'account switch')
      expect(api.getDimensions.mock.lastCall![1]).toBe(change === 'account switch')
      newUsers.resolve(ranking('Current viewer'))
      newCatalog.resolve(catalog('Current catalog'))
      await flushPromises()
      oldUsers.resolve(ranking('Late viewer'))
      oldCatalog.resolve(catalog('Late catalog'))
      await flushPromises()
      expect(wrapper.text()).toContain('Current viewer')
      expect(wrapper.text()).not.toContain('Late viewer')
      expect(options()).toEqual([{ value: 'Current catalog', label: 'Current catalog' }])
    } finally {
      wrapper.unmount()
    }
  })

  it('starts no request or interval after unmount during the permission lookup', async () => {
    viewer.operator = true
    const permissions = pending<void>()
    ensureLoaded.mockReturnValueOnce(permissions.promise)
    const timer = vi.spyOn(window, 'setInterval')
    try {
      const wrapper = await render()
      expect(ensureLoaded).toHaveBeenCalledOnce()
      wrapper.unmount()
      permissions.resolve()
      await flushPromises()
      expect(api.getSnapshot).not.toHaveBeenCalled()
      expect(api.getMatrix).not.toHaveBeenCalled()
      expect(api.getDimensions).not.toHaveBeenCalled()
      expect(timer).not.toHaveBeenCalled()
    } finally {
      timer.mockRestore()
    }
  })

  it('retains the pending range catalog across metrics reloads, on first load and after a range change', async () => {
    const initial = pending<ReturnType<typeof catalog>>()
    const obsolete = pending<ReturnType<typeof catalog>>()
    const week = pending<ReturnType<typeof catalog>>()
    api.getDimensions.mockReturnValueOnce(initial.promise).mockReturnValueOnce(obsolete.promise).mockReturnValueOnce(week.promise)
    const wrapper = await render()
    const options = () => wrapper.findAllComponents({ name: 'FilterMultiSelect' })[0].props('options')
    const group = wrapper.getComponent({ name: 'Select' })
    const range = wrapper.getComponent('[data-testid="v2-range"]')
    try {
      const firstSignal = api.getDimensions.mock.lastCall![2] as AbortSignal
      group.vm.$emit('update:modelValue', 'platform')
      await flushPromises()
      expect(firstSignal.aborted).toBe(false)
      expect(api.getDimensions).toHaveBeenCalledTimes(1)
      initial.resolve(catalog('90m'))
      await flushPromises()
      expect(options()).toEqual([{ value: '90m', label: '90m' }])
      range.vm.$emit('update:modelValue', '24h')
      await flushPromises()
      expect(options()).toEqual([])
      const obsoleteSignal = api.getDimensions.mock.lastCall![2] as AbortSignal
      range.vm.$emit('update:modelValue', '7d')
      await flushPromises()
      expect(obsoleteSignal.aborted).toBe(true)
      const [query, , signal] = api.getDimensions.mock.lastCall!
      expect(query.range).toBe('7d')
      group.vm.$emit('update:modelValue', 'platform_model')
      await flushPromises()
      expect(signal.aborted).toBe(false)
      expect(api.getDimensions).toHaveBeenCalledTimes(3)
      week.resolve(catalog('7d'))
      await flushPromises()
      obsolete.resolve(catalog('24h'))
      await flushPromises()
      expect(options()).toEqual([{ value: '7d', label: '7d' }])
    } finally {
      wrapper.unmount()
    }
  })

  it('retains the displayed snapshot, matrix coverage, buckets and rows when a staged refresh is superseded', async () => {
    const row = (id: number) => ({
      group_id: id, platform: 'openai', group_name: 'original', metrics, health,
      buckets: [{ bucket_start: '2026-11-29T04:00:00Z', metrics, health }],
    })
    const original = { items: [row(1), row(2)], coverage: { coverage_complete: true } }
    api.getMatrix.mockResolvedValueOnce(structuredClone(original))
    const wrapper = await render()
    const matrix = wrapper.getComponent({ name: 'RelayPulseMatrix' })
    const kpi = () => wrapper.get('.v2-kpi__v').text()
    const before = kpi()
    let now = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const resume = pending<void>()
    const yieldTask = vi.spyOn(scheduler, 'yieldToMain').mockReturnValue(resume.promise)
    try {
      const changed = {
        ...row(2), group_name: 'changed',
        get buckets() {
          now = 10
          return [{ ...row(2).buckets[0], metrics: { ...metrics, rpm: 20 } }]
        },
      }
      api.getMatrix.mockResolvedValueOnce({ items: [changed, row(3)], coverage: { coverage_complete: false } })
      api.getSnapshot.mockResolvedValueOnce({
        health, config: {}, coverage: { coverage_complete: false }, trend: [], metrics: { ...metrics, error_rate: 0.66 },
      })
      await wrapper.get('[data-testid="v2-refresh"]').trigger('click')
      await flushPromises()
      expect(yieldTask).toHaveBeenCalledOnce()
      const unchanged = () => {
        expect(kpi()).toBe(before)
        expect(matrix.props('coverage')).toEqual(original.coverage)
        expect(matrix.props('rows')).toEqual(original.items)
      }
      unchanged()
      api.getSnapshot.mockRejectedValueOnce(new Error('failed replacement'))
      wrapper.getComponent('[data-testid="v2-range"]').vm.$emit('update:modelValue', '7d')
      await flushPromises()
      resume.resolve()
      await flushPromises()
      unchanged()
    } finally {
      resume.resolve()
      clock.mockRestore()
      yieldTask.mockRestore()
      wrapper.unmount()
    }
  })
})
