<template>
  <section ref="root" class="ops-logs" :aria-label="t('admin.ops.systemLogs.title')" data-od-id="ops-system-logs">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.ops.systemLogs.title') }}</h2>
      <div class="cell-head__read ops-read">
        <span v-if="started"><b class="num">{{ rangeText }}</b> / <span class="num">{{ fmtInt(total) }}</span></span>
      </div>
      <span class="cell-head__spacer"></span>
      <div class="ops-logs__health" data-od-id="ops-system-logs-health">
        <span>{{ t('admin.ops.systemLogs.queue') }} <b class="num">{{ fmtInt(health.queue_depth) }}</b> / <span class="num">{{ fmtInt(health.queue_capacity) }}</span></span>
        <span>{{ t('admin.ops.systemLogs.written') }} <b class="num">{{ fmtInt(health.written_count) }}</b></span>
        <span :data-tone="health.dropped_count > 0 ? 'warn' : undefined">{{ t('admin.ops.systemLogs.dropped') }} <b class="num">{{ fmtInt(health.dropped_count) }}</b></span>
        <span :data-tone="health.write_failed_count > 0 ? 'err' : undefined">{{ t('admin.ops.systemLogs.failed') }} <b class="num">{{ fmtInt(health.write_failed_count) }}</b></span>
      </div>
      <form class="ops-logs__search" role="search" @submit.prevent="searchNow">
        <Icon name="search" size="sm" />
        <input v-model="filters.q" type="search" class="ops-logs__q" :placeholder="t('admin.ops.systemLogs.keywordPlaceholder')" :aria-label="t('admin.ops.systemLogs.keyword')" data-od-id="ops-system-logs-search" />
      </form>
      <button type="button" class="icon-btn" :class="{ 'is-on': activeFilterCount }" :aria-label="t('admin.ops.board.logs.filters')" :title="t('admin.ops.board.logs.filters')" data-od-id="ops-system-logs-filter" @click="openDrawer('filter')">
        <Icon name="filter" size="sm" /><span v-if="activeFilterCount" class="ops-badge num">{{ activeFilterCount }}</span>
      </button>
      <button ref="columnsAnchor" type="button" class="icon-btn" :aria-label="t('common.table.columnsTitle')" :title="t('common.table.columnsTitle')" aria-haspopup="dialog" :aria-expanded="columnsOpen ? 'true' : 'false'" data-od-id="ops-system-logs-columns" @click="columnsOpen = !columnsOpen">
        <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.5" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 4.5v15m6-15v15m-10.875 0h15.75c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H4.125C3.504 4.5 3 5.004 3 5.625v12.75c0 .621.504 1.125 1.125 1.125z" />
        </svg>
      </button>
      <button type="button" class="icon-btn" :aria-label="t('admin.ops.board.more')" :title="t('admin.ops.board.more')" aria-haspopup="menu" data-od-id="ops-system-logs-more" @click="openMenu">
        <Icon name="more" size="sm" />
      </button>
    </header>
    <p v-if="health.last_error" class="ops-empty ops-empty--err">{{ t('admin.ops.systemLogs.latestWriteError') }} {{ health.last_error }}</p>

    <div class="ops-logs__tbl" :class="{ 'is-in': started }">
      <div v-if="!started || (loading && !hasData)" class="ops-logs__ph" aria-hidden="true"><i v-for="n in 7" :key="n"></i></div>
      <p v-else-if="!hasData" class="ops-empty">{{ t('admin.ops.systemLogs.empty') }}</p>
      <!-- Round 18 (G1): one field a column — the old "log details" line strung up to 16 fields together. The access
           fields (method, path, HTTP code, time taken) and the message by default; the host, ids, platform, model, client
           address, protocol and error are optional columns; the raw line is still copied whole from the row's end. -->
      <div v-else ref="tableBox" class="ops-tbl-wrap">
        <table class="ops-tbl ops-tbl--fit ops-logs__table" data-od-id="ops-system-logs-table">
          <thead>
            <tr>
              <th v-for="c in shownColumns" :key="c.key" scope="col" :data-col="c.key" :class="{ 'is-num': c.num }">{{ c.label }}</th>
              <th class="ops-fill" aria-hidden="true"></th>
              <th scope="col" class="ops-act"><span class="sr-only">{{ t('admin.ops.systemLogs.copyLine') }}</span></th>
            </tr>
          </thead>
          <tbody :class="{ 'is-loading': loading }">
            <tr v-for="row in logs" :key="row.id">
              <td v-for="c in shownColumns" :key="c.key" :data-col="c.key" :data-label="c.label" :class="c.cell">
                <span v-if="c.key === 'level'" class="status" :data-tone="levelTone(row.level)"><i class="status__dot"></i><span>{{ row.level }}</span></span>
                <span v-else-if="c.key === 'message'" class="ops-wrap ops-logs__msg">{{ row.message || NO }}</span>
                <span v-else-if="c.key === 'error'" class="ops-wrap ops-logs__err" :class="{ 'ops-dim': !fieldsOf(row).error }">{{ fieldsOf(row).error || NO }}</span>
                <span v-else-if="c.wrap && fieldsOf(row)[c.key]" class="ops-wrap" :style="{ '--ops-wrap': `${c.wrap}px` }"><BreakText :text="fieldsOf(row)[c.key]" :kind="c.wrapKind" /></span>
                <template v-else>{{ fieldsOf(row)[c.key] || NO }}</template>
              </td>
              <td class="ops-fill" aria-hidden="true"></td>
              <td class="ops-act">
                <button type="button" class="icon-btn ops-logs__copy" :aria-label="copiedKey === row.id ? t('common.copied') : t('admin.ops.systemLogs.copyLine')" :title="copiedKey === row.id ? t('common.copied') : t('admin.ops.systemLogs.copyLine')" data-od-id="ops-system-logs-copy" @click="copyLine(row)">
                  <Icon :name="copiedKey === row.id ? 'check' : 'copy'" size="sm" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <Pagination v-if="hasData" :total="total" :page="page" :page-size="pageSize" :max-page-size="PAGE_SIZE_MAX" @update:page="onPageChange" @update:page-size="onPageSizeChange" />
    </div>

    <UiMenu v-model:open="menuOpen" :anchor="menuAnchor" :items="menuItems" :aria-label="t('admin.ops.board.more')" @select="onMenu" />
    <UiPopover :open="columnsOpen" :anchor="columnsAnchor" placement="bottom-end" :aria-label="t('common.table.columnsTitle')" @update:open="columnsOpen = $event">
      <GroupColumnSettings :columns="toggleableColumns" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
    </UiPopover>

    <UiDrawer :swap-key="drawerTab" v-model:open="drawerOpen" :title="t('admin.ops.systemLogs.title')" :width="600">
      <template #tabs>
        <UiSegmented v-model="drawerTab" :options="drawerTabs" size="sm" :aria-label="t('admin.ops.systemLogs.title')" />
      </template>

      <div v-if="drawerTab === 'filter'" class="dsec" data-od-id="ops-system-logs-filters">
        <form class="ops-form" @submit.prevent="applyAndClose">
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.timeRange') }}</span>
            <Select v-model="filters.time_range" :options="timeRangeOptions" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.level') }}</span>
            <Select v-model="filters.level" :options="filterLevelOptions" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.startTime') }}</span>
            <input v-model="filters.start_time" type="datetime-local" class="input input--num" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.endTime') }}</span>
            <input v-model="filters.end_time" type="datetime-local" class="input input--num" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.component') }}</span>
            <input v-model="filters.component" type="text" class="input" :placeholder="t('admin.ops.systemLogs.componentPlaceholder')" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.host') }}</span>
            <input v-model="filters.host" type="text" class="input" />
          </label>
          <label class="field">
            <span class="t-label">request_id</span>
            <input v-model="filters.request_id" type="text" class="input ops-mono" />
          </label>
          <label class="field">
            <span class="t-label">client_request_id</span>
            <input v-model="filters.client_request_id" type="text" class="input ops-mono" />
          </label>
          <label class="field">
            <span class="t-label">user_id</span>
            <input v-model="filters.user_id" type="text" inputmode="numeric" class="input input--num" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.keyId') }}</span>
            <input v-model="filters.api_key_id" type="text" inputmode="numeric" class="input input--num" />
          </label>
          <label class="field">
            <span class="t-label">account_id</span>
            <input v-model="filters.account_id" type="text" inputmode="numeric" class="input input--num" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.platform') }}</span>
            <input v-model="filters.platform" type="text" class="input" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.model') }}</span>
            <input v-model="filters.model" type="text" class="input" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.keyword') }}</span>
            <input v-model="filters.q" type="text" class="input" :placeholder="t('admin.ops.systemLogs.keywordPlaceholder')" />
          </label>
          <div class="ops-form__acts">
            <UiButton
              v-if="superOnly"
              variant="danger"
              :label="t('admin.ops.systemLogs.cleanCurrentFilters')"
              :disabled="!cleanupReady"
              :title="draftDirty ? t('admin.ops.systemLogs.cleanupNeedsSearch') : undefined"
              data-od-id="ops-system-logs-cleanup"
              @click="cleanupCurrentFilter"
            />
            <span class="cell-head__spacer"></span>
            <UiButton variant="ghost" :label="t('common.reset')" @click="resetFilters" />
            <UiButton variant="primary" :label="t('admin.ops.systemLogs.search')" data-od-id="ops-system-logs-apply" @click="applyAndClose" />
          </div>
        </form>
      </div>

      <div v-else class="dsec" data-od-id="ops-system-logs-config">
        <p v-if="runtimeLoading" class="ops-empty">{{ t('common.loading') }}</p>
        <div class="ops-form">
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.level') }}</span>
            <Select v-model="runtimeConfig.level" :options="runtimeLevelOptions" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.stacktraceThreshold') }}</span>
            <Select v-model="runtimeConfig.stacktrace_level" :options="stacktraceLevelOptions" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.samplingInitial') }}</span>
            <input v-model.number="runtimeConfig.sampling_initial" type="number" min="1" class="input input--num" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.samplingThereafter') }}</span>
            <input v-model.number="runtimeConfig.sampling_thereafter" type="number" min="1" class="input input--num" />
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.retentionDays') }}</span>
            <LogRetentionSelect v-model="runtimeConfig.retention_days" :label="t('admin.ops.systemLogs.retentionDays')" />
            <span class="ops-form__hint">{{ t('admin.ops.systemLogs.retentionDaysHint') }}</span>
          </label>
          <label class="field">
            <span class="t-label">{{ t('admin.ops.systemLogs.requestRetentionDays') }}</span>
            <LogRetentionSelect v-model="runtimeConfig.request_retention_days" :label="t('admin.ops.systemLogs.requestRetentionDays')" allow-forever />
            <span class="ops-form__hint">{{ t('admin.ops.systemLogs.requestRetentionDaysHint') }}</span>
          </label>
          <div class="ops-form__checks">
            <label class="ops-check"><input v-model="runtimeConfig.caller" type="checkbox" />{{ t('admin.ops.systemLogs.caller') }}</label>
            <label class="ops-check"><input v-model="runtimeConfig.enable_sampling" type="checkbox" />{{ t('admin.ops.systemLogs.sampling') }}</label>
            <label class="ops-check"><input v-model="runtimeConfig.persist_access_logs" type="checkbox" />{{ t('admin.ops.systemLogs.persistAccessLogs') }}</label>
          </div>
          <p class="ops-form__hint ops-form__wide">{{ t('admin.ops.systemLogs.persistAccessLogsHint') }}</p>
          <div v-if="superOnly" class="ops-form__acts">
            <span class="cell-head__spacer"></span>
            <UiButton variant="ghost" :label="t('admin.ops.systemLogs.resetDefaults')" :disabled="runtimeSaving" @click="resetRuntimeConfig" />
            <UiButton
              variant="primary"
              :label="runtimeSaving ? t('common.saving') : t('admin.ops.systemLogs.saveAndApply')"
              :disabled="runtimeSaving || runtimeLoading || !runtimeConfigLoaded"
              data-od-id="ops-system-logs-save"
              @click="saveRuntimeConfig"
            />
          </div>
        </div>
      </div>
    </UiDrawer>
  </section>
