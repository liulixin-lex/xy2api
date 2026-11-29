import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'

import RiskControlView from '../RiskControlView.vue'
import DataTable from '@/components/common/DataTable.vue'
import type { ContentModerationConfig, UpdateContentModerationConfig } from '@/api/admin/riskControl'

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
/** The texts folded into the info tips (SettingsHint's v-tip). */
const hintTexts = (w: { findAll: (s: string) => Array<{ element: Element }> }) => w.findAll('[data-settings-hint]').map((h) => (h.element as unknown as { __tipText?: string }).__tipText)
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


enableAutoUnmount(afterEach)
const stubs = { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Toggle: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true }
const mountRisk = () => mount(RiskControlView, { global: { stubs } })
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const logPage = (excerpt: string) => ({ items: [{ id: 1, created_at: '2026-07-16T00:00:00Z', endpoint: '/v1', input_excerpt: excerpt, flagged: false, action: 'allow' }], total: 1, page: 1, page_size: 20, pages: 1 })
void hintTexts

describe('risk control (3H review fixes)', () => {
  beforeEach(() => {
    for (const fn of [getConfig, updateConfig, getStatus, listLogs, getGroups, getProxies, showError, showSuccess]) fn.mockReset()
    getConfig.mockResolvedValue(baseConfig())
    getStatus.mockResolvedValue(runtimeStatus())
    listLogs.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 1 })
    getGroups.mockResolvedValue([])
    getProxies.mockResolvedValue([])
    updateConfig.mockImplementation(async (payload: UpdateContentModerationConfig) => ({ ...baseConfig(), ...payload, api_key_statuses: [] }))
  })

  it('3H-1 #5 a failed configuration read leaves nothing to save, only the error and a retry', async () => {
    getConfig.mockRejectedValueOnce(new Error('down'))
    const w = mountRisk()
    await flushPromises()
    await findButtonByText(w, 'admin.riskControl.openSettings').trigger('click')
    // Whatever save the dialog offers is pressed: nothing may reach the server.
    for (const save of w.findAll('[data-test="risk-save-config"]')) await save.trigger('click')
    await flushPromises()
    expect(updateConfig).not.toHaveBeenCalled()
    expect(w.get('[data-test="risk-config-error"]').text()).toContain('admin.riskControl.loadFailed')
    expect(w.find('[data-test="risk-settings-form"]').exists()).toBe(false)
    await w.get('[data-test="risk-settings-config-error-retry"]').trigger('click')
    await flushPromises()
    expect(getConfig).toHaveBeenCalledTimes(2)
    expect(w.find('[data-test="risk-settings-form"]').exists()).toBe(true)
    await w.get('[data-test="risk-save-config"]').trigger('click')
    await flushPromises()
    expect(updateConfig).toHaveBeenCalledTimes(1)
    expect(updateConfig.mock.calls[0][0]).toMatchObject({ enabled: true, block_status: 403 })
  })

  it('3H-1 #7 cancel discards the session: the next save sends what was read, not the abandoned edit', async () => {
    const w = mountRisk()
    await flushPromises()
    await findButtonByText(w, 'admin.riskControl.openSettings').trigger('click')
    await findButtonByText(w, 'admin.riskControl.tabs.response').trigger('click')
    await w.get('[data-test="risk-block-status"]').setValue('418')
    await findButtonByText(w, 'common.cancel').trigger('click')
    await flushPromises()
    expect(updateConfig).not.toHaveBeenCalled()
    await findButtonByText(w, 'admin.riskControl.openSettings').trigger('click')
    await findButtonByText(w, 'admin.riskControl.tabs.response').trigger('click')
    expect((w.get('[data-test="risk-block-status"]').element as HTMLInputElement).value).toBe('403')
    await findButtonByText(w, 'admin.riskControl.saveConfig').trigger('click')
    await flushPromises()
    expect(updateConfig.mock.calls[0][0].block_status).toBe(403)
  })

  it('3H-1 #7 closing by Esc or the close button discards the same way', async () => {
    const w = mountRisk()
    await flushPromises()
    await findButtonByText(w, 'admin.riskControl.openSettings').trigger('click')
    await findButtonByText(w, 'admin.riskControl.tabs.response').trigger('click')
    await w.get('[data-test="risk-block-status"]').setValue('418')
    w.findAllComponents(BaseDialogStub)[0].vm.$emit('close')
    await flushPromises()
    await findButtonByText(w, 'admin.riskControl.openSettings').trigger('click')
    await findButtonByText(w, 'admin.riskControl.saveConfig').trigger('click')
    await flushPromises()
    expect(updateConfig.mock.calls[0][0].block_status).toBe(403)
  })

  it('3H-1 #12 a late records answer does not replace the latest one', async () => {
    const older = deferred<unknown>()
    listLogs.mockResolvedValueOnce(logPage('first')).mockImplementationOnce(() => older.promise).mockResolvedValueOnce(logPage('newest'))
    const w = mountRisk()
    await flushPromises()
    const seg = w.getComponent('[data-test="risk-result-seg"]')
    seg.vm.$emit('update:modelValue', 'blocked')
    seg.vm.$emit('update:modelValue', 'pass')
    await flushPromises()
    expect(listLogs.mock.calls.map((call) => call[0].result)).toEqual([undefined, 'blocked', 'pass'])
    older.resolve(logPage('stale'))
    await flushPromises()
    expect(w.getComponent(DataTable).props('data').map((row: { input_excerpt: string }) => row.input_excerpt)).toEqual(['newest'])
  })
})
