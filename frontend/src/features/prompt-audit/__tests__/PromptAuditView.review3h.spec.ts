import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { PromptAuditConfig, PromptDeletePreview } from '../types'
import { SCANNER_CATALOG, emptyEventFilters, eventFilterPayload } from '../viewModel'
import PromptAuditView from '../PromptAuditView.vue'
import FilterDeleteDialog from '../components/FilterDeleteDialog.vue'
import EventWorkspace from '../components/EventWorkspace.vue'

const mocks = vi.hoisted(() => ({
  getConfig: vi.fn(), updateConfig: vi.fn(), probeEndpoint: vi.fn(), getRuntime: vi.fn(), listEvents: vi.fn(),
  getEvent: vi.fn(), deleteEvent: vi.fn(), batchDeleteEvents: vi.fn(), previewDelete: vi.fn(), deleteEventsByFilter: vi.fn(), listGroups: vi.fn(),
  showSuccess: vi.fn(), showError: vi.fn(),
}))
vi.mock('../api', () => ({ default: mocks }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: mocks.showSuccess, showError: mocks.showError }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ locale: { value: 'en' }, t: (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, token) => String(params?.[token] ?? `{${token}}`)) }) }
})
enableAutoUnmount(afterEach)

const config = (): PromptAuditConfig => ({
  enabled: true, blocking_enabled: false, blocking_latest_turn_only: false, store_pass_events: false, effective_mode: 'async_audit', strategy: 'priority',
  worker_count: 4, queue_capacity: 100, scanners: SCANNER_CATALOG.map((item) => item.id), all_groups: true, group_ids: [], endpoints: [],
  config_version: 7, updated_at: '2026-07-16T00:00:00Z', updated_by: 1, change_summary: '{}',
})
const preview = (token: string, count = 3): PromptDeletePreview => ({ matched_count: count, filter_summary: {}, snapshot_max_id: 10, filter_hash: 'a'.repeat(64), confirmation_token: token, expires_at: '2026-07-16T00:05:00Z' })
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const event = (id: number) => ({ id, created_at: '2026-07-16T00:00:00Z', decision: 'pass', risk_level: 'low', snapshot: { request_id: `r${id}`, user_id: 1, prompt_hash: 'h', endpoint: '/v1', redacted_preview: '' } })
const pageOf = (...ids: number[]) => ({ items: ids.map(event), total: ids.length, page: 1, page_size: 20, pages: 1 })

const EventsStub = defineComponent({
  props: ['events', 'filters', 'selectedIds'],
  emits: ['filters-change', 'search', 'selection', 'page', 'page-size', 'view', 'delete', 'preview-delete'],
  template: '<div data-test="events"><span v-for="e in events" :key="e.id" class="ev">{{ e.id }}</span><button data-test="open-delete" @click="$emit(\'preview-delete\')">d</button><button data-test="search-a" @click="$emit(\'search\', { ...filters, keyword: \'a\' })">a</button><button data-test="search-b" @click="$emit(\'search\', { ...filters, keyword: \'b\' })">b</button><button data-test="select" @click="$emit(\'selection\', [9])">s</button></div>',
})
const mountView = () =>
  mount(PromptAuditView, {
    attachTo: document.body,
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: { template: '<div><slot name="scope" /><slot name="actions" /></div>' },
        RuntimeOverview: true, EndpointPool: true, PolicyPanel: true, EventDetailDrawer: true, ConfirmDialog: true,
        EventWorkspace: EventsStub,
        BaseDialog: { props: ['show'], template: '<div v-if="show" data-test="dialog"><slot /><slot name="footer" /></div>' },
      },
    },
  })

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.getConfig.mockResolvedValue(config())
  mocks.getRuntime.mockRejectedValue(new Error('off'))
  mocks.listGroups.mockResolvedValue([])
  mocks.listEvents.mockResolvedValue(pageOf())
  mocks.deleteEventsByFilter.mockResolvedValue({ deleted_events: 1, deleted_jobs: 1 })
})