</template>

<script setup lang="ts">
/*
 * System logs (prototype pages/ops.js §logs + the old log table). Round 18 (G1): one field a column — time, level,
 * component, method, path, HTTP code, time taken and the message by default; the host, the request ids, the user /
 * key / account ids, platform, model, client address, protocol and error are optional columns (the columns button,
 * remembered per width). The message wraps inside its cap, a path only after '/' and ':', a component or host only at
 * its separators; the raw line (every field, as the old cell wrote it) is copied from the row's end. The head keeps
 * the keyword search and the log sink's health (queue, written, dropped, failed); the drawer holds the other filters
 * with cleanup by filter, and the runtime log configuration (save and reset for super admins only, as before). The
 * first page loads when the table nears the viewport.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import LogRetentionSelect from './LogRetentionSelect.vue'
import { opsAPI, type OpsRuntimeLogConfig, type OpsSystemLog, type OpsSystemLogSinkHealth } from '@/api/admin/ops'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import Pagination from '@/components/common/Pagination.vue'
import Select from '@/components/common/Select.vue'
import BreakText from '@/components/common/BreakText.vue'
import GroupColumnSettings from '@/components/admin/group/GroupColumnSettings.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import Icon from '@/components/icons/Icon.vue'
import type { MenuItem } from '@/components/ui/types'
import type { BreakKind } from '@/utils/breakText'
import { useClipboard } from '@/composables/useClipboard'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import { NO, fmtInt } from '../utils/opsBoard'
import { useOpsTableFit } from '../utils/opsTableFit'
import { useAppStore } from '@/stores'
import { extractApiErrorMessage } from '@/utils/apiError'
import { useAdminAccessStore } from '@/stores/adminAccess'

const appStore = useAppStore()
const { t } = useI18n()
// 运行时日志配置的保存、重置和日志清理只有超级管理员可以操作
const adminAccess = useAdminAccessStore()
const superOnly = computed(() => !adminAccess.isOperator)


const props = withDefaults(defineProps<{
  platformFilter?: string
  refreshToken?: number
}>(), {
  platformFilter: '',
  refreshToken: 0
})

const loading = ref(false)
const logs = ref<OpsSystemLog[]>([])
const total = ref(0)
const page = ref(1)
/** The system log API serves at most 200 a page: the pager offers no more, and the paging goes by the size served (review 11, G3 #1). */
const PAGE_SIZE_MAX = API_PAGE_CAPS.opsSystemLogs
const pageSize = ref(20)

