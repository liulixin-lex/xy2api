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
      <button type="button" class="icon-btn" :aria-label="t('admin.ops.board.more')" :title="t('admin.ops.board.more')" aria-haspopup="menu" data-od-id="ops-system-logs-more" @click="openMenu">
        <Icon name="more" size="sm" />
      </button>
    </header>
    <p v-if="health.last_error" class="ops-empty ops-empty--err">{{ t('admin.ops.systemLogs.latestWriteError') }} {{ health.last_error }}</p>

    <div class="ops-logs__tbl" :class="{ 'is-in': started }">
      <div v-if="!started || (loading && !hasData)" class="ops-logs__ph" aria-hidden="true"><i v-for="n in 7" :key="n"></i></div>
      <p v-else-if="!hasData" class="ops-empty">{{ t('admin.ops.systemLogs.empty') }}</p>
      <div v-else class="ops-tbl-wrap">
        <table class="ops-tbl ops-logs__table">
          <thead>
            <tr>
              <th scope="col" data-col="t">{{ t('admin.ops.systemLogs.time') }}</th>
              <th scope="col" data-col="lv">{{ t('admin.ops.systemLogs.level') }}</th>
              <th scope="col" data-col="comp">{{ t('admin.ops.systemLogs.component') }}</th>
              <th scope="col" data-col="host">{{ t('admin.ops.systemLogs.host') }}</th>
              <th scope="col" data-col="msg">{{ t('admin.ops.systemLogs.logDetails') }}</th>
            </tr>
          </thead>
          <tbody :class="{ 'is-loading': loading }">
            <tr v-for="row in logs" :key="row.id">
              <td data-col="t" class="num">{{ formatTime(row.created_at) }}</td>
              <td data-col="lv"><span class="status" :data-tone="levelTone(row.level)"><i class="status__dot"></i><span>{{ row.level }}</span></span></td>
              <td data-col="comp" class="ops-mono">{{ row.component || '-' }}</td>
              <td data-col="host" class="ops-mono ops-dim">{{ row.host || '-' }}</td>
              <td data-col="msg" class="ops-logs__msg">{{ formatSystemLogDetail(row) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <Pagination v-if="hasData" :total="total" :page="page" :page-size="pageSize" @update:page="onPageChange" @update:page-size="onPageSizeChange" />
    </div>

    <UiMenu v-model:open="menuOpen" :anchor="menuAnchor" :items="menuItems" :aria-label="t('admin.ops.board.more')" @select="onMenu" />

    <UiDrawer v-model:open="drawerOpen" :title="t('admin.ops.systemLogs.title')" :width="600">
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
            <UiButton v-if="superOnly" variant="danger" :label="t('admin.ops.systemLogs.cleanCurrentFilters')" data-od-id="ops-system-logs-cleanup" @click="cleanupCurrentFilter" />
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
 * System logs (prototype pages/ops.js §logs + the old log table): time, level, component, host and the whole message
 * line (access fields and ids appended, wrapping, never cut). The head keeps the keyword search and the log sink's
 * health (queue, written, dropped, failed); the drawer holds the other filters with cleanup by filter, and the
 * runtime log configuration (save and reset for super admins only, as before). The first page loads when the table
 * nears the viewport.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import LogRetentionSelect from './LogRetentionSelect.vue'
import { opsAPI, type OpsRuntimeLogConfig, type OpsSystemLog, type OpsSystemLogSinkHealth } from '@/api/admin/ops'
import Pagination from '@/components/common/Pagination.vue'
import Select from '@/components/common/Select.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import Icon from '@/components/icons/Icon.vue'
import type { MenuItem } from '@/components/ui/types'
import { fmtInt } from '../utils/opsBoard'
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

  // 用空格拼接，交给 CSS 自动换行，尽量“填满再换行”。
  return parts.join('  ')
}

const toRFC3339 = (value: string) => {
  if (!value) return undefined
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toISOString()
}

const buildQuery = () => {
  const query: Record<string, any> = {
    page: page.value,
    page_size: pageSize.value,
    time_range: filters.time_range
  }

  if (filters.time_range === '30d') {
    query.time_range = '30d'
  }
  if (filters.start_time) query.start_time = toRFC3339(filters.start_time)
  if (filters.end_time) query.end_time = toRFC3339(filters.end_time)
  if (filters.host.trim()) query.host = filters.host.trim()
  if (filters.level.trim()) query.level = filters.level.trim()
  if (filters.component.trim()) query.component = filters.component.trim()
  if (filters.request_id.trim()) query.request_id = filters.request_id.trim()
  if (filters.client_request_id.trim()) query.client_request_id = filters.client_request_id.trim()
  if (filters.user_id.trim()) {
    const v = Number.parseInt(filters.user_id.trim(), 10)
    if (Number.isFinite(v) && v > 0) query.user_id = v
  }
  if (filters.api_key_id.trim()) {
    const v = Number.parseInt(filters.api_key_id.trim(), 10)
    if (Number.isFinite(v) && v > 0) query.api_key_id = v
  }
  if (filters.account_id.trim()) {
    const v = Number.parseInt(filters.account_id.trim(), 10)
    if (Number.isFinite(v) && v > 0) query.account_id = v
  }
  if (filters.platform.trim()) query.platform = filters.platform.trim()
  if (filters.model.trim()) query.model = filters.model.trim()
  if (filters.q.trim()) query.q = filters.q.trim()
  return query
}

const fetchLogs = async () => {
  loading.value = true
  try {
    const res = await opsAPI.listSystemLogs(buildQuery())
    logs.value = res.items || []
    total.value = res.total || 0
  } catch (err: any) {
    console.error('[OpsSystemLogTable] Failed to fetch logs', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.systemLogs.loadFailed'))
  } finally {
    loading.value = false
  }
}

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

const cleanupCurrentFilter = async () => {
  const ok = window.confirm(t('admin.ops.systemLogs.cleanupConfirm'))
  if (!ok) return
  try {
    const payload = {
      start_time: toRFC3339(filters.start_time),
      end_time: toRFC3339(filters.end_time),
      host: filters.host.trim() || undefined,
      level: filters.level.trim() || undefined,
      component: filters.component.trim() || undefined,
      request_id: filters.request_id.trim() || undefined,
      client_request_id: filters.client_request_id.trim() || undefined,
      user_id: filters.user_id.trim() ? Number.parseInt(filters.user_id.trim(), 10) : undefined,
      api_key_id: filters.api_key_id.trim() ? Number.parseInt(filters.api_key_id.trim(), 10) : undefined,
      account_id: filters.account_id.trim() ? Number.parseInt(filters.account_id.trim(), 10) : undefined,
      platform: filters.platform.trim() || undefined,
      model: filters.model.trim() || undefined,
      q: filters.q.trim() || undefined
    }
    const res = await opsAPI.cleanupSystemLogs(payload)
    appStore.showSuccess(t('admin.ops.systemLogs.cleanupSuccess', { count: res.deleted || 0 }))
    page.value = 1
    await Promise.all([fetchLogs(), fetchHealth()])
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
  fetchLogs()
}

watch(() => props.platformFilter, (v) => {
  if (v && !filters.platform && started.value) {
    filters.platform = v
    page.value = 1
    fetchLogs()
  }
})

watch(() => props.refreshToken, () => {
  if (!started.value) return
  fetchLogs()
  fetchHealth()
})

const onPageChange = (next: number) => {
  page.value = next
  fetchLogs()
}

const onPageSizeChange = (next: number) => {
  pageSize.value = next
  page.value = 1
  fetchLogs()
}

const applyFilters = () => {
  page.value = 1
  fetchLogs()
}

const hasData = computed(() => logs.value.length > 0)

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
  await Promise.all([fetchLogs(), fetchHealth(), loadRuntimeConfig()])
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
