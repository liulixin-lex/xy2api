// Round 17 review: the cleanup dialog offers only the filters the cleanup API applies, names any page filter it cannot
// apply and waits for that to be acknowledged, lists exactly the applied filters in the confirmation, and is ready
// only for days in order, not after today and valid in their inputs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import UsageCleanupDialog from '../UsageCleanupDialog.vue'
import { CLEANUP_IGNORED_FILTERS, cleanupFilterPayload, describeCleanupFilters, ignoredCleanupFilters } from '../cleanupFilters'

const { listCleanupTasks, createCleanupTask, showError, showSuccess } = vi.hoisted(() => ({
  listCleanupTasks: vi.fn(), createCleanupTask: vi.fn(), showError: vi.fn(), showSuccess: vi.fn()
}))
vi.mock('@/components/admin/usage/UsageFilters.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/api/admin/usage', () => ({ adminUsageAPI: { listCleanupTasks, createCleanupTask } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError, showSuccess }) }))
const t = (key: string, p?: Record<string, unknown>) => (p ? `${key}:${JSON.stringify(p)}` : key)
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t }) }))
enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.clearAllMocks()
  listCleanupTasks.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 5 })
  createCleanupTask.mockResolvedValue({ id: 9 })
})
afterEach(() => { vi.useRealTimers() })

const ConfirmStub = { props: ['show', 'message'], emits: ['confirm', 'cancel'], template: '<div v-if="show" data-testid="confirm"><p class="msg">{{ message }}</p><button class="ok" @click="$emit(\'confirm\')" /></div>' }

async function openDialog(filters: Record<string, unknown>, startDate = '2026-11-20', endDate = '2026-11-21') {
  const wrapper = mount(UsageCleanupDialog, {
    props: { show: false, filters, startDate, endDate },
    global: { stubs: { BaseDialog: { template: '<div><slot/><slot name="footer"/></div>' }, ConfirmDialog: ConfirmStub, Pagination: true } },
  })
  await wrapper.setProps({ show: true })
  await flushPromises()
  return wrapper
}

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const item = (label: string, value: string) => t('admin.usage.cleanup.filterItem', { label, value })
const submitDisabled = (w: Awaited<ReturnType<typeof openDialog>>) => w.get('[data-testid="cleanup-submit"]').attributes('disabled') !== undefined

describe('cleanup filters (round 17 review)', () => {
  it('shows the filter form in its cleanup mode', async () => {
    const w = await openDialog({})
    expect(w.find('[mode="cleanup"]').exists()).toBe(true)
  })

  it('names the page filters cleanup cannot apply and waits for their acknowledgement', async () => {
    const w = await openDialog({ user_id: 3, result: 3, billing_mode: 'token', native_compaction_v2: true, upstream_model_mismatch: true })
    const notice = w.get('[data-testid="cleanup-ignored"]')
    const items = notice.findAll('li').map((li) => li.text())
    expect(items).toEqual([
      item('admin.usage.result', 'admin.usage.resultFailed'),
      item('admin.usage.billingMode', 'admin.usage.billingModeToken'),
      item('usage.compactionFilter', 'usage.compactionOnly'),
      item('admin.usage.upstreamModelAudit', 'admin.usage.upstreamModelMismatchOnly'),
    ])
    expect(notice.text()).toContain('admin.usage.cleanup.ignoredTitle')

    // The range is ready, but the submission waits for the acknowledgement.
    expect(w.find('[data-testid="cleanup-bounds"]').exists()).toBe(true)
    expect(submitDisabled(w)).toBe(true)
    await w.get('[data-testid="cleanup-submit"]').trigger('click')
    expect(w.find('[data-testid="confirm"]').exists()).toBe(false)

    await w.get('[data-testid="cleanup-ignored-ack"]').setValue(true)
    expect(submitDisabled(w)).toBe(false)
    await w.get('[data-testid="cleanup-submit"]').trigger('click')
    // The confirmation lists only what is applied: the user, not the result ("failed") or the others.
    expect(w.get('[data-testid="confirm"] .msg').text()).toBe(t('admin.usage.cleanup.confirmRangeFiltered', {
      start: '2026-11-20', end: '2026-11-21', timezone: zone, filters: item('admin.usage.userFilter', '#3'),
    }))
    await w.get('[data-testid="confirm"] .ok').trigger('click')
    await flushPromises()
    const payload = createCleanupTask.mock.calls[0][0]
    expect(payload).toEqual({ start_date: '2026-11-20', end_date: '2026-11-21', timezone: zone, user_id: 3 })
  })

  it('asks for the acknowledgement again each time it opens', async () => {
    const w = await openDialog({ result: 3 })
    await w.get('[data-testid="cleanup-ignored-ack"]').setValue(true)
    expect(submitDisabled(w)).toBe(false)
    await w.setProps({ show: false })
    await w.setProps({ show: true })
    await flushPromises()
    expect((w.get('[data-testid="cleanup-ignored-ack"]').element as HTMLInputElement).checked).toBe(false)
    expect(submitDisabled(w)).toBe(true)
  })

  it('says when no filter narrows the range, with no notice to acknowledge', async () => {
    const w = await openDialog({ result: null, billing_mode: undefined, native_compaction_v2: null })
    expect(w.find('[data-testid="cleanup-ignored"]').exists()).toBe(false)
    expect(submitDisabled(w)).toBe(false)
    await w.get('[data-testid="cleanup-submit"]').trigger('click')
    expect(w.get('[data-testid="confirm"] .msg').text()).toBe(t('admin.usage.cleanup.confirmRangeAll', { start: '2026-11-20', end: '2026-11-21', timezone: zone }))
  })

  it('lists every applied filter in the form order, exactly as sent', async () => {
    const filters = { user_id: 3, api_key_id: 5, model: 'gpt-4', account_id: 7, request_type: 'stream', billing_type: 1, group_id: 2 }
    const w = await openDialog(filters)
    await w.get('[data-testid="cleanup-submit"]').trigger('click')
    expect(w.get('[data-testid="confirm"] .msg').text()).toBe(t('admin.usage.cleanup.confirmRangeFiltered', {
      start: '2026-11-20', end: '2026-11-21', timezone: zone,
      filters: [
        item('admin.usage.userFilter', '#3'),
        item('usage.apiKeyFilter', '#5'),
        item('usage.model', 'gpt-4'),
        item('admin.usage.account', '#7'),
        item('usage.type', 'usage.stream'),
        item('admin.usage.billingType', 'admin.usage.billingTypeSubscription'),
        item('admin.usage.group', '#2'),
      ].join('admin.usage.cleanup.filterJoin'),
    }))
    await w.get('[data-testid="confirm"] .ok').trigger('click')
    await flushPromises()
    expect(createCleanupTask.mock.calls[0][0]).toEqual({ start_date: '2026-11-20', end_date: '2026-11-21', timezone: zone, ...filters, stream: true })
  })
})

