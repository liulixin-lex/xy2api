// Round 17 review: opened from the rolling "last 24 hours", the cleanup dialog has no range until the operator picks
// whole days; the submission waits for them, and both the dialog and the confirmation write out the bounds deleted.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import UsageCleanupDialog from '../UsageCleanupDialog.vue'

const { listCleanupTasks, createCleanupTask, showError, showSuccess } = vi.hoisted(() => ({
  listCleanupTasks: vi.fn(), createCleanupTask: vi.fn(), showError: vi.fn(), showSuccess: vi.fn()
}))
vi.mock('@/components/admin/usage/UsageFilters.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/api/admin/usage', () => ({ adminUsageAPI: { listCleanupTasks, createCleanupTask } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError, showSuccess }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}:${JSON.stringify(p)}` : key) }) }))
enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.clearAllMocks()
  listCleanupTasks.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 5 })
  createCleanupTask.mockResolvedValue({ id: 9 })
})

const ConfirmStub = { props: ['show', 'message'], emits: ['confirm', 'cancel'], template: '<div v-if="show" data-testid="confirm"><p class="msg">{{ message }}</p><button class="ok" @click="$emit(\'confirm\')" /></div>' }

async function openDialog(startDate: string, endDate: string) {
  const wrapper = mount(UsageCleanupDialog, {
    props: { show: false, filters: { user_id: 3, status_code: 429 }, startDate, endDate },
    global: { stubs: { BaseDialog: { template: '<div><slot/><slot name="footer"/></div>' }, UsageFilters: true, ConfirmDialog: ConfirmStub, Pagination: true } },
  })
  await wrapper.setProps({ show: true })
  await flushPromises()
  return wrapper
}

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

describe('cleanup range (round 17 review)', () => {
  it('opens without a range from the rolling 24 hours and cannot be submitted until both days are picked', async () => {
    const w = await openDialog('', '')
    const submit = w.get('[data-testid="cleanup-submit"]')
    expect((w.get('[data-testid="cleanup-start"]').element as HTMLInputElement).value).toBe('')
    expect((w.get('[data-testid="cleanup-end"]').element as HTMLInputElement).value).toBe('')
    expect(w.find('[data-testid="cleanup-range-missing"]').exists()).toBe(true)
    expect(submit.attributes('disabled')).toBeDefined()
    await submit.trigger('click')
    expect(w.find('[data-testid="confirm"]').exists()).toBe(false)

    await w.get('[data-testid="cleanup-start"]').setValue('2026-11-20')
    expect(submit.attributes('disabled')).toBeDefined()
    await w.get('[data-testid="cleanup-end"]').setValue('2026-11-21')
    expect(submit.attributes('disabled')).toBeUndefined()
    expect(w.get('[data-testid="cleanup-bounds"]').text()).toBe(`admin.usage.cleanup.rangeBounds:${JSON.stringify({ start: '2026-11-20', end: '2026-11-21', timezone: zone })}`)
  })

  it('states the exact days in the confirmation and deletes exactly those', async () => {
    const w = await openDialog('', '')
    await w.get('[data-testid="cleanup-start"]').setValue('2026-11-20')
    await w.get('[data-testid="cleanup-end"]').setValue('2026-11-21')
    await w.get('[data-testid="cleanup-submit"]').trigger('click')
    // The page's user filter is applied and named; its errors-tab status code is not a usage filter at all.
    const userItem = `admin.usage.cleanup.filterItem:${JSON.stringify({ label: 'admin.usage.userFilter', value: '#3' })}`
    expect(w.get('[data-testid="confirm"] .msg').text()).toBe(`admin.usage.cleanup.confirmRangeFiltered:${JSON.stringify({ start: '2026-11-20', end: '2026-11-21', timezone: zone, filters: userItem })}`)
    await w.get('[data-testid="confirm"] .ok').trigger('click')
    await flushPromises()
    expect(createCleanupTask).toHaveBeenCalledTimes(1)
    const payload = createCleanupTask.mock.calls[0][0]
    expect(payload).toMatchObject({ start_date: '2026-11-20', end_date: '2026-11-21', timezone: zone, user_id: 3 })
    expect(payload).not.toHaveProperty('status_code')
  })

  it('keeps a range the page hands over (a calendar range) and still writes it out', async () => {
    const w = await openDialog('2026-11-01', '2026-11-07')
    expect(w.get('[data-testid="cleanup-submit"]').attributes('disabled')).toBeUndefined()
    expect(w.get('[data-testid="cleanup-bounds"]').text()).toContain('"start":"2026-11-01","end":"2026-11-07"')
  })

  it('refuses a last day before the first', async () => {
    const w = await openDialog('', '')
    await w.get('[data-testid="cleanup-start"]').setValue('2026-11-21')
    await w.get('[data-testid="cleanup-end"]').setValue('2026-11-20')
    expect(w.find('[data-testid="cleanup-range-invalid"]').exists()).toBe(true)
    expect(w.get('[data-testid="cleanup-submit"]').attributes('disabled')).toBeDefined()
  })
})
