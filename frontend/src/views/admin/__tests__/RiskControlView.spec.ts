import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { getActivePinia } from 'pinia'
import { useAdminAccessStore } from '@/stores/adminAccess'
import { flushPromises, mount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'

import RiskControlView from '../RiskControlView.vue'
import type { ContentModerationAPIKeyStatus, ContentModerationConfig, UpdateContentModerationConfig } from '@/api/admin/riskControl'

const {
  getConfig,
  updateConfig,
  getStatus,
  listLogs,
  getGroups,
  getProxies,
  testAPIKeys,
  showError,
  showSuccess,
} = vi.hoisted(() => ({
  getConfig: vi.fn(),
  updateConfig: vi.fn(),
  getStatus: vi.fn(),
  listLogs: vi.fn(),
  getGroups: vi.fn(),
  getProxies: vi.fn(),
  testAPIKeys: vi.fn(),
  showError: vi.fn(),
  showSuccess: vi.fn(),
}))

vi.mock('@/api/admin', () => ({
  adminAPI: {
    riskControl: {
      getConfig,
      updateConfig,
      getStatus,
      listLogs,
      testAPIKeys,
      deleteFlaggedHash: vi.fn(),
      clearFlaggedHashes: vi.fn(),
      unbanUser: vi.fn(),
    },
    groups: {
      getAll: getGroups,
    },
    proxies: {
      getAll: getProxies,
    },
  },
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({
    showError,
    showSuccess,
  }),
}))

vi.mock('@/utils/apiError', () => ({
  extractApiErrorMessage: (_err: unknown, fallback: string) => fallback,
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, string | number>) => {
        if (key === 'admin.riskControl.preBlockAPIKeyLoadSummary') {
          return `同步并发 ${params?.active} / 可用 Key ${params?.available}，累计 ${params?.total} 次，worker：${params?.workerActive} / ${params?.workerTotal}`
        }
        // The pager's range with its figures (the real pager, review 11 G1 #1)
        if (key === 'pagination.range') return `${key} ${JSON.stringify(params)}`
        return key.replace(/\{(\w+)\}/g, (_, token) => String(params?.[token] ?? `{${token}}`))
      },
    }),
  }
})

const baseConfig = (): ContentModerationConfig => ({
  enabled: true,
  mode: 'pre_block',
  base_url: 'https://api.openai.com',
  model: 'omni-moderation-latest',
  proxy_id: null,
  api_key_configured: false,
  api_key_masked: '',
  api_key_count: 0,
  api_key_masks: [],
  api_key_statuses: [],
  timeout_ms: 3000,
  sample_rate: 100,
  all_groups: true,
  group_ids: [],
  record_non_hits: false,
  worker_count: 4,
  queue_size: 32768,
  block_status: 403,
  block_message: '内容审计命中风险规则，请调整输入后重试',
  email_on_hit: true,
  auto_ban_enabled: true,
  ban_threshold: 10,
  violation_window_hours: 720,
  retry_count: 2,
  hit_retention_days: 180,
  non_hit_retention_days: 3,
  pre_hash_check_enabled: false,
  blocked_keywords: [],
  keyword_blocking_mode: 'keyword_and_api',
  thresholds: {
    harassment: 0.98,
    sexual: 0.65,
  },
  model_filter: {
    type: 'all',
    models: [],
  },
})

const runtimeStatus = () => ({
  enabled: true,
  risk_control_enabled: true,
  mode: 'pre_block',
  worker_count: 4,
  max_workers: 32,
  active_workers: 0,
  idle_workers: 4,
  queue_size: 32768,
  queue_length: 0,
  queue_usage_percent: 0,
  enqueued: 0,
  dropped: 0,
  processed: 0,
  errors: 0,
  pre_block_active: 0,
  pre_block_checked: 0,
  pre_block_allowed: 0,
  pre_block_blocked: 0,
  pre_block_errors: 0,
  pre_block_avg_latency_ms: 0,
  pre_block_api_key_active: 0,
  pre_block_api_key_available_count: 0,
  pre_block_api_key_total_calls: 0,
  pre_block_api_key_loads: [],
  api_key_statuses: [],
  flagged_hash_count: 0,
  last_cleanup_deleted_hit: 0,
  last_cleanup_deleted_non_hit: 0,
})

