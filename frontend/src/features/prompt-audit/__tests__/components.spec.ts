import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import DataTable from '@/components/common/DataTable.vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import Select from '@/components/common/Select.vue'
import EndpointPool from '../components/EndpointPool.vue'
import PolicyPanel from '../components/PolicyPanel.vue'
import EventWorkspace from '../components/EventWorkspace.vue'
import EventDetailDrawer from '../components/EventDetailDrawer.vue'
import FilterDeleteDialog from '../components/FilterDeleteDialog.vue'
import type { PromptAuditDraft, PromptAuditEndpointDraft, PromptAuditEvent, PromptEventFilters } from '../types'
import { emptyEventFilters, resolveDeleteRangeFilters, SCANNER_CATALOG } from '../viewModel'

const toast = vi.hoisted(() => ({ showError: vi.fn(), showSuccess: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => toast }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ locale: { value: 'en' }, t: (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, token) => String(params?.[token] ?? `{${token}}`)) }) }
})

const DialogStub = defineComponent({ props: ['show', 'title'], emits: ['close'], template: '<div v-if="show" data-test="dialog"><slot /><slot name="footer" /></div>' })
const PaginationStub = defineComponent({ props: ['total', 'page', 'pageSize'], emits: ['update:page', 'update:pageSize'], template: '<div data-test="pagination" />' })
const DrawerStub = defineComponent({ props: ['open'], emits: ['update:open', 'prev', 'next'], template: '<div v-if="open" data-test="drawer"><slot name="title" /><slot name="header" /><slot name="tabs" /><slot /></div>' })
const MenuStub = defineComponent({ props: ['open', 'items'], emits: ['update:open', 'select'], template: '<div v-if="open" data-test="menu"><button v-for="item in items" :key="item.key" :data-test="`menu-${item.key}`" @click="$emit(\'select\', item)">{{ item.label }}</button></div>' })

const endpoint = (): PromptAuditEndpointDraft => ({
  id: 'guard-1', name: 'Guard One', protocol: 'openai_compatible', base_url: 'http://127.0.0.1:8000',
  model: 'guard-model', timeout_ms: 3000, input_limit: 4000, enabled: true,
  has_token: true, token_status: 'configured', token: '', clear_token: false,
})

const sampleEvent = (patch: Partial<PromptAuditEvent> = {}): PromptAuditEvent => ({
  id: 1, job_id: 1, decision: 'critical', risk_level: 'critical', action: 'Block', categories: ['pii'], matched_scanners: ['pii'], scanner_scores: { pii: 1 }, scanner_evidence: { pii: 'redacted' }, scanner_backend: 'qwen3guard-openai', scanner_version: '1', guard_endpoint_id: 'guard-1', policy_id: 'priority', policy_version: 1, config_version: 1, chunk_total: 1, latency_ms: 10, issue_summaries: [], created_at: '2026-07-16T00:00:00Z',
  snapshot: { request_id: 'req-1', user_id: 1, username: 'alice', user_email: 'alice@example.test', api_key_id: 2, api_key_name: 'alice-key', group_id: 3, group_name: 'Alpha', provider: 'openai', endpoint: '/v1/chat/completions', protocol: 'openai_chat', model: 'gpt-test', prompt_hash: 'a'.repeat(64), redacted_preview: 'redacted prompt body', full_prompt: 'complete unmasked prompt body', prompt_length: 10, message_count: 1, stage: 'http' },
  ...patch,
})