const health = ref<OpsSystemLogSinkHealth>({
  queue_depth: 0,
  queue_capacity: 0,
  dropped_count: 0,
  write_failed_count: 0,
  written_count: 0,
  avg_write_delay_ms: 0
})

const runtimeLoading = ref(false)
const runtimeConfigLoaded = ref(false)
const runtimeSaving = ref(false)
const runtimeConfig = reactive<OpsRuntimeLogConfig>({
  level: 'info',
  persist_access_logs: false,
  enable_sampling: false,
  sampling_initial: 100,
  sampling_thereafter: 100,
  caller: true,
  stacktrace_level: 'error',
  retention_days: 30,
  request_retention_days: 90
})

const filters = reactive({
  time_range: '1h' as '5m' | '30m' | '1h' | '6h' | '24h' | '7d' | '30d',
  start_time: '',
  end_time: '',
  host: '',
  level: '',
  component: '',
  request_id: '',
  client_request_id: '',
  user_id: '',
  api_key_id: '',
  account_id: '',
  platform: '',
  model: '',
  q: ''
})

const runtimeLevelOptions = [
  { value: 'debug', label: 'debug' },
  { value: 'info', label: 'info' },
  { value: 'warn', label: 'warn' },
  { value: 'error', label: 'error' }
]

const stacktraceLevelOptions = [
  { value: 'none', label: 'none' },
  { value: 'error', label: 'error' },
  { value: 'fatal', label: 'fatal' }
]