describe('prompt audit delete by filter (3H review fixes)', () => {
  it('3H-1 #2 a preview read before the keyword was narrowed never decides the delete', async () => {
    const first = deferred<PromptDeletePreview>()
    mocks.previewDelete.mockImplementationOnce(() => first.promise).mockResolvedValueOnce(preview('fresh-token', 1))
    const w = mountView()
    await flushPromises()
    await w.get('[data-test="open-delete"]').trigger('click')
    await w.get('[data-test="run-delete-preview"]').trigger('click')
    await w.get('#pa-fd-keyword').setValue('invoice')
    first.resolve(preview('stale-token', 40))
    await flushPromises()
    expect(w.find('[data-test="delete-preview-result"]').exists()).toBe(false)
    await w.get('[data-test="confirm-filter-delete"]').trigger('click')
    await flushPromises()
    expect(mocks.deleteEventsByFilter).toHaveBeenCalledTimes(1)
    const [sentFilters, sentPreview] = mocks.deleteEventsByFilter.mock.calls[0]
    expect(sentFilters.keyword).toBe('invoice')
    expect(sentPreview.confirmation_token).toBe('fresh-token')
    expect(mocks.previewDelete.mock.calls[1][0].keyword).toBe('invoice')
  })

  it('3H-1 #2 a preview coming back after the dialog was closed and opened again is dropped', async () => {
    const first = deferred<PromptDeletePreview>()
    mocks.previewDelete.mockImplementationOnce(() => first.promise)
    const w = mountView()
    await flushPromises()
    await w.get('[data-test="open-delete"]').trigger('click')
    await w.get('[data-test="run-delete-preview"]').trigger('click')
    w.getComponent(FilterDeleteDialog).vm.$emit('close')
    await flushPromises()
    await w.get('[data-test="open-delete"]').trigger('click')
    first.resolve(preview('stale-token'))
    await flushPromises()
    expect(w.getComponent(FilterDeleteDialog).props('preview')).toBeNull()
    expect(w.getComponent(FilterDeleteDialog).props('previewing')).toBe(false)
  })

  it('3H-1 #2 a relative window deletes with the bounds its own preview resolved', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-16T00:00:00Z'))
    mocks.previewDelete.mockResolvedValue(preview('token-7d'))
    try {
      const w = mountView()
      await flushPromises()
      await w.get('[data-test="open-delete"]').trigger('click')
      await w.get('[data-test="run-delete-preview"]').trigger('click')
      await flushPromises()
      vi.setSystemTime(new Date('2026-07-16T00:03:00Z'))
      await w.get('[data-test="confirm-filter-delete"]').trigger('click')
      await flushPromises()
      expect(mocks.previewDelete).toHaveBeenCalledTimes(1)
      const [sentFilters, sentPreview] = mocks.deleteEventsByFilter.mock.calls[0]
      expect(sentFilters.end_at).toBe(mocks.previewDelete.mock.calls[0][0].end_at)
      expect(sentPreview.confirmation_token).toBe('token-7d')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('prompt audit id conditions (3H review fixes)', () => {
  it('3H-1 #3 an id that is not a positive whole number is marked and stops the preview and the delete', async () => {
    const w = mount(FilterDeleteDialog, {
      attachTo: document.body,
      props: { show: true, initialFilters: emptyEventFilters(), preview: null, previewing: false, deleting: false },
      global: { stubs: { BaseDialog: { template: '<div><slot /><slot name="footer" /></div>' } } },
    })
    // The user id field (`#pa-fd-user` before the fix, a number input).
    const userInput = () => w.get('[data-test="delete-user_id"], #pa-fd-user')
    for (const typed of ['1.5', '-3', '0']) {
      await userInput().setValue(typed)
      await w.get('[data-test="confirm-filter-delete"]').trigger('click')
      await w.get('[data-test="run-delete-preview"]').trigger('click')
    }
    expect(w.emitted('confirm')).toBeUndefined()
    expect(w.emitted('preview')).toBeUndefined()
    for (const typed of ['1.5', 'abc', '-3', '0']) {
      await userInput().setValue(typed)
      expect((userInput().element as HTMLInputElement).value).toBe(typed)
      expect(w.get('[data-field="user_id"]').text()).toContain('admin.promptAudit.events.idInvalid')
      expect(w.get('[data-test="confirm-filter-delete"]').attributes('disabled')).toBeDefined()
      expect(w.get('[data-test="run-delete-preview"]').attributes('disabled')).toBeDefined()
    }
    await userInput().setValue('42')
    await w.get('[data-test="confirm-filter-delete"]').trigger('click')
    expect(w.emitted('confirm')?.[0][0]).toMatchObject({ user_id: '42' })
    expect(eventFilterPayload(w.emitted('confirm')![0][0] as never)).toMatchObject({ user_id: 42 })
  })

  it('3H-1 #3 the request mapping refuses an invalid id instead of leaving it out', () => {
    const filters = { ...emptyEventFilters(), user_id: '1.5', start_at: '2026-01-01T00:00:00Z', end_at: '2026-02-01T00:00:00Z' }
    expect(() => eventFilterPayload(filters)).toThrow(/invalid id filter/)
    expect(() => eventFilterPayload({ ...filters, user_id: '', group_id: 'x' })).toThrow(/invalid id filter/)
  })

  it('3H-1 #3 the list keeps an invalid id in its field, marks it and does not search', async () => {
    const w = mount(EventWorkspace, {
      props: { events: [], total: 0, page: 1, pageSize: 20, filters: emptyEventFilters(), selectedIds: [], loading: false, error: '' },
      global: { stubs: { Pagination: true, UiMenu: true, ListToolRow: { template: '<div><slot /><slot name="more" /></div>' } } },
    })
    const input = w.get('[data-filter="user_id"] input')
    await input.setValue('1.5')
    await input.trigger('change')
    expect(w.emitted('search')).toBeUndefined()
    expect(w.get('[data-filter="user_id"]').text()).toContain('admin.promptAudit.events.idInvalid')
    expect(input.attributes('aria-invalid')).toBe('true')
    await input.setValue('7')
    await input.trigger('change')
    expect(w.emitted('search')?.[0][0]).toMatchObject({ user_id: '7' })
  })
})

describe('prompt audit events list (3H review fixes)', () => {
  it('3H-1 #12 a late answer for an older search neither replaces the events nor clears the selection', async () => {
    const older = deferred<unknown>()
    mocks.listEvents.mockResolvedValueOnce(pageOf()).mockImplementationOnce(() => older.promise).mockResolvedValueOnce(pageOf(2))
    const w = mountView()
    await flushPromises()
    await w.get('[data-test="search-a"]').trigger('click')
    await w.get('[data-test="search-b"]').trigger('click')
    await flushPromises()
    await w.get('[data-test="select"]').trigger('click')
    older.resolve(pageOf(1))
    await flushPromises()
    expect(mocks.listEvents.mock.calls[2][0].keyword).toBe('b')
    expect(w.findAll('.ev').map((e) => e.text())).toEqual(['2'])
    expect(w.getComponent(EventsStub).props('selectedIds')).toEqual([9])
  })
})