const AppLayoutStub = { template: '<div><slot /></div>' }
// The page's actions live in the floating bar (batch 3): render them in place.
const PageBarStub = { template: '<div><slot name="actions" /></div>' }
/** The texts folded into the info tips (UiHint's v-tip). */
const hintTexts = (w: { findAll: (s: string) => Array<{ element: Element }> }) => w.findAll('[data-ui-hint]').map((h) => (h.element as unknown as { __tipText?: string }).__tipText)
const BaseDialogStub = defineComponent({
  props: {
    show: {
      type: Boolean,
      default: false,
    },
  },
  template: '<div v-if="show"><slot /><slot name="footer" /></div>',
})
const ModelWhitelistSelectorStub = defineComponent({
  props: {
    modelValue: {
      type: Array,
      default: () => [],
    },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const onInput = (event: Event) => {
      const value = (event.target as HTMLInputElement).value
      emit(
        'update:modelValue',
        value
          .split(/[,\n]/)
          .map((item) => item.trim())
          .filter(Boolean)
      )
    }
    return () =>
      h('input', {
        'data-test': 'model-filter-input',
        value: (props.modelValue as string[]).join('\n'),
        onInput,
      })
  },
})

function findButtonByText(wrapper: VueWrapper, text: string): DOMWrapper<HTMLButtonElement> {
  const button = wrapper.findAll<HTMLButtonElement>('button').find((item) => item.text().includes(text))
  if (!button) {
    throw new Error(`button not found: ${text}`)
  }
  return button
}

