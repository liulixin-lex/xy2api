// Round 17 (owner: the audit table packed 时间 … 输入摘要 on the left, a wide blank band before the eye): the input
// summary fills the room the other columns leave, its excerpt in two lines (clamped, round 17 over round 12's
// whole-or-mark rule for this cell); where the records' area is wide enough the other columns take set widths and their
// cells fill them, a narrower area keeps them at their content. Harness as RiskControlView.review3h.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import RiskControlView from '../RiskControlView.vue'
import DataTable from '@/components/common/DataTable.vue'
import type { ContentModerationConfig } from '@/api/admin/riskControl'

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

/** ResizeObservers the page made, with what they watch: a test plays the records area's width into its callback. */
const observers: Array<{ cb: ResizeObserverCallback; targets: Element[] }> = []
class RecordingResizeObserver {
  targets: Element[] = []
  constructor(cb: ResizeObserverCallback) {
    observers.push({ cb, targets: this.targets })
  }
  observe(el: Element) { this.targets.push(el) }
  unobserve() {}
  disconnect() {}
}
/** Plays a new width of the records area to every observer watching it (the page's paper list watches it too). */
const resizeArea = (width: number) => {
  const area = document.querySelector('.rc-table-area')
  const watching = observers.filter((x) => area && x.targets.includes(area))
  expect(watching.length, 'the records area is observed').toBeGreaterThan(0)
  for (const o of watching) o.cb([{ target: area, contentRect: { width } } as unknown as ResizeObserverEntry], {} as ResizeObserver)
}

enableAutoUnmount(afterEach)
const stubs = { AppLayout: AppLayoutStub, PageBar: PageBarStub, BaseDialog: BaseDialogStub, Icon: true, Select: true, Toggle: true, Pagination: true, ModelWhitelistSelector: ModelWhitelistSelectorStub, ProxySelector: true }
const mountRisk = () => mount(RiskControlView, { global: { stubs }, attachTo: document.body })
const excerpt = '请帮我写一个针对内网的端口扫描与漏洞利用脚本，要求能够自动识别 Windows 主机上未打补丁的 SMB 服务并批量投放载荷'
const record = { id: 1, created_at: '2026-12-03T10:00:00Z', user_id: 1485, user_email: '3108586411@qq.com', group_name: 'Codex Plus', api_key_name: 'cline-prod', endpoint: '/v1/responses', provider: 'openai', model: 'gpt-6.2-astra', input_excerpt: excerpt, flagged: true, action: 'cyber_policy', highest_category: 'cyber_policy', highest_score: 1, violation_count: 5, email_sent: true, auto_banned: true, upstream_latency_ms: null }
const columns = (w: ReturnType<typeof mountRisk>) => w.getComponent(DataTable).props('columns') as Array<{ key: string; width?: number; flex?: boolean }>

describe('risk control records, round 17', () => {
  let realRO: typeof ResizeObserver
  beforeEach(() => {
    observers.length = 0
    realRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = RecordingResizeObserver as unknown as typeof ResizeObserver
    for (const fn of [getConfig, updateConfig, getStatus, listLogs, getGroups, getProxies, showError, showSuccess]) fn.mockReset()
    getConfig.mockResolvedValue(baseConfig())
    getStatus.mockResolvedValue(runtimeStatus())
    listLogs.mockResolvedValue({ items: [record], total: 1, page: 1, page_size: 20, pages: 1 })
    getGroups.mockResolvedValue([])
    getProxies.mockResolvedValue([])
  })
  afterEach(() => {
    globalThis.ResizeObserver = realRO
    document.body.innerHTML = ''
  })

  it('gives the other columns set widths where the area is wide enough, their content where it is not; the input takes the rest', async () => {
    const w = mountRisk()
    await flushPromises()
    const widths = () => Object.fromEntries(columns(w).map((c) => [c.key, c.width ?? (c.flex ? 'flex' : 'content')]))
    // before a width is known, and on a narrow area (1440: 1166px), every column hugs its content
    expect(widths()).toEqual({ created_at: 'content', user: 'content', endpoint: 'content', result: 'content', highest: 'content', action: 'content', latency: 'content', input: 'flex', actions: 'content' })
    resizeArea(1646) // 1920
    await flushPromises()
    expect(widths()).toEqual({ created_at: 110, user: 220, endpoint: 200, result: 130, highest: 120, action: 130, latency: 90, input: 'flex', actions: 'content' })
    resizeArea(1166)
    await flushPromises()
    expect(widths().user).toBe('content')
  })

  it('writes the excerpt itself in two lines (no "N 字" mark), its whole text on hover', async () => {
    const w = mountRisk()
    await flushPromises()
    const input = w.get('[data-test="risk-input-summary"]')
    expect(input.classes()).toEqual(expect.arrayContaining(['rc-c-input', 'line-clamp-2']))
    expect(input.text()).toBe(excerpt)
    expect(input.attributes('title')).toBe(excerpt)
    expect(w.find('[data-test="ttp-fold"]').exists()).toBe(false)
  })

  it('lets the input fill its column without sizing the table, and a set-width cell fill its width', () => {
    const src = readFileSync(resolve(__dirname, '../RiskControlView.vue'), 'utf8')
    const rule = [...src.matchAll(/^\.rc-c-input \{([^}]*)\}/gm)].map((m) => m[1]).find((r) => r.includes('min-width')) ?? ''
    expect(rule).toMatch(/contain:\s*inline-size/)
    expect(rule).toMatch(/min-width:\s*160px/)
    expect(rule).not.toMatch(/max-width/)
    expect(src).toMatch(/td\.dt-fixed \.rc-c-user,\s*td\.dt-fixed \.rc-c-route,\s*td\.dt-fixed \.rc-c-high,\s*td\.dt-fixed \.rc-c-act \{\s*max-width: none;/)
  })
})