const timeRangeOptions = [
  { value: '5m', label: '5m' },
  { value: '30m', label: '30m' },
  { value: '1h', label: '1h' },
  { value: '6h', label: '6h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' }
]

const filterLevelOptions = computed(() => [
  { value: '', label: t('admin.ops.systemLogs.all') },
  { value: 'debug', label: 'debug' },
  { value: 'info', label: 'info' },
  { value: 'warn', label: 'warn' },
  { value: 'error', label: 'error' }
])

const levelTone = (level: string) => {
  const v = String(level || '').toLowerCase()
  if (v === 'error' || v === 'fatal') return 'err'
  if (v === 'warn' || v === 'warning') return 'warn'
  return 'neutral'
}
const formatTime = (value: string) => {
  if (!value) return '-'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

const getExtraString = (extra: Record<string, any> | undefined, key: string) => {
  if (!extra) return ''
  const v = extra[key]
  if (v == null) return ''
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return ''
}

const formatSystemLogDetail = (row: OpsSystemLog) => {
  const parts: string[] = []
  const msg = String(row.message || '').trim()
  if (msg) parts.push(msg)

  const extra = row.extra || {}
  const statusCode = getExtraString(extra, 'status_code')
  const latencyMs = getExtraString(extra, 'latency_ms')
  const method = getExtraString(extra, 'method')
  const path = getExtraString(extra, 'path')
  const clientIP = getExtraString(extra, 'client_ip')
  const protocol = getExtraString(extra, 'protocol')

  const accessParts: string[] = []
  if (statusCode) accessParts.push(`status=${statusCode}`)
  if (latencyMs) accessParts.push(`latency_ms=${latencyMs}`)
  if (method) accessParts.push(`method=${method}`)
  if (path) accessParts.push(`path=${path}`)
  if (clientIP) accessParts.push(`ip=${clientIP}`)
  if (protocol) accessParts.push(`proto=${protocol}`)
  if (accessParts.length > 0) parts.push(accessParts.join(' '))

  const corrParts: string[] = []
  if (row.request_id) corrParts.push(`req=${row.request_id}`)
  if (row.client_request_id) corrParts.push(`client_req=${row.client_request_id}`)
  if (row.user_id != null) corrParts.push(`user=${row.user_id}`)
  if (row.api_key_id != null) corrParts.push(`key=${row.api_key_id}`)
  if (row.account_id != null) corrParts.push(`acc=${row.account_id}`)
  if (row.platform) corrParts.push(`platform=${row.platform}`)
  if (row.model) corrParts.push(`model=${row.model}`)
  if (corrParts.length > 0) parts.push(corrParts.join(' '))

  const errors = getExtraString(extra, 'errors')
  if (errors) parts.push(`errors=${errors}`)
  const err = getExtraString(extra, 'err') || getExtraString(extra, 'error')
  if (err) parts.push(`error=${err}`)

  // 用空格拼接：复制整行时的原始写法（表格里各字段已分列）。
  return parts.join('  ')
}

/* ---------- round 18: the columns (one field each) ---------- */
type LogField = 'time' | 'component' | 'host' | 'method' | 'path' | 'status' | 'latency' | 'request_id' | 'client_request_id' |
  'user_id' | 'api_key_id' | 'account_id' | 'platform' | 'model' | 'client_ip' | 'protocol' | 'error'
type LogColumnKey = LogField | 'level' | 'message'
interface LogColumn {
  key: LogColumnKey
  label: string
  /** A number, right-aligned in header and cells (G3) */
  num?: boolean
  /** The width a value may wrap in, at its natural points only (G4) */
  wrap?: number
  wrapKind?: BreakKind
  cell?: string
}
/** Always shown: the time and the message; every other column can be hidden or shown. */
const PINNED_COLUMNS = new Set<LogColumnKey>(['time', 'message'])
/** Hidden until the user shows them (the inventory's optional fields). */
const OPTIONAL_COLUMNS: LogColumnKey[] = ['host', 'error', 'request_id', 'client_request_id', 'user_id', 'api_key_id', 'account_id', 'platform', 'model', 'client_ip', 'protocol']
const allColumns = computed<LogColumn[]>(() => [
  { key: 'time', label: t('admin.ops.systemLogs.time'), cell: 'num ops-logs__t' },
  { key: 'level', label: t('admin.ops.systemLogs.level') },
  { key: 'component', label: t('admin.ops.systemLogs.component'), wrap: 160, wrapKind: 'slug', cell: 'ops-mono ops-logs__comp' },
  { key: 'host', label: t('admin.ops.systemLogs.host'), wrap: 160, wrapKind: 'slug', cell: 'ops-mono ops-dim' },
  { key: 'method', label: t('admin.ops.systemLogs.columns.method'), cell: 'ops-mono' },
  { key: 'path', label: t('admin.ops.systemLogs.columns.path'), wrap: 230, wrapKind: 'path', cell: 'ops-mono' },
  { key: 'status', label: t('admin.ops.systemLogs.columns.status'), num: true, cell: 'num is-num' },
  { key: 'latency', label: t('admin.ops.systemLogs.columns.latency'), num: true, cell: 'num is-num' },
  { key: 'message', label: t('admin.ops.systemLogs.columns.message') },
  { key: 'error', label: t('admin.ops.systemLogs.columns.error') },
  { key: 'request_id', label: t('admin.ops.systemLogs.columns.requestId'), cell: 'ops-mono' },
  { key: 'client_request_id', label: t('admin.ops.systemLogs.columns.clientRequestId'), cell: 'ops-mono' },
  { key: 'user_id', label: t('admin.ops.systemLogs.columns.userId'), num: true, cell: 'num is-num' },
  { key: 'api_key_id', label: t('admin.ops.systemLogs.columns.keyId'), num: true, cell: 'num is-num' },
  { key: 'account_id', label: t('admin.ops.systemLogs.columns.accountId'), num: true, cell: 'num is-num' },
  { key: 'platform', label: t('admin.ops.systemLogs.platform') },
  { key: 'model', label: t('admin.ops.systemLogs.model'), cell: 'ops-mono' },
  { key: 'client_ip', label: t('admin.ops.systemLogs.columns.clientIp'), cell: 'num' },
  { key: 'protocol', label: t('admin.ops.systemLogs.columns.protocol'), cell: 'ops-mono' }
])
const toggleableColumns = computed(() => allColumns.value.filter((c) => !PINNED_COLUMNS.has(c.key)).map((c) => ({ key: c.key, label: c.label })))
const columnVisibility = useColumnVisibility({
  keys: computed(() => toggleableColumns.value.map((c) => c.key)),
  wide: { storageKey: 'ops-system-log-hidden-columns', defaultHidden: OPTIONAL_COLUMNS },
  narrow: { storageKey: 'ops-system-log-hidden-columns-narrow', defaultHidden: OPTIONAL_COLUMNS }
})
const shownColumns = computed(() => allColumns.value.filter((c) => PINNED_COLUMNS.has(c.key) || columnVisibility.isVisible(c.key)))
const columnsOpen = ref(false)
const columnsAnchor = ref<HTMLElement | null>(null)

const idText = (v: number | null | undefined) => (v == null ? '' : String(v))
const latencyText = (raw: string) => {
  if (!raw) return ''
  const v = Number(raw)
  return Number.isFinite(v) ? fmtInt(Math.round(v)) : raw
}
/** A row's fields, read once per row list (the cells read them by column). */
const rowFields = computed(() => {
  const out = new Map<number, Record<LogField, string>>()
  for (const row of logs.value) {
    const extra = row.extra || {}
    const errors = [getExtraString(extra, 'err') || getExtraString(extra, 'error'), getExtraString(extra, 'errors')].filter(Boolean)
    out.set(row.id, {
      time: formatTime(row.created_at),
      component: String(row.component || ''),
      host: String(row.host || ''),
      method: getExtraString(extra, 'method'),
      path: getExtraString(extra, 'path'),
      status: getExtraString(extra, 'status_code'),
      latency: latencyText(getExtraString(extra, 'latency_ms')),
      request_id: String(row.request_id || ''),
      client_request_id: String(row.client_request_id || ''),
      user_id: idText(row.user_id),
      api_key_id: idText(row.api_key_id),
      account_id: idText(row.account_id),
      platform: String(row.platform || ''),
      model: String(row.model || ''),
      client_ip: getExtraString(extra, 'client_ip'),
      protocol: getExtraString(extra, 'protocol'),
      error: errors.join('\n')
    })
  }
  return out
})
const EMPTY_FIELDS = {} as Record<LogField, string>
const fieldsOf = (row: OpsSystemLog): Record<string, string> => rowFields.value.get(row.id) ?? EMPTY_FIELDS

const { copiedKey, copyToClipboard } = useClipboard()
function copyLine(row: OpsSystemLog) {
  const head = [formatTime(row.created_at), row.level, row.component, row.host].filter(Boolean).join('  ')
  void copyToClipboard(`${head}  ${formatSystemLogDetail(row)}`.trim(), { key: row.id })
}

const toRFC3339 = (value: string) => {
  if (!value) return undefined
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toISOString()
}

/*
 * The list and "clean up current filters" share one snapshot: the applied conditions plus the exact start and end
 * instants the list was read with. The window is resolved here (relative ranges against now, a lone start or end
 * the way the server fills it in) and sent explicitly, so the rows on screen and the rows a cleanup deletes are the
 * same set [start, end). Typing in the drawer edits only the draft; cleanup is offered for the snapshot on screen.
 */
type LogDraft = { -readonly [K in keyof typeof filters]: (typeof filters)[K] }
type LogConditions = Partial<Record<'host' | 'level' | 'component' | 'request_id' | 'client_request_id' | 'platform' | 'model' | 'q', string>> &
  Partial<Record<'user_id' | 'api_key_id' | 'account_id', number>>
interface LogSnapshot {
  draft: LogDraft
  start: string
  end: string
  conditions: LogConditions
}

const RANGE_MS: Record<LogDraft['time_range'], number> = {
  '5m': 5 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  '6h': 6 * 60 * 60_000,
  '24h': 24 * 60 * 60_000,
  '7d': 7 * 24 * 60 * 60_000,
  '30d': 30 * 24 * 60 * 60_000
}
/** The server's span for a lone end time (parseOpsTimeRange's default for this endpoint). */
const LONE_END_SPAN_MS = 60 * 60_000

const positiveId = (raw: string) => {
  const v = Number.parseInt(String(raw || '').trim(), 10)
  return Number.isFinite(v) && v > 0 ? v : undefined
}

function conditionsOf(draft: LogDraft): LogConditions {
  const out: LogConditions = {}
  for (const k of ['host', 'level', 'component', 'request_id', 'client_request_id', 'platform', 'model', 'q'] as const) {
    const v = String(draft[k] || '').trim()
    if (v) out[k] = v
  }
  for (const k of ['user_id', 'api_key_id', 'account_id'] as const) {
    const v = positiveId(draft[k])
    if (v !== undefined) out[k] = v
  }
  return out
}

function windowOf(draft: LogDraft, now: number): { start: string; end: string } {
  const s = toRFC3339(draft.start_time)
  const e = toRFC3339(draft.end_time)
  if (s || e) {
    const endMs = e ? Date.parse(e) : now
    const startMs = s ? Date.parse(s) : endMs - LONE_END_SPAN_MS
    return { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() }
  }
  return { start: new Date(now - RANGE_MS[draft.time_range]).toISOString(), end: new Date(now).toISOString() }
}

function snapshotOf(draft: LogDraft, now = Date.now()): LogSnapshot {
  const copy = { ...draft }
  return { draft: copy, ...windowOf(copy, now), conditions: conditionsOf(copy) }
}

/** Compares what the drawer says with what a snapshot was built from (ids compared as parsed). */
const draftKey = (draft: LogDraft) =>
  JSON.stringify([draft.time_range, toRFC3339(draft.start_time) || '', toRFC3339(draft.end_time) || '', conditionsOf(draft)])

/** The snapshot of the rows on screen; set only when that list response lands. */
const shown = ref<LogSnapshot | null>(null)
let listSeq = 0

const fetchLogs = async (snap: LogSnapshot) => {
  const seq = ++listSeq
  const at = { page: page.value, pageSize: Math.min(pageSize.value, PAGE_SIZE_MAX) }
  loading.value = true
  try {
    const res = await opsAPI.listSystemLogs({
      page: at.page,
      page_size: at.pageSize,
      start_time: snap.start,
      end_time: snap.end,
      ...snap.conditions
    })
    if (seq !== listSeq) return
    logs.value = res.items || []
    total.value = res.total || 0
    if (res.page_size > 0) pageSize.value = res.page_size
    shown.value = snap
  } catch (err: any) {
    if (seq !== listSeq) return
    console.error('[OpsSystemLogTable] Failed to fetch logs', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.systemLogs.loadFailed'))
  } finally {
    if (seq === listSeq) loading.value = false
  }
}
/** Reads the draft as a new snapshot (search, reset, platform change). */
const fetchFromDraft = () => fetchLogs(snapshotOf(filters))
/** Re-reads the applied conditions with a fresh window (auto refresh, after cleanup). */
const refetchApplied = () => fetchLogs(shown.value ? snapshotOf(shown.value.draft) : snapshotOf(filters))
/** Same snapshot, another page (the window does not slide under the pager). */
const refetchPage = () => fetchLogs(shown.value ?? snapshotOf(filters))

const fetchHealth = async () => {
  try {
    health.value = await opsAPI.getSystemLogSinkHealth()
  } catch {
    // 忽略健康数据读取失败，不影响主流程。
  }
}

const loadRuntimeConfig = async () => {
  runtimeLoading.value = true
  runtimeConfigLoaded.value = false
  try {
    const cfg = await opsAPI.getRuntimeLogConfig()
    runtimeConfig.level = cfg.level
    runtimeConfig.persist_access_logs = cfg.persist_access_logs
    runtimeConfig.enable_sampling = cfg.enable_sampling
    runtimeConfig.sampling_initial = cfg.sampling_initial
    runtimeConfig.sampling_thereafter = cfg.sampling_thereafter
    runtimeConfig.caller = cfg.caller
    runtimeConfig.stacktrace_level = cfg.stacktrace_level
    runtimeConfig.retention_days = cfg.retention_days
    runtimeConfig.request_retention_days = cfg.request_retention_days ?? 90
    runtimeConfigLoaded.value = true
  } catch (err: any) {
    console.error('[OpsSystemLogTable] Failed to load runtime log config', err)
    appStore.showError(t('admin.ops.systemLogs.runtimeConfigLoadFailed'))
  } finally {
    runtimeLoading.value = false
  }
}

const saveRuntimeConfig = async () => {
  if (!runtimeConfigLoaded.value || runtimeLoading.value) return
  if (!Number.isInteger(runtimeConfig.retention_days) || runtimeConfig.retention_days < 1 || runtimeConfig.retention_days > 3650 ||
      !Number.isInteger(runtimeConfig.request_retention_days) || runtimeConfig.request_retention_days < 0 || runtimeConfig.request_retention_days > 3650) {
    appStore.showError(t('admin.ops.systemLogs.retentionDaysInvalid'))
    return
  }
  runtimeSaving.value = true
  try {
    const saved = await opsAPI.updateRuntimeLogConfig({ ...runtimeConfig })
    runtimeConfig.level = saved.level
    runtimeConfig.persist_access_logs = saved.persist_access_logs
    runtimeConfig.enable_sampling = saved.enable_sampling
    runtimeConfig.sampling_initial = saved.sampling_initial
    runtimeConfig.sampling_thereafter = saved.sampling_thereafter
    runtimeConfig.caller = saved.caller
    runtimeConfig.stacktrace_level = saved.stacktrace_level
    runtimeConfig.retention_days = saved.retention_days
    runtimeConfig.request_retention_days = saved.request_retention_days ?? 90
    appStore.showSuccess(t('admin.ops.systemLogs.runtimeConfigActive'))
  } catch (err: any) {
    console.error('[OpsSystemLogTable] Failed to save runtime log config', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.systemLogs.runtimeConfigSaveFailed'))
  } finally {
    runtimeSaving.value = false
  }
}

const resetRuntimeConfig = async () => {
  const ok = window.confirm(t('admin.ops.systemLogs.resetRuntimeConfigConfirm'))
  if (!ok) return

  runtimeSaving.value = true
  try {
    const saved = await opsAPI.resetRuntimeLogConfig()
    runtimeConfig.level = saved.level
    runtimeConfig.persist_access_logs = saved.persist_access_logs
    runtimeConfig.enable_sampling = saved.enable_sampling
    runtimeConfig.sampling_initial = saved.sampling_initial
    runtimeConfig.sampling_thereafter = saved.sampling_thereafter
    runtimeConfig.caller = saved.caller
    runtimeConfig.stacktrace_level = saved.stacktrace_level
    runtimeConfig.retention_days = saved.retention_days
    runtimeConfig.request_retention_days = saved.request_retention_days ?? 90
    appStore.showSuccess(t('admin.ops.systemLogs.runtimeConfigReset'))
    await fetchHealth()
  } catch (err: any) {
    console.error('[OpsSystemLogTable] Failed to reset runtime log config', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.systemLogs.runtimeConfigResetFailed'))
  } finally {
    runtimeSaving.value = false
  }
}

/** Cleanup deletes exactly the snapshot on screen, so it waits until the drawer's draft has been searched. */
const draftDirty = computed(() => !shown.value || draftKey(filters) !== draftKey(shown.value.draft))
const cleanupReady = computed(() => !loading.value && !draftDirty.value && total.value > 0)
const fullTime = (iso: string) => {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

const cleanupCurrentFilter = async () => {
  const snap = shown.value
  if (!snap || !cleanupReady.value) return
  const ok = window.confirm(t('admin.ops.systemLogs.cleanupConfirmRange', {
    start: fullTime(snap.start),
    end: fullTime(snap.end),
    count: fmtInt(total.value)
  }))
  if (!ok) return
  try {
    const res = await opsAPI.cleanupSystemLogs({ start_time: snap.start, end_time: snap.end, ...snap.conditions })
    appStore.showSuccess(t('admin.ops.systemLogs.cleanupSuccess', { count: res.deleted || 0 }))
    page.value = 1
    await Promise.all([fetchLogs(snapshotOf(snap.draft)), fetchHealth()])
  } catch (err: any) {
    console.error('[OpsSystemLogTable] Failed to cleanup logs', err)
    appStore.showError(
      extractApiErrorMessage(err, t('admin.ops.systemLogs.cleanupFailed'), {
        OPS_SYSTEM_LOG_CLEANUP_FILTER_REQUIRED: t('admin.ops.systemLogs.cleanupFilterRequired')
      })
    )
  }
}

const resetFilters = () => {
  filters.time_range = '1h'
  filters.start_time = ''
  filters.end_time = ''
  filters.host = ''
  filters.level = ''
  filters.component = ''
  filters.request_id = ''
  filters.client_request_id = ''
  filters.user_id = ''
  filters.api_key_id = ''
  filters.account_id = ''
  filters.platform = props.platformFilter || ''
  filters.model = ''
  filters.q = ''
  page.value = 1
  fetchFromDraft()
}

watch(() => props.platformFilter, (v) => {
  if (v && !filters.platform && started.value) {
    filters.platform = v
    page.value = 1
    fetchFromDraft()
  }
})

watch(() => props.refreshToken, () => {
  if (!started.value) return
  refetchApplied()
  fetchHealth()
})

const onPageChange = (next: number) => {
  page.value = next
  refetchPage()
}

const onPageSizeChange = (next: number) => {
  pageSize.value = next
  page.value = 1
  refetchPage()
}

const applyFilters = () => {
  page.value = 1
  fetchFromDraft()
}

const hasData = computed(() => logs.value.length > 0)
const tableBox = ref<HTMLElement | null>(null)
useOpsTableFit(tableBox, [logs, shownColumns])

/* ---------- the redesign's head, drawer and lazy first load ---------- */
const root = ref<HTMLElement | null>(null)
const started = ref(false)
let io: IntersectionObserver | null = null

const drawerOpen = ref(false)
const drawerTab = ref<'filter' | 'config'>('filter')
const drawerTabs = computed(() => [
  { value: 'filter' as const, label: t('admin.ops.board.logs.filters') },
  { value: 'config' as const, label: t('admin.ops.systemLogs.runtimeConfig') }
])
function openDrawer(tab: 'filter' | 'config') {
  drawerTab.value = tab
  drawerOpen.value = true
}
const menuOpen = ref(false)
const menuAnchor = ref<HTMLElement | null>(null)
const menuItems = computed<MenuItem[]>(() => [
  { key: 'filter', label: t('admin.ops.board.logs.filters'), icon: 'filter' },
  { key: 'config', label: t('admin.ops.systemLogs.runtimeConfig'), icon: 'cog' },
  { key: 'health', label: t('admin.ops.systemLogs.refreshHealth'), icon: 'refresh' }
])
function openMenu(e: MouseEvent) {
  menuAnchor.value = e.currentTarget as HTMLElement
  menuOpen.value = true
}
function onMenu(item: MenuItem) {
  if (item.key === 'health') void fetchHealth()
  else openDrawer(item.key as 'filter' | 'config')
}
/** Filters set beyond the keyword and the default hour, counted on the filter button */
const activeFilterCount = computed(() => {
  let n = filters.time_range !== '1h' ? 1 : 0
  for (const k of ['start_time', 'end_time', 'host', 'level', 'component', 'request_id', 'client_request_id', 'user_id', 'api_key_id', 'account_id', 'platform', 'model'] as const) {
    if (String(filters[k] || '').trim()) n++
  }
  return n
})
const rangeText = computed(() => {
  if (!logs.value.length) return '0'
  const a = (page.value - 1) * pageSize.value + 1
  return `${a}–${a + logs.value.length - 1}`
})
function searchNow() {
  applyFilters()
}
function applyAndClose() {
  applyFilters()
  drawerOpen.value = false
}

async function start() {
  if (started.value) return
  started.value = true
  io?.disconnect()
  io = null
  if (props.platformFilter) filters.platform = props.platformFilter
  await Promise.all([fetchFromDraft(), fetchHealth(), loadRuntimeConfig()])
}

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined' || !root.value) {
    void start()
    return
  }
  io = new IntersectionObserver((ents) => {
    if (ents.some((e) => e.isIntersecting)) void start()
  }, { rootMargin: '160px 0px' })
  io.observe(root.value)
})
onBeforeUnmount(() => io?.disconnect())
</script>