describe('admin RiskControlView', () => {
  beforeEach(() => {
    getConfig.mockReset()
    updateConfig.mockReset()
    getStatus.mockReset()
    listLogs.mockReset()
    getGroups.mockReset()
    showError.mockReset()
    showSuccess.mockReset()
    testAPIKeys.mockReset()

    getConfig.mockResolvedValue(baseConfig())
    getStatus.mockResolvedValue(runtimeStatus())
    listLogs.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 1 })
    getGroups.mockResolvedValue([])
    getProxies.mockResolvedValue([])
    updateConfig.mockImplementation(async (payload: UpdateContentModerationConfig) => ({
      ...baseConfig(),
      ...payload,
      model_filter: payload.model_filter ?? baseConfig().model_filter,
      api_key_configured: false,
      api_key_masked: '',
      api_key_count: 0,
      api_key_masks: [],
      api_key_statuses: [],
    }))
  })

  it.each([undefined, 'https://***@relay.example.com/v1'])('omits an unchanged operator base URL and locks the engine (%s)', async (base_url) => {
    getActivePinia()!.state.value.auth = { user: { id: 7, role: 'operator' } }
    const access = useAdminAccessStore()
    access.access = { role: 'operator', is_super_admin: false, modules: { security_audit: 'manage' }, flags: base_url ? ['accounts.upstream_address'] : [], settings: {} as any, custom_menu_items: [] }
    access.loaded = true
    getConfig.mockResolvedValue({ ...baseConfig(), base_url, engine: 'openai', engine_configs: { openai: { ...baseConfig(), base_url } } })
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Toggle: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    const engine = wrapper.findComponent('[data-test="audit-engine-select"]')
    expect(engine.attributes('disabled')).toBeDefined()
    engine.vm.$emit('update:modelValue', 'typesafe')
    await flushPromises()
    await findButtonByText(wrapper, 'admin.riskControl.saveConfig').trigger('click')
    await flushPromises()
    const payload = updateConfig.mock.calls.at(-1)![0]
    expect(payload.engine).toBe('openai')
    expect(payload).not.toHaveProperty('base_url')
    expect(payload).not.toHaveProperty('engine_configs')
    wrapper.unmount()
  })

  it.each(['openai', 'typesafe'] as const)('shows the selected draft engine keys while %s remains active', async (activeEngine) => {
    const openaiKey: ContentModerationAPIKeyStatus = {
      index: 1, key_hash: 'openai-hash', masked: '********oa01', status: 'frozen',
      failure_count: 1, success_count: 0, last_error: '', last_latency_ms: 100,
      last_http_status: 429, last_tested: false, configured: true,
    }
    const typesafeKey: ContentModerationAPIKeyStatus = { ...openaiKey, key_hash: 'typesafe-hash', masked: '********ts02', status: 'ok', failure_count: 0, success_count: 1, last_http_status: 200 }
    const profiles = {
      openai: { ...baseConfig(), engine: 'openai' as const, api_key_configured: true, api_key_count: 1, api_key_statuses: [openaiKey] },
      typesafe: { ...baseConfig(), engine: 'typesafe' as const, api_key_configured: true, api_key_count: 1, api_key_statuses: [typesafeKey] },
    }
    const otherEngine = activeEngine === 'openai' ? 'typesafe' : 'openai'
    getConfig.mockResolvedValue({ ...profiles[activeEngine], engine_configs: profiles })
    getStatus.mockResolvedValue({ ...runtimeStatus(), engine: activeEngine, api_key_statuses: profiles[activeEngine].api_key_statuses })
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Toggle: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    const engine = () => wrapper.findComponent('[data-test="audit-engine-select"]')
    const keyPanel = () => wrapper.get('[data-test="audit-key-statuses"]')
    expect(keyPanel().text()).toContain(profiles[activeEngine].api_key_statuses[0].masked)
    engine().vm.$emit('update:modelValue', otherEngine)
    await flushPromises()
    expect(keyPanel().text()).toContain(profiles[otherEngine].api_key_statuses[0].masked)
    expect(keyPanel().text()).not.toContain(profiles[activeEngine].api_key_statuses[0].masked)
    expect(keyPanel().text()).toContain(otherEngine === 'openai' ? 'admin.riskControl.apiKeyStatusFrozen' : 'admin.riskControl.apiKeyStatusOk')
    await wrapper.get('[data-test="risk-refresh-status"]').trigger('click')
    await flushPromises()
    expect(keyPanel().text()).toContain(profiles[otherEngine].api_key_statuses[0].masked)
    expect(keyPanel().text()).not.toContain(profiles[activeEngine].api_key_statuses[0].masked)
    engine().vm.$emit('update:modelValue', activeEngine)
    await flushPromises()
    expect(keyPanel().text()).toContain(profiles[activeEngine].api_key_statuses[0].masked)
    expect(keyPanel().text()).not.toContain(profiles[otherEngine].api_key_statuses[0].masked)
    expect(updateConfig).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('shows an empty key panel for an unconfigured draft engine', async () => {
    getStatus.mockResolvedValue({ ...runtimeStatus(), api_key_statuses: [{ masked: '********oa01', configured: true, status: 'ok' }] })
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Toggle: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    wrapper.findComponent('[data-test="audit-engine-select"]').vm.$emit('update:modelValue', 'typesafe')
    await flushPromises()
    expect(wrapper.get('[data-test="audit-key-statuses"]').text()).toContain('admin.riskControl.apiKeyHealthEmpty')
    expect(wrapper.get('[data-test="audit-key-statuses"]').text()).not.toContain('********oa01')
    expect(updateConfig).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('preserves both engine drafts and saves thresholds independently', async () => {
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Toggle: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    await wrapper.get('[data-test="audit-base-url"]').setValue('https://openai-edited.example')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.riskThresholds').trigger('click')
    await wrapper.get('[data-test="risk-threshold-sexual"]').setValue('73')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.basic').trigger('click')
    const engine = () => wrapper.findComponent('[data-test="audit-engine-select"]')
    engine().vm.$emit('update:modelValue', 'typesafe')
    await flushPromises()
    expect((wrapper.get('[data-test="audit-model"]').element as HTMLInputElement).value).toBe('jev-latest')
    await wrapper.get('[data-test="audit-base-url"]').setValue('https://typesafe-edited.example')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.riskThresholds').trigger('click')
    expect((wrapper.get('[data-test="risk-threshold-sexual"]').element as HTMLInputElement).value).toBe('65')
    await wrapper.get('[data-test="risk-threshold-sexual"]').setValue('91')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.basic').trigger('click')
    engine().vm.$emit('update:modelValue', 'openai')
    await flushPromises()
    expect((wrapper.get('[data-test="audit-base-url"]').element as HTMLInputElement).value).toBe('https://openai-edited.example')
    await findButtonByText(wrapper, 'admin.riskControl.saveConfig').trigger('click')
    await flushPromises()
    expect(updateConfig).toHaveBeenCalledWith(expect.objectContaining({ engine: 'openai', engine_configs: {
      openai: expect.objectContaining({ base_url: 'https://openai-edited.example', thresholds: expect.objectContaining({ sexual: 0.73 }) }),
      typesafe: expect.objectContaining({ base_url: 'https://typesafe-edited.example', thresholds: expect.objectContaining({ sexual: 0.91 }) }),
    } }))
    expect(showError).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('tests the draft engine without switching the active engine', async () => {
    testAPIKeys.mockResolvedValue({ items: [{ status: 'ok', configured: false }], image_count: 0 })
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Toggle: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    wrapper.findComponent('[data-test="audit-engine-select"]').vm.$emit('update:modelValue', 'typesafe')
    await flushPromises()
    await wrapper.get('textarea[autocomplete="new-password"]').setValue('test-only-key')
    await findButtonByText(wrapper, 'admin.riskControl.testInputApiKeys').trigger('click')
    await flushPromises()
    expect(testAPIKeys).toHaveBeenCalledWith(expect.objectContaining({ engine: 'typesafe', api_keys: ['test-only-key'], model: 'jev-latest', thresholds: expect.objectContaining({ sexual: 0.65 }) }))
    expect(updateConfig).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="active-audit-engine"]').text()).not.toContain('TypeSafe AI')
    wrapper.unmount()
  })

  it.each(['openai', 'typesafe'] as const)('restores the shared defaults for %s without replacing saved thresholds on load', async (engine) => {
    getConfig.mockResolvedValue({ ...baseConfig(), engine, thresholds: { sexual: 0.8, harassment: 0.8 } })
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Toggle: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.riskThresholds').trigger('click')
    expect((wrapper.get('[data-test="risk-threshold-sexual"]').element as HTMLInputElement).value).toBe('80')
    await findButtonByText(wrapper, 'admin.riskControl.riskThresholdReset').trigger('click')
    const defaults = {
      harassment: 98, 'harassment/threatening': 90, hate: 65, 'hate/threatening': 65,
      illicit: 95, 'illicit/violent': 95, 'self-harm': 65, 'self-harm/intent': 85,
      'self-harm/instructions': 65, sexual: 65, 'sexual/minors': 65, violence: 95, 'violence/graphic': 95,
    }
    for (const [category, value] of Object.entries(defaults)) {
      expect((wrapper.get(`[data-test="risk-threshold-${category}"]`).element as HTMLInputElement).value).toBe(String(value))
    }
    if (engine === 'typesafe') expect(wrapper.text()).toContain('admin.riskControl.typeSafeThresholds')
    expect(updateConfig).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('saves the selected model filter mode and models', async () => {
    const wrapper = mount(RiskControlView, {
      global: {
        stubs: {
          AppLayout: AppLayoutStub, PageBar: PageBarStub,
          BaseDialog: BaseDialogStub,
          Icon: true,
          Select: true,
          Toggle: true,
          Pagination: true,
          ModelWhitelistSelector: ModelWhitelistSelectorStub,
          ProxySelector: true,
        },
      },
    })

    await flushPromises()

    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.scope').trigger('click')
    await findButtonByText(wrapper, 'admin.riskControl.modelFilterInclude').trigger('click')
    await wrapper.get('[data-test="model-filter-input"]').setValue('gpt-5.5, gpt-5.4')
    await findButtonByText(wrapper, 'admin.riskControl.saveConfig').trigger('click')
    await flushPromises()

    expect(updateConfig).toHaveBeenCalledWith(expect.objectContaining({
      model_filter: {
        type: 'include',
        models: ['gpt-5.5', 'gpt-5.4'],
      },
    }))
    expect(showError).not.toHaveBeenCalled()
  })

  it('lays every settings tab out as label | control rows with labelled switches, without the token bridge', async () => {
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    for (const tab of ['basic', 'scope', 'runtime', 'response', 'riskThresholds', 'keywords', 'retention']) {
      await findButtonByText(wrapper, `admin.riskControl.tabs.${tab}`).trigger('click')
      const panel = wrapper.get(`[data-settings-tab="${tab}"]`)
      expect(panel.findAll('.set-row').length).toBeGreaterThan(0)
      expect(panel.findAll('[role="switch"]').every((item) => Boolean(item.attributes('aria-label')))).toBe(true)
    }
    expect(wrapper.find('.set-desk').exists()).toBe(false)
  })

  it('tells an out-of-range block status and an empty model list on their own tab instead of saving', async () => {
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.response').trigger('click')
    await wrapper.get('[data-test="risk-block-status"]').setValue('700')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.basic').trigger('click')
    await findButtonByText(wrapper, 'admin.riskControl.saveConfig').trigger('click')
    await flushPromises()
    expect(updateConfig).not.toHaveBeenCalled()
    // The check brings its field's tab back; without layout (jsdom) the message falls back to the toast.
    expect(wrapper.find('[data-settings-tab="response"]').exists()).toBe(true)
    expect(showError).toHaveBeenLastCalledWith('admin.promptDesk.between')

    await wrapper.get('[data-test="risk-block-status"]').setValue('403')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.scope').trigger('click')
    await findButtonByText(wrapper, 'admin.riskControl.modelFilterInclude').trigger('click')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.basic').trigger('click')
    await findButtonByText(wrapper, 'admin.riskControl.saveConfig').trigger('click')
    await flushPromises()
    expect(updateConfig).not.toHaveBeenCalled()
    expect(wrapper.find('[data-settings-tab="scope"]').exists()).toBe(true)
    expect(showError).toHaveBeenLastCalledWith('admin.riskControl.modelFilterModelsRequired')
  })

  it('lists the records in the shared table: a filter reloads from the first page as a removable bar chip, a row opens its input', async () => {
    const record = {
      id: 7, request_id: 'req-7', user_id: 41, user_email: 'user41@example.test', api_key_id: 3, api_key_name: 'batch key', group_id: 2, group_name: 'Alpha',
      endpoint: '/v1/messages', provider: 'anthropic', model: 'claude-test', mode: 'pre_block', action: 'block', flagged: true, highest_category: 'harassment',
      highest_score: 0.91, matched_keyword: '', category_scores: {}, threshold_snapshot: {}, input_excerpt: 'synthetic excerpt', upstream_latency_ms: 210, error: '',
      violation_count: 1, auto_banned: false, email_sent: false, user_status: 'active', queue_delay_ms: 12, created_at: '2026-11-28T01:11:00Z', engine_meta: null,
    }
    listLogs.mockResolvedValue({ items: [record], total: 45, page: 1, page_size: 20, pages: 3 })
    const BarStub = { template: '<div><slot name="filters" /><slot name="actions" /></div>' }
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: BarStub, BaseDialog: BaseDialogStub, Icon: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    expect(wrapper.get('[data-test="risk-records"]').findAll('tbody tr[data-row-id]')).toHaveLength(1)
    expect(wrapper.find('[data-test="list-range"]').exists()).toBe(true)

    const blocked = wrapper.get('[data-test="risk-result-seg"]').findAll('button').find((button) => button.text() === 'admin.riskControl.result.blocked')
    await blocked!.trigger('click')
    await flushPromises()
    expect(listLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, result: 'blocked' }))
    const chip = wrapper.get('[data-test="bar-chips"] .chip[data-key="result"]')
    await chip.get('button').trigger('click')
    await flushPromises()
    expect(listLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, result: undefined }))

    await wrapper.get('[data-test="risk-records"] tbody tr[data-row-id] td').trigger('click')
    expect(wrapper.text()).toContain('admin.riskControl.inputDetailContent')
  })

  // Review 10: meaning in colour (a score over its category's threshold, the state of the engine), each word once.
  it('inks a score over its threshold and the overview by meaning, and writes the runtime word only when it differs', async () => {
    const record = (id: number, score: number) => ({
      id, request_id: `req-${id}`, user_id: 41, user_email: 'user41@example.test', api_key_id: 3, api_key_name: 'k', group_id: 2, group_name: 'Alpha',
      endpoint: '/v1/messages', provider: 'anthropic', model: 'claude-test', mode: 'pre_block', action: 'block', flagged: true, highest_category: 'violence',
      highest_score: score, matched_keyword: '', category_scores: {}, threshold_snapshot: { violence: 0.8 }, input_excerpt: 'x', upstream_latency_ms: 1, error: '',
      violation_count: 1, auto_banned: false, email_sent: false, user_status: 'active', queue_delay_ms: 0, created_at: '2026-11-28T01:11:00Z', engine_meta: null,
    })
    listLogs.mockResolvedValue({ items: [record(1, 0.97), record(2, 0.12)], total: 2, page: 1, page_size: 20, pages: 1 })
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })
    await flushPromises()
    const scores = wrapper.findAll('[data-test="risk-score"]')
    expect(scores.map((s) => s.classes().includes('ld-err'))).toEqual([true, false])
    const band = wrapper.get('[data-test="risk-overview"]')
    const statusCell = band.get('[data-key="status"]')
    const value = statusCell.get('.rc-band__v').text()
    expect(statusCell.findAll('.rc-band__s .ld-state').filter((b) => b.text() === value)).toHaveLength(0)
    expect(band.get('[data-key="status"] .rc-band__v').attributes('data-tone')).toBe(baseConfig().enabled ? 'ok' : undefined)
  })

  it('submits edited risk control thresholds when saving moderation config', async () => {
    const wrapper = mount(RiskControlView, {
      global: {
        stubs: {
          AppLayout: AppLayoutStub, PageBar: PageBarStub,
          BaseDialog: BaseDialogStub,
          Icon: true,
          Select: true,
          Toggle: true,
          Pagination: true,
          ModelWhitelistSelector: ModelWhitelistSelectorStub,
          ProxySelector: true,
        },
      },
    })

    await flushPromises()

    await findButtonByText(wrapper, 'admin.riskControl.openSettings').trigger('click')
    await findButtonByText(wrapper, 'admin.riskControl.tabs.riskThresholds').trigger('click')
    await wrapper.get('[data-test="risk-threshold-sexual"]').setValue('72')
    await wrapper.get('[data-test="risk-threshold-harassment"]').setValue('99')
    await findButtonByText(wrapper, 'admin.riskControl.saveConfig').trigger('click')
    await flushPromises()

    expect(updateConfig).toHaveBeenCalledWith(expect.objectContaining({
      thresholds: expect.objectContaining({
        sexual: 0.72,
        harassment: 0.99,
      }),
    }))
    expect(showError).not.toHaveBeenCalled()
  })

  it('describes worker runtime as async audit and pre-block record processing', async () => {
    getStatus.mockResolvedValue({
      ...runtimeStatus(),
      mode: 'observe',
      processed: 12,
      queue_length: 2,
    })

    const wrapper = mount(RiskControlView, {
      global: {
        stubs: {
          AppLayout: AppLayoutStub, PageBar: PageBarStub,
          BaseDialog: BaseDialogStub,
          Icon: true,
          Select: true,
          Toggle: true,
          Pagination: true,
          ModelWhitelistSelector: ModelWhitelistSelectorStub,
          ProxySelector: true,
        },
      },
    })

    await flushPromises()

    expect(hintTexts(wrapper)).toContain('admin.riskControl.workerStatusHint')
    expect(wrapper.text()).not.toContain('admin.riskControl.preBlockSyncStatus')
    expect(wrapper.text()).toContain('admin.riskControl.records')
    expect(wrapper.text()).toContain('12')
    expect(wrapper.text()).toContain('2 / 32,768')
  })

  it('shows pre-block synchronous moderation metrics separately from worker queue', async () => {
    getStatus.mockResolvedValue({
      ...runtimeStatus(),
      pre_block_active: 2,
      pre_block_checked: 128,
      pre_block_allowed: 120,
      pre_block_blocked: 8,
      pre_block_errors: 1,
      pre_block_avg_latency_ms: 86,
      pre_block_api_key_active: 2,
      pre_block_api_key_available_count: 2,
      pre_block_api_key_total_calls: 128,
      active_workers: 3,
      worker_count: 7,
      pre_block_api_key_loads: [
        {
          index: 0,
          key_hash: 'hash-one',
          masked: 'sk-...one',
          status: 'ok',
          active: 1,
          total: 72,
          success: 70,
          errors: 2,
          avg_latency_ms: 84,
          last_latency_ms: 80,
          last_http_status: 200,
        },
        {
          index: 1,
          key_hash: 'hash-two',
          masked: 'sk-...two',
          status: 'ok',
          active: 1,
          total: 56,
          success: 56,
          errors: 0,
          avg_latency_ms: 90,
          last_latency_ms: 92,
          last_http_status: 200,
        },
      ],
    })

    const wrapper = mount(RiskControlView, {
      global: {
        stubs: {
          AppLayout: AppLayoutStub, PageBar: PageBarStub,
          BaseDialog: BaseDialogStub,
          Icon: true,
          Select: true,
          Toggle: true,
          Pagination: true,
          ModelWhitelistSelector: ModelWhitelistSelectorStub,
          ProxySelector: true,
        },
      },
    })

    await flushPromises()

    expect(wrapper.text()).toContain('admin.riskControl.preBlockSyncStatus')
    expect(hintTexts(wrapper)).toContain('admin.riskControl.preBlockSyncHint')
    expect(wrapper.text()).not.toContain('admin.riskControl.workerStatus')
    expect(wrapper.text()).toContain('admin.riskControl.records')
    expect(wrapper.text()).toContain('128')
    expect(wrapper.text()).toContain('120')
    expect(wrapper.text()).toContain('8')
    expect(wrapper.text()).toContain('86 ms')
    expect(wrapper.text()).toContain('admin.riskControl.preBlockAPIKeyLoad')
    expect(wrapper.text()).toContain('sk-...one')
    expect(wrapper.text()).toContain('sk-...two')
    expect(wrapper.text()).toContain('72')
    expect(wrapper.text()).toContain('56')
    expect(wrapper.text()).toContain('同步并发 2 / 可用 Key 2，累计 128 次，worker：3 / 7')

    const runtimeCards = wrapper.get('[data-test="pre-block-runtime-cards"]')
    const syncCard = wrapper.get('[data-test="pre-block-sync-card"]')
    const apiKeyLoadCard = wrapper.get('[data-test="pre-block-api-key-load-card"]')

    // Review 11 (P3-02): the runtime is a section of the overview's paper (one sheet), the two blocks side by side in
    // it (the split); each block keeps its title and its tip.
    expect(runtimeCards.classes()).not.toContain('paper')
    expect(wrapper.get('[data-test="risk-overview"]').element.contains(runtimeCards.element)).toBe(true)
    expect(runtimeCards.element.contains(syncCard.element)).toBe(true)
    expect(runtimeCards.element.contains(apiKeyLoadCard.element)).toBe(true)
    expect(syncCard.element.parentElement).toBe(apiKeyLoadCard.element.parentElement)
    expect(syncCard.get('h2').text()).toBe('admin.riskControl.preBlockSyncStatus')
    expect(hintTexts(syncCard as never)).toContain('admin.riskControl.preBlockSyncHint')
    expect(apiKeyLoadCard.get('h2').text()).toBe('admin.riskControl.preBlockAPIKeyLoad')
    expect(hintTexts(apiKeyLoadCard as never)).toContain('admin.riskControl.preBlockAPIKeyLoadHint')
    // Every key's row is in the list, written whole (no scrolling box of its own).
    expect(wrapper.get('[data-test="pre-block-api-key-load-list"]').findAll('li')).toHaveLength(2)
  })
})