describe('cleanup readiness (round 17 review)', () => {
  it('refuses a last day after today in the zone the task is sent with', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 3, 12, 0, 0))
    const w = await openDialog({}, '', '')
    await w.get('[data-testid="cleanup-start"]').setValue('2026-12-01')
    await w.get('[data-testid="cleanup-end"]').setValue('2026-12-04')
    expect(w.find('[data-testid="cleanup-range-future"]').exists()).toBe(true)
    expect(w.find('[data-testid="cleanup-bounds"]').exists()).toBe(false)
    expect(submitDisabled(w)).toBe(true)
    await w.get('[data-testid="cleanup-submit"]').trigger('click')
    expect(w.find('[data-testid="confirm"]').exists()).toBe(false)

    await w.get('[data-testid="cleanup-end"]').setValue('2026-12-03')
    expect(w.find('[data-testid="cleanup-range-future"]').exists()).toBe(false)
    expect(submitDisabled(w)).toBe(false)
  })

  it('refuses a range the date inputs themselves reject', async () => {
    const w = await openDialog({}, '', '')
    await w.get('[data-testid="cleanup-start"]').setValue('2026-11-20')
    await w.get('[data-testid="cleanup-end"]').setValue('2026-11-21')
    expect(submitDisabled(w)).toBe(false)

    const end = w.get('[data-testid="cleanup-end"]')
    ;(end.element as HTMLInputElement).setCustomValidity('rejected by the browser')
    await end.trigger('input')
    expect(w.find('[data-testid="cleanup-range-bad-input"]').exists()).toBe(true)
    expect(submitDisabled(w)).toBe(true)
    await w.get('[data-testid="cleanup-submit"]').trigger('click')
    expect(w.find('[data-testid="confirm"]').exists()).toBe(false)

    ;(end.element as HTMLInputElement).setCustomValidity('')
    await end.trigger('input')
    expect(submitDisabled(w)).toBe(false)
  })
})

describe('cleanupFilters helpers', () => {
  it('sends none of the filters cleanup ignores', () => {
    const page = { result: 3, billing_mode: 'token', native_compaction_v2: true, upstream_model_mismatch: false, error_phase: 'upstream', status_code: 429 }
    expect(cleanupFilterPayload(page as never)).toEqual({})
    expect(ignoredCleanupFilters(page as never, t).map((line) => line.key)).toEqual([...CLEANUP_IGNORED_FILTERS])
  })

  it('lists a legacy stream flag as the request type and prefers the filter form names', () => {
    expect(describeCleanupFilters({ stream: false }, t)).toEqual([{ key: 'request_type', label: 'usage.type', text: 'usage.sync' }])
    expect(describeCleanupFilters({ group_id: 2, user_id: 3 }, t, { group: 'VIP' }).map((line) => line.text)).toEqual(['#3', 'VIP'])
  })
})
