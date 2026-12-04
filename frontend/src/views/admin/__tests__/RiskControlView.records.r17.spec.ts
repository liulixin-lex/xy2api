// Round 18 (owner, decision 6; was round 17's "the input summary fills the room the others leave"): one field a column
// — the e-mail, the UID, the group, the API key, the entry, the platform and the model each in their own — and no
// excerpt column (the eye and the row open the whole input). The highest score and the disposition read on one line;
// the unban is in the input detail, a sheet of named fields over the whole input. Until the columns are chosen, the
// UID and the platform start hidden on an area narrower than every column needs;
// the keyword and the queue time are optional. Harness as RiskControlView.review3h.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import RiskControlView from '../RiskControlView.vue'
import DataTable from '@/components/common/DataTable.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import type { ContentModerationConfig } from '@/api/admin/riskControl'

const {
  getConfig,
  updateConfig,
  getStatus,
  listLogs,
  getGroups,
  getProxies,
  testAPIKeys,
  unbanUser,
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
  unbanUser: vi.fn(),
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
      unbanUser,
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
const record = { id: 1, created_at: '2026-12-03T10:00:00Z', user_id: 1485, user_email: '3108586411@qq.com', user_status: 'disabled', group_name: 'GPT-企业专线（不降智）', api_key_name: 'cline-prod', endpoint: '/v1beta/models:streamGenerateContent', provider: 'gemini', model: 'gemini-4-neon-flash', input_excerpt: excerpt, flagged: true, action: 'cyber_policy', highest_category: 'cyber_policy', highest_score: 1, matched_keyword: '端口扫描', threshold_snapshot: {}, violation_count: 5, email_sent: true, auto_banned: true, upstream_latency_ms: 812, queue_delay_ms: 13, engine_meta: null }
const columns = (w: ReturnType<typeof mountRisk>) => w.getComponent(DataTable).props('columns') as Array<{ key: string; width?: number; flex?: boolean; wrap?: number; align?: string }>
const keys = (w: ReturnType<typeof mountRisk>) => columns(w).map((c) => c.key)
const ALL = ['created_at', 'user', 'user_id', 'group', 'api_key', 'endpoint', 'provider', 'model', 'result', 'highest', 'action', 'latency', 'actions']

describe('risk control records, round 18', () => {
  let realRO: typeof ResizeObserver
  beforeEach(() => {
    observers.length = 0
    localStorage.clear()
    realRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = RecordingResizeObserver as unknown as typeof ResizeObserver
    for (const fn of [getConfig, updateConfig, getStatus, listLogs, getGroups, getProxies, unbanUser, showError, showSuccess]) fn.mockReset()
    getConfig.mockResolvedValue(baseConfig())
    getStatus.mockResolvedValue(runtimeStatus())
    listLogs.mockResolvedValue({ items: [record], total: 1, page: 1, page_size: 20, pages: 1 })
    getGroups.mockResolvedValue([])
    getProxies.mockResolvedValue([])
  })
  afterEach(() => {
    globalThis.ResizeObserver = realRO
    document.body.innerHTML = ''
    localStorage.clear()
  })

  it('gives every field its own column, as wide as its content, and drops the excerpt column', async () => {
    const w = mountRisk()
    await flushPromises()
    expect(keys(w)).toEqual(ALL)
    expect(keys(w)).not.toContain('input')
    for (const c of columns(w)) {
      expect(c.flex, c.key).toBeFalsy()
      expect(c.width, c.key).toBeUndefined()
    }
    const byKey = Object.fromEntries(columns(w).map((c) => [c.key, c]))
    expect(byKey.latency.align).toBe('right')
    // the long text columns wrap at their natural points inside a cap; the others keep one line
    expect(Object.fromEntries(columns(w).filter((c) => c.wrap).map((c) => [c.key, c.wrap]))).toEqual({ user: 118, group: 85, api_key: 192, endpoint: 140, model: 88 })
    expect(w.find('[data-test="risk-input-summary"]').exists()).toBe(false)
  })

  it('starts the UID and the platform hidden on a narrower area, until the columns are chosen', async () => {
    const w = mountRisk()
    await flushPromises()
    resizeArea(1634) // 1920: every default column fits
    await flushPromises()
    expect(keys(w)).toEqual(ALL)
    resizeArea(1394) // 1680
    await flushPromises()
    expect(keys(w)).toEqual(ALL.filter((k) => !['user_id', 'provider'].includes(k)))
    resizeArea(1250) // 1536
    await flushPromises()
    expect(keys(w)).toEqual(ALL.filter((k) => !['user_id', 'provider'].includes(k)))

    // A choice made in the column settings is the user's from then on: the width no longer decides.
    const settings = w.getComponent(ListColumnSettings)
    expect(settings.props('columns').map((c: { key: string }) => c.key)).toEqual(['user', 'user_id', 'group', 'api_key', 'endpoint', 'provider', 'model', 'result', 'highest', 'keyword', 'action', 'latency', 'queue'])
    settings.vm.$emit('toggle', 'provider')
    await flushPromises()
    expect(keys(w)).toContain('provider')
    expect(JSON.parse(localStorage.getItem('risk-records-hidden-columns') ?? '[]')).toEqual(expect.arrayContaining(['user_id', 'keyword', 'queue']))
    resizeArea(1634)
    await flushPromises()
    expect(keys(w)).toContain('provider')
    expect(keys(w)).not.toContain('user_id')
    settings.vm.$emit('reset')
    await flushPromises()
    expect(keys(w)).toEqual(ALL)
    expect(localStorage.getItem('risk-records-hidden-columns')).toBeNull()
  })

  it('offers the keyword and the queue time as optional columns', async () => {
    const w = mountRisk()
    await flushPromises()
    const settings = w.getComponent(ListColumnSettings)
    settings.vm.$emit('toggle', 'keyword')
    settings.vm.$emit('toggle', 'queue')
    await flushPromises()
    expect(keys(w)).toEqual([...ALL.slice(0, 10), 'keyword', 'action', 'latency', 'queue', 'actions'])
    const row = w.get('[data-test="risk-records"] tbody tr[data-row-id]')
    expect(row.text()).toContain('端口扫描')
    expect(row.text()).toContain('13 ms')
  })

  it('writes one field a cell: the e-mail, the group whole, the entry, the score and the disposition on one line each', async () => {
    const w = mountRisk()
    await flushPromises()
    const row = w.get('[data-test="risk-records"] tbody tr[data-row-id]')
    const cells = row.findAll('td')
    const text = (key: string) => cells[keys(w).indexOf(key)].text()
    expect(text('user')).toBe('3108586411@qq.com')
    expect(text('user_id')).toBe('1485')
    expect(text('group')).toBe('GPT-企业专线（不降智）')
    expect(text('api_key')).toBe('cline-prod')
    expect(text('endpoint')).toBe('/v1beta/models:streamGenerateContent')
    expect(text('provider')).toBe('gemini')
    expect(text('model')).toBe('gemini-4-neon-flash')
    // the category and its score in one line, the disposition's count and its furthest step in one
    expect(w.get('[data-test="risk-highest"]').text().replace(/\s+/g, ' ')).toBe('cyber_policy 100.0%')
    expect(w.get('[data-test="risk-disposition"]').text()).toBe('admin.riskControl.violationCount · admin.riskControl.autoBanned')
    expect(row.find('.rc-unban, [data-test="risk-unban"]').exists()).toBe(false)
    // the entry breaks after its "/" and ":" only (BreakText's path marks), never inside "streamGenerateContent"
    const segs = w.get('[data-test="risk-endpoint"]').findAll('.bt-seg').map((s) => s.text())
    expect(segs).toEqual(['/v1beta/', 'models:', 'streamGenerateContent'])
  })

  it('tells a hit not counted toward a ban in a short word, and a record that hit nothing as "-"', async () => {
    listLogs.mockResolvedValue({ items: [{ ...record, id: 2, violation_count: 0, auto_banned: false }, { ...record, id: 3, flagged: false, action: 'allow', violation_count: 0, email_sent: false, auto_banned: false }], total: 2, page: 1, page_size: 20, pages: 1 })
    const w = mountRisk()
    await flushPromises()
    expect(w.findAll('[data-test="risk-disposition"]').map((c) => c.text())).toEqual(['admin.riskControl.violationNotCountedShort · admin.riskControl.emailSent', '-'])
  })

  it('opens the input detail from the eye or the row: every field named, the whole input, the unban', async () => {
    unbanUser.mockResolvedValue({ status: 'active' })
    const w = mountRisk()
    await flushPromises()
    await w.get('[data-test="risk-input-open"]').trigger('click')
    await flushPromises()
    const kv = w.get('[data-test="risk-detail-kv"]')
    expect(kv.findAll(':scope > div').map((d) => d.attributes('data-key'))).toEqual(['time', 'user', 'user_id', 'group', 'api_key', 'endpoint', 'provider', 'model', 'result', 'highest', 'keyword', 'violations', 'email', 'ban', 'latency', 'queue', 'source'])
    const dd = (key: string) => kv.get(`[data-key="${key}"] dd`).text().replace(/\s+/g, ' ')
    expect(dd('user_id')).toBe('1485')
    expect(dd('group')).toBe('GPT-企业专线（不降智）')
    expect(dd('api_key')).toBe('cline-prod')
    expect(dd('endpoint')).toBe('/v1beta/models:streamGenerateContent')
    expect(dd('provider')).toBe('gemini')
    expect(dd('model')).toBe('gemini-4-neon-flash')
    expect(dd('keyword')).toBe('端口扫描')
    expect(dd('queue')).toBe('13 ms')
    expect(w.get('[data-test="risk-input-full"]').text()).toBe(excerpt)
    expect(dd('ban')).toContain('admin.riskControl.autoBanned')
    await w.get('[data-test="risk-unban"]').trigger('click')
    await flushPromises()
    expect(unbanUser).toHaveBeenCalledWith(1485)
    expect(w.find('[data-test="risk-unban"]').exists()).toBe(false)
    expect(dd('ban')).toBe('admin.riskControl.autoBanned · admin.riskControl.unbannedSince')
  })

  it('leaves no clamp, no set widths and no excerpt rules in the page', () => {
    const src = readFileSync(resolve(__dirname, '../RiskControlView.vue'), 'utf8')
    expect(src).not.toMatch(/line-clamp/)
    expect(src).not.toMatch(/RECORD_WIDTHS|rc-c-input|inputSummaryText/)
    expect(src).not.toMatch(/\.rc-path\b/)
  })
})