// Review 11 (P3-02): the state, the sync counters and the key load are one sheet, the records a second paper; with no
// key load yet the load is one line (its title, the empty word and the summary), not half a column of empty space.
describe('RiskControlView runtime sheet (review 11)', () => {
  beforeEach(() => {
    getConfig.mockReset()
    getStatus.mockReset()
    listLogs.mockReset()
    getGroups.mockReset()
    getProxies.mockReset()
    getConfig.mockResolvedValue(baseConfig())
    getStatus.mockResolvedValue(runtimeStatus())
    getGroups.mockResolvedValue([])
    getProxies.mockResolvedValue([])
  })
  const mountView = () => mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } } })

  it('holds the overview and the pre-block runtime in one paper, the empty key load as one line', async () => {
    listLogs.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 0 })
    const wrapper = mountView()
    await flushPromises()
    const sheet = wrapper.get('[data-test="risk-overview"]')
    expect(sheet.classes()).toContain('paper')
    expect(sheet.findAll('.paper')).toHaveLength(0)
    expect(sheet.find('[data-test="pre-block-runtime-cards"]').exists()).toBe(true)
    expect(wrapper.findAll('.rc > .paper, .rc > section.paper')).toHaveLength(1)
    const load = wrapper.get('[data-test="pre-block-api-key-load-card"]')
    expect(load.classes()).toContain('rc-block--line')
    expect(load.get('header [data-test="pre-block-api-key-load-empty"]').text()).toBe('admin.riskControl.preBlockAPIKeyLoadEmpty')
    expect(load.find('p.rc-empty').exists()).toBe(false)
    expect(wrapper.get('.rc-split').classes()).toContain('rc-split--keyless')
  })

  // P3-03 on the records, then review 11 G1 #1: a response with another size (a server cap, a fixture) is the size the
  // pager counts by (the pager offers it among its choices); the size asked for would put records out of reach.
  it('pages by the size the records come back with, under the API cap', async () => {
    listLogs.mockResolvedValue({ items: [], total: 84, page: 1, page_size: 12, pages: 7 })
    const wrapper = mount(RiskControlView, { global: { stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true, Pagination: { props: ['pageSize', 'maxPageSize'], template: '<div data-test="pager" :data-size="pageSize" :data-max="maxPageSize" />' } } } })
    await flushPromises()
    expect(listLogs.mock.calls[0][0].page_size).not.toBe(12)
    const pager = wrapper.get('[data-test="pager"]')
    expect(pager.attributes('data-size')).toBe('12')
    expect(pager.attributes('data-max')).toBe('100')
  })

  // Round 18 (G4; was review 11's <wbr> pieces): the e-mail breaks before its "@" first (two BreakText parts), the
  // entry only after "/" and ":", and the category stays whole on the score's line.
  it('breaks an e-mail before its "@" and an entry after "/" and ":", never inside a word; the category stays on one line', async () => {
    const record = {
      id: 1, request_id: 'req-1', user_id: 41, user_email: 'research-lab-oncall@example.test', api_key_id: 3, api_key_name: 'k', group_id: 2, group_name: 'Alpha',
      endpoint: '/v1beta/models:streamGenerateContent', provider: 'gemini', model: 'gemini-test', mode: 'pre_block', action: 'block', flagged: true, highest_category: 'harassment/threatening',
      highest_score: 0.9, matched_keyword: '', category_scores: {}, threshold_snapshot: {}, input_excerpt: 'x', upstream_latency_ms: 1, error: '',
      violation_count: 1, auto_banned: false, email_sent: false, user_status: 'active', queue_delay_ms: 0, created_at: '2026-11-28T01:11:00Z', engine_meta: null,
    }
    listLogs.mockResolvedValue({ items: [record], total: 1, page: 1, page_size: 20, pages: 1 })
    const wrapper = mountView()
    await flushPromises()
    const email = wrapper.get('[data-test="risk-email"]')
    expect(email.findAll('.bt-part').map((p) => p.text())).toEqual(['research-lab-oncall', '@example.test'])
    expect(wrapper.get('[data-test="risk-endpoint"]').findAll('.bt-seg').map((p) => p.text())).toEqual(['/v1beta/', 'models:', 'streamGenerateContent'])
    const highest = wrapper.get('[data-test="risk-highest"]')
    expect(highest.classes()).toContain('rc-high')
    expect(highest.find('wbr').exists()).toBe(false)
    expect(highest.text()).toBe('harassment/threatening 90.0%')
  })
})