describe('Prompt Audit components', () => {
  beforeEach(() => {
    localStorage.removeItem('prompt-events-hidden-columns')
    vi.restoreAllMocks()
    toast.showError.mockReset()
    toast.showSuccess.mockReset()
  })

  it('edits a saved endpoint with blank-secret keep, explicit clear, replacement, and probe actions', async () => {
    const wrapper = mount(EndpointPool, {
      props: { endpoints: [endpoint()], probeResults: {}, probingIds: [] },
      global: { stubs: { BaseDialog: DialogStub } },
    })
    expect(wrapper.text()).toContain('admin.promptAudit.pool.configured')
    await wrapper.get('[data-test="endpoint-edit"]').trigger('click')
    const token = wrapper.get<HTMLInputElement>('[aria-label="admin.promptAudit.pool.apiKey"]')
    expect(token.element.value).toBe('')
    expect(token.attributes('placeholder')).toContain('admin.promptAudit.pool.keepSecret')

    // Clearing the saved key is a switch now; a new key typed after it wins over the clear.
    await wrapper.get('[data-test="endpoint-clear-token"]').trigger('click')
    expect(wrapper.get('[data-test="endpoint-clear-token"]').attributes('aria-checked')).toBe('true')
    await token.setValue('replacement-canary')
    await wrapper.get('[data-test="save-endpoint"]').trigger('click')
    const updated = wrapper.emitted('update:endpoints')?.at(-1)?.[0] as PromptAuditEndpointDraft[]
    expect(updated[0]).toMatchObject({ token: 'replacement-canary', clear_token: false })

    await wrapper.get('[data-test="endpoint-probe"]').trigger('click')
    expect(wrapper.emitted('probe')?.[0]?.[0]).toMatchObject({ id: 'guard-1' })
  })

  it('surfaces an undecryptable saved credential and prompts for re-entry', async () => {
    const invalidEndpoint = { ...endpoint(), token_status: 'invalid' }
    const wrapper = mount(EndpointPool, {
      props: { endpoints: [invalidEndpoint], probeResults: {}, probingIds: [] },
      global: { stubs: { BaseDialog: DialogStub } },
    })
    expect(wrapper.text()).toContain('admin.promptAudit.pool.invalid')
    expect(wrapper.text()).not.toContain('admin.promptAudit.pool.configured')

    await wrapper.get('[data-test="endpoint-edit"]').trigger('click')
    const token = wrapper.get<HTMLInputElement>('[aria-label="admin.promptAudit.pool.apiKey"]')
    expect(token.attributes('placeholder')).toContain('admin.promptAudit.pool.reenterSecret')
  })

  it('supports group search, stale configured groups, nine scanners, and bounded worker inputs', async () => {
    const draft: PromptAuditDraft = {
      enabled: true, blocking_enabled: false, blocking_latest_turn_only: false, store_pass_events: false, effective_mode: 'async_audit', strategy: 'priority',
      worker_count: 4, queue_capacity: 100, scanners: SCANNER_CATALOG.map((item) => item.id), all_groups: false, group_ids: [1, 99],
      endpoints: [endpoint()], config_version: 1, updated_at: '', updated_by: 0, change_summary: '',
    }
    const wrapper = mount(PolicyPanel, {
      props: { draft, groups: [{ id: 1, name: 'Alpha', platform: 'openai', status: 'active' }, { id: 2, name: 'Beta', platform: 'claude', status: 'inactive' }] },
    })
    expect(wrapper.text()).toContain('99')
    expect(wrapper.findAll('input[type="checkbox"]').filter((input) => SCANNER_CATALOG.some((scanner) => input.attributes('aria-label') === `admin.promptAudit.scanners.${scanner.id}`))).toHaveLength(9)
    await wrapper.get('[aria-label="admin.promptAudit.policy.searchGroups"]').setValue('Beta')
    expect(wrapper.text()).toContain('Beta')
    expect(wrapper.text()).not.toContain('Alpha')
    await wrapper.get('[aria-label="admin.promptAudit.policy.workerCount"]').setValue('6')
    const emitted = wrapper.emitted('update:draft')?.at(-1)?.[0] as PromptAuditDraft
    expect(emitted.worker_count).toBe(6)
  })

  it('lists event fields in independent columns with copy buttons, applies filters at once and opens delete by filter from more', async () => {
    const event = sampleEvent()
    const wrapper = mount(EventWorkspace, {
      props: { events: [event], total: 1, page: 1, pageSize: 20, filters: emptyEventFilters(), selectedIds: [], loading: false, error: '' },
      global: { stubs: { Pagination: PaginationStub, UiMenu: MenuStub } },
    })
    const who = wrapper.get('[data-test="event-1"]')
    expect(who.text()).toContain('alice@example.test')
    expect(wrapper.get('[data-test="event-key-1"]').text()).toContain('alice-key')
    const keys = () => wrapper.getComponent(DataTable).props('columns').map(column => column.key)
    const defaults = ['created_at', 'user_email', 'api_key_name', 'endpoint', 'model', 'decision', 'risk_level', 'preview', 'actions']
    expect(keys()).toEqual(defaults)
    expect(who.findAll('[data-test="copy-value"]')).toHaveLength(1)
    expect(wrapper.get('[data-test="event-key-1"]').text()).toBe('alice-key')
    expect(wrapper.text()).toContain('admin.promptAudit.decisions.critical')
    expect(wrapper.text()).toContain('admin.promptAudit.riskLevels.critical')
    const settings = wrapper.getComponent(ListColumnSettings)
    for (const key of ['username', 'group_name', 'group_id', 'protocol', 'stage', 'categories']) settings.vm.$emit('toggle', key)
    await flushPromises()
    expect(keys()).toEqual(['created_at', 'user_email', 'username', 'api_key_name', 'group_name', 'group_id', 'endpoint', 'model', 'protocol', 'stage', 'decision', 'risk_level', 'categories', 'preview', 'actions'])
    expect(wrapper.text()).toContain('Alpha')
    expect(wrapper.text()).toContain('admin.promptAudit.scanners.pii')
    settings.vm.$emit('reset')
    await flushPromises()
    expect(keys()).toEqual(defaults)

    // A filter applies at once (no search button): the decision segment emits the search with it.
    const flag = wrapper.get('[data-test="events-decision"]').findAll('button').find((button) => button.text() === 'admin.promptAudit.decisions.flag')
    await flag!.trigger('click')
    expect((wrapper.emitted('search')?.at(-1)?.[0] as PromptEventFilters).decision).toBe('flag')
    expect(wrapper.emitted('filters-change')).toHaveLength(1)

    await wrapper.get('[data-test="events-more"]').trigger('click')
    await wrapper.get('[data-test="menu-filter-delete"]').trigger('click')
    expect(wrapper.emitted('preview-delete')).toHaveLength(1)
    await wrapper.get('[aria-label="admin.promptAudit.events.selectEvent"]').setValue(true)
    expect(wrapper.emitted('selection')?.at(-1)?.[0]).toEqual([1])
    await wrapper.get('[data-test="event-delete"]').trigger('click')
    expect(wrapper.emitted('delete')?.[0]).toEqual([1])
    await wrapper.setProps({ canDelete: false })
    await wrapper.get('[data-test="event-open"]').trigger('click')
    expect(wrapper.emitted('view')?.[0]).toEqual([1])
  })

  it('copies a value in place: the button turns into a check, no toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mount(EventWorkspace, {
      props: { events: [sampleEvent()], total: 1, page: 1, pageSize: 20, filters: emptyEventFilters(), selectedIds: [], loading: false, error: '' },
      global: { stubs: { Pagination: PaginationStub, UiMenu: MenuStub } },
    })
    const button = wrapper.get('[data-test="event-1"] [data-test="copy-value"]')
    await button.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('alice@example.test')
    expect(button.classes()).toContain('is-done')
    expect(wrapper.get('[data-test="event-1"]').text()).toContain('admin.promptDesk.copied')
    expect(toast.showSuccess).not.toHaveBeenCalled()
    // The copy never opens the row's drawer.
    expect(wrapper.emitted('view')).toBeUndefined()
  })

  it('tells a missing or out-of-range node field on the field instead of silently not saving', async () => {
    const wrapper = mount(EndpointPool, {
      props: { endpoints: [endpoint()], probeResults: {}, probingIds: [] },
      global: { stubs: { BaseDialog: DialogStub } },
    })
    await wrapper.get('[data-test="add-endpoint"]').trigger('click')
    await wrapper.get('[aria-label="admin.promptAudit.pool.name"]').setValue('')
    await wrapper.get('[data-test="save-endpoint"]').trigger('click')
    // No layout in the test environment: the field's message falls back to the toast.
    expect(toast.showError).toHaveBeenLastCalledWith('admin.promptDesk.required')
    await wrapper.get('[aria-label="admin.promptAudit.pool.name"]').setValue('Guard Two')
    await wrapper.get('[aria-label="admin.promptAudit.pool.id"]').setValue('guard-1')
    await wrapper.get('[data-test="save-endpoint"]').trigger('click')
    expect(toast.showError).toHaveBeenLastCalledWith('admin.promptDesk.duplicateId')
    await wrapper.get('[aria-label="admin.promptAudit.pool.id"]').setValue('guard-2')
    await wrapper.get('[aria-label="admin.promptAudit.pool.timeout"]').setValue('50')
    await wrapper.get('[data-test="save-endpoint"]').trigger('click')
    expect(toast.showError).toHaveBeenLastCalledWith('admin.promptDesk.between')
    expect(wrapper.emitted('update:endpoints')).toBeUndefined()
    await wrapper.get('[aria-label="admin.promptAudit.pool.timeout"]').setValue('3000')
    await wrapper.get('[data-test="save-endpoint"]').trigger('click')
    const saved = wrapper.emitted('update:endpoints')?.at(-1)?.[0] as PromptAuditEndpointDraft[]
    expect(saved.map((item) => item.id)).toEqual(['guard-1', 'guard-2'])
  })

  it('resolves delete range presets to an epoch start and a cutoff end', () => {
    const now = Date.parse('2026-07-17T12:00:00.000Z')
    const sevenDays = resolveDeleteRangeFilters(emptyEventFilters(), '7d', now)
    expect(sevenDays.start_at).toBe('1970-01-01T00:00:00.000Z')
    expect(sevenDays.end_at).toBe('2026-07-10T12:00:00.000Z')
    const all = resolveDeleteRangeFilters(emptyEventFilters(), 'all', now)
    expect(all.start_at).toBe('1970-01-01T00:00:00.000Z')
    expect(all.end_at).toBe('2026-07-17T12:00:00.000Z')
    const customSource = { ...emptyEventFilters(), start_at: '2026-07-01T00:00', end_at: '2026-07-02T00:00' }
    expect(resolveDeleteRangeFilters(customSource, 'custom', now)).toEqual(customSource)
  })

  it('drives filter deletion through presets, custom validation, preview, and confirm', async () => {
    const wrapper = mount(FilterDeleteDialog, {
      props: { show: true, initialFilters: emptyEventFilters(), preview: null, previewing: false, deleting: false },
      global: { stubs: { BaseDialog: DialogStub } },
    })
    expect(wrapper.get<HTMLInputElement>('[data-test="range-preset-7d"]').element.checked).toBe(true)
    expect(wrapper.find('[data-test="custom-range"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="delete-preview-empty"]').exists()).toBeTruthy()
    // A valid preset is enough: confirm is armed immediately (one-click flow)
    // and needs no disabled-reason hint.
    expect(wrapper.get('[data-test="confirm-filter-delete"]').attributes()).not.toHaveProperty('disabled')
    expect(wrapper.find('[data-test="confirm-disabled-reason"]').exists()).toBe(false)
    await wrapper.get('[data-test="confirm-filter-delete"]').trigger('click')
    const directConfirm = wrapper.emitted('confirm')?.at(-1)?.[0] as PromptEventFilters
    expect(directConfirm.start_at).toBe('1970-01-01T00:00:00.000Z')
    expect(Date.now() - new Date(directConfirm.end_at).getTime()).toBeGreaterThanOrEqual(7 * 24 * 60 * 60 * 1000)

    await wrapper.get('[data-test="range-preset-30d"]').setValue()
    expect(wrapper.emitted('criteria-change')?.length).toBeGreaterThan(0)
    wrapper.getComponent<typeof Select>('[data-test="delete-risk"]').vm.$emit('update:modelValue', 'high')
    await nextTick()
    await wrapper.get('[data-test="run-delete-preview"]').trigger('click')
    const presetPreview = wrapper.emitted('preview')?.at(-1)?.[0] as PromptEventFilters
    expect(presetPreview.risk_level).toBe('high')
    expect(presetPreview.start_at).toBe('1970-01-01T00:00:00.000Z')
    expect(Date.now() - new Date(presetPreview.end_at).getTime()).toBeGreaterThanOrEqual(30 * 24 * 60 * 60 * 1000)

    await wrapper.get('[data-test="range-preset-custom"]').setValue()
    expect(wrapper.find('[data-test="custom-range"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="run-delete-preview"]').attributes()).toHaveProperty('disabled')
    expect(wrapper.get('[data-test="confirm-filter-delete"]').attributes()).toHaveProperty('disabled')
    expect(wrapper.get('[data-test="confirm-disabled-reason"]').text()).toBe('admin.promptAudit.events.filterDeleteConfirmInvalidRange')
    expect(wrapper.get('[data-test="confirm-filter-delete"]').attributes('title')).toBe('admin.promptAudit.events.filterDeleteConfirmInvalidRange')
    await wrapper.get('[data-test="custom-range"] [aria-label="admin.promptAudit.events.startAt"]').setValue('2026-07-01T00:00')
    await wrapper.get('[data-test="custom-range"] [aria-label="admin.promptAudit.events.endAt"]').setValue('2026-07-02T00:00')
    expect(wrapper.get('[data-test="run-delete-preview"]').attributes()).not.toHaveProperty('disabled')
    expect(wrapper.get('[data-test="confirm-filter-delete"]').attributes()).not.toHaveProperty('disabled')
    expect(wrapper.find('[data-test="confirm-disabled-reason"]').exists()).toBe(false)
    await wrapper.get('[data-test="run-delete-preview"]').trigger('click')
    const customPreview = wrapper.emitted('preview')?.at(-1)?.[0] as PromptEventFilters
    expect(customPreview.start_at).toBe('2026-07-01T00:00')
    expect(customPreview.end_at).toBe('2026-07-02T00:00')

    await wrapper.setProps({
      preview: { matched_count: 3, filter_summary: {}, snapshot_max_id: 9, filter_hash: 'b'.repeat(64), confirmation_token: 'tok', expires_at: '2026-07-16T00:05:00Z' },
    })
    expect(wrapper.get('[data-test="delete-preview-result"]').text()).toContain('admin.promptAudit.events.filterDeleteCount')
    expect(wrapper.find('[data-test="confirm-disabled-reason"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="confirm-filter-delete"]').attributes()).not.toHaveProperty('disabled')
    await wrapper.get('[data-test="confirm-filter-delete"]').trigger('click')
    const confirmed = wrapper.emitted('confirm')?.at(-1)?.[0] as PromptEventFilters
    expect(confirmed.start_at).toBe('2026-07-01T00:00')
    expect(confirmed.end_at).toBe('2026-07-02T00:00')
  })

  it('explains that a zero-match preview leaves nothing to delete', async () => {
    const wrapper = mount(FilterDeleteDialog, {
      props: {
        show: true,
        initialFilters: emptyEventFilters(),
        preview: { matched_count: 0, filter_summary: {}, snapshot_max_id: 0, filter_hash: 'c'.repeat(64), confirmation_token: 'tok', expires_at: '2026-07-16T00:05:00Z' },
        previewing: false,
        deleting: false,
      },
      global: { stubs: { BaseDialog: DialogStub } },
    })
    expect(wrapper.get('[data-test="confirm-filter-delete"]').attributes()).toHaveProperty('disabled')
    expect(wrapper.get('[data-test="confirm-disabled-reason"]').text()).toBe('admin.promptAudit.events.filterDeleteConfirmNoMatches')
    await wrapper.setProps({ previewing: true })
    expect(wrapper.find('[data-test="confirm-disabled-reason"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="confirm-filter-delete"]').attributes()).toHaveProperty('disabled')
  })

  it('inherits an explicit list-filter range as the custom preset', async () => {
    const initialFilters = { ...emptyEventFilters(), start_at: '2026-07-01T00:00', end_at: '2026-07-02T00:00', decision: 'critical' }
    const wrapper = mount(FilterDeleteDialog, {
      props: { show: true, initialFilters, preview: null, previewing: false, deleting: false },
      global: { stubs: { BaseDialog: DialogStub } },
    })
    expect(wrapper.get<HTMLInputElement>('[data-test="range-preset-custom"]').element.checked).toBe(true)
    expect(wrapper.get<HTMLInputElement>('[data-test="custom-range"] [aria-label="admin.promptAudit.events.startAt"]').element.value).toBe('2026-07-01T00:00')
    expect(wrapper.getComponent<typeof Select>('[data-test="delete-decision"]').props('modelValue')).toBe('critical')
    expect(wrapper.get('[data-test="run-delete-preview"]').attributes()).not.toHaveProperty('disabled')
  })

  it('opens an event in the drawer: the full prompt on the summary, the issues and the guard return on the risks tab', async () => {
    const event = sampleEvent({
      categories: ['sexual_content_or_sexual_acts'], matched_scanners: ['sexual_content_or_sexual_acts'],
      scanner_scores: { sexual_content_or_sexual_acts: 1 },
      scanner_evidence: { sexual_content_or_sexual_acts: 'Sexual Content or Sexual Acts' },
      issue_summaries: [{
        category: 'sexual_content_or_sexual_acts', scanner_id: 'sexual_content_or_sexual_acts',
        title: '性内容或性行为', description: 'Sexual content or sexual acts', severity: 'critical',
        severity_label: '严重', action: 'Block', action_label: '阻止',
        code: 'prompt_audit_sexual_content_or_sexual_acts', score: 1,
        evidence: 'Sexual Content or Sexual Acts', evidence_hash: 'abc',
      }],
    })
    const wrapper = mount(EventDetailDrawer, {
      props: { open: true, event, loading: false, ids: [1, 2], currentId: 1 },
      global: { stubs: { UiDrawer: DrawerStub } },
    })
    expect(wrapper.get('[data-test="summary-prompt-full"]').text()).toContain('complete unmasked prompt body')
    expect(wrapper.get('[data-test="summary-prompt-full"]').text()).not.toContain('redacted prompt body')
    expect(wrapper.get('[data-test="event-drawer-head"]').text()).toContain('admin.promptAudit.decisions.critical')

    const risks = wrapper.get('[data-test="event-drawer-tabs"]').findAll('button').find((button) => button.text().includes('admin.promptAudit.events.tabs.risks'))
    await risks!.trigger('click')
    expect(wrapper.get('[data-test="risk-guard-return"]').text()).toContain('"decision": "admin.promptAudit.decisions.critical"')
    expect(wrapper.get('[data-test="risk-guard-return"]').text()).toContain('admin.promptAudit.scanners.sexual_content_or_sexual_acts')
    expect(wrapper.get('[data-test="risk-issue"]').text()).toContain('admin.promptAudit.scanners.sexual_content_or_sexual_acts')

    // A new event goes back to the summary.
    await wrapper.setProps({ currentId: 2, event: { ...event, id: 2 } })
    expect(wrapper.find('[data-test="summary-prompt-full"]').exists()).toBe(true)
  })

  it('falls back to the redacted preview for events stored before full prompts were kept', () => {
    const event = sampleEvent({ snapshot: { ...sampleEvent().snapshot, redacted_preview: 'legacy redacted preview', full_prompt: '' } })
    const wrapper = mount(EventDetailDrawer, {
      props: { open: true, event, loading: false, ids: [1], currentId: 1 },
      global: { stubs: { UiDrawer: DrawerStub } },
    })
    expect(wrapper.get('[data-test="summary-prompt-full"]').text()).toContain('legacy redacted preview')
  })
})