// Review 11: the overview and runtime items carried Tailwind colour-scale classes (iconClass, badgeClass, class,
// valueClass) the page never rendered; colour on this page comes from the tokens only.
describe('RiskControlView colour source (review 11)', () => {
  it('writes no Tailwind colour-scale class', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const source = readFileSync(resolve(process.cwd(), 'src/views/admin/RiskControlView.vue'), 'utf8')
    expect(source.match(/\b(?:bg|text|border)-(?:gray|emerald|sky|violet|amber|rose|red|green)-\d{2,3}\b/g) ?? []).toEqual([])
  })
})

// Review 11 (G1 #1): the records API serves at most 100 a page (content_moderation ListLogs). Asking for 200 brought
// 100 back while the pager still counted 200 a page: "第 1–185 条", next disabled, the last 85 records out of reach.
// Through the real pager and its real select: the largest size offered, then next until it stops, every record seen.
describe('RiskControlView records paging under the API cap (review 11, G1 #1)', () => {
  const API_CAP = 100
  const TOTAL = 185
  const record = (n: number) => ({
    id: n, request_id: `req-${n}`, user_id: 1000 + n, user_email: `rec-${n}@example.test`, api_key_id: 3, api_key_name: 'k', group_id: 2, group_name: 'Alpha',
    endpoint: '/v1/messages', provider: 'anthropic', model: 'claude-test', mode: 'pre_block', action: 'block', flagged: true, highest_category: 'harassment',
    highest_score: 0.9, matched_keyword: '', category_scores: {}, threshold_snapshot: {}, input_excerpt: 'x', upstream_latency_ms: 1, error: '',
    violation_count: 1, auto_banned: false, email_sent: false, user_status: 'active', queue_delay_ms: 0, created_at: '2026-11-28T01:11:00Z', engine_meta: null,
  })
  const ALL = Array.from({ length: TOTAL }, (_, i) => record(i + 1))
  type AppWindow = Window & { __APP_CONFIG__?: Record<string, unknown> }

  beforeEach(() => {
    for (const fn of [getConfig, getStatus, listLogs, getGroups, getProxies]) fn.mockReset()
    getConfig.mockResolvedValue(baseConfig())
    getStatus.mockResolvedValue(runtimeStatus())
    getGroups.mockResolvedValue([])
    getProxies.mockResolvedValue([])
    // The site offers 20, 100 and 200 a page; the API answers as the backend does: at most 100, and says so.
    ;(window as AppWindow).__APP_CONFIG__ = { table_page_size_options: [20, 100, 200], table_default_page_size: 20 }
    listLogs.mockImplementation(async (params: { page: number; page_size: number }) => {
      const size = Math.min(params.page_size, API_CAP)
      const start = (params.page - 1) * size
      return { items: ALL.slice(start, start + size), total: TOTAL, page: params.page, page_size: size, pages: Math.ceil(TOTAL / size) }
    })
  })
  afterEach(() => {
    delete (window as AppWindow).__APP_CONFIG__
    document.body.innerHTML = ''
  })

  const mountWithPager = () =>
    mount(RiskControlView, {
      attachTo: document.body,
      global: { plugins: [getActivePinia()!], stubs: { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true } },
    })
  const shownRecords = (wrapper: VueWrapper) => wrapper.findAll('[data-test="risk-email"]').map((cell) => cell.text())

  it('reaches the last record from the real pager after picking its largest page size', async () => {
    const wrapper = mountWithPager()
    await flushPromises()
    const pager = wrapper.get('.ld-pager')
    // The per-page select (the wide row's): open it, take its largest choice.
    await pager.get('.pager-wide .page-size-select .select-trigger').trigger('click')
    const options = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')]
    const largest = options.reduce((a, b) => (Number(b.textContent) > Number(a.textContent) ? b : a))
    largest.click()
    await flushPromises()

    const seen = new Set<string>()
    const next = () => pager.get<HTMLButtonElement>('.pager-nav button[aria-label="pagination.next"]')
    for (let guard = 0; guard < 10; guard++) {
      shownRecords(wrapper).forEach((email) => seen.add(email))
      const range = pager.get('[data-test="pagination-range"]').text()
      expect(range).toContain('"total":"185"')
      if (next().element.disabled) break
      await next().trigger('click')
      await flushPromises()
    }
    expect(seen.size).toBe(TOTAL)
    expect(seen.has(`rec-${TOTAL}@example.test`)).toBe(true)
    // The last page is the 85 records after the first 100, and the range says so.
    expect(shownRecords(wrapper)).toHaveLength(TOTAL - API_CAP)
    expect(pager.get('[data-test="pagination-range"]').text()).toContain('"from":"101","to":"185"')
    wrapper.unmount()
  })
})
