<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden" :class="flat ? '' : 'card'">
      <IpGeoBatchToolbar :ips="rows.map((r) => r.client_ip)" @failed="emit('ipGeoBatchFailed')" />

      <DataTable
        :columns="columns"
        :data="rows"
        :loading="loading"
        clickable-rows
        server-side-sort
        :sort="pageSort"
        :scroll-label="scrollLabel"
        default-sort-key="created_at"
        default-sort-order="desc"
        @sort="onSort"
        @rowClick="(row) => emit('openErrorDetail', row.id)"
      >
        <template #cell-created_at="{ row }">
          <span
            class="text-sm text-gray-600 dark:text-gray-400"
            :title="row.request_id || row.client_request_id"
          >{{ formatDateTime(row.created_at) }}</span>
        </template>

        <template #cell-type="{ row }">
          <span class="hue-tag" :class="typeHue(row)">{{ typeLabel(row) }}</span>
        </template>

        <template #cell-endpoint="{ row }">
          <div class="max-w-[320px] space-y-1 text-xs">
            <div class="wrap-anywhere text-gray-700 dark:text-gray-300">
              <span class="font-medium text-gray-500 dark:text-gray-400">{{ t('usage.inbound') }}:</span>
              <span class="ml-1">{{ row.inbound_endpoint?.trim() || '-' }}</span>
            </div>
            <div v-if="row.upstream_endpoint" class="wrap-anywhere text-gray-700 dark:text-gray-300">
              <span class="font-medium text-gray-500 dark:text-gray-400">{{ t('usage.upstream') }}:</span>
              <span class="ml-1">{{ row.upstream_endpoint?.trim() || '-' }}</span>
            </div>
          </div>
        </template>

        <template #cell-platform="{ row }">
          <span v-if="row.platform" class="hue-tag" :data-pf="row.platform">{{ platformLabel(row.platform) }}</span>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
        </template>

        <template #cell-model="{ row }">
          <div v-if="hasModelMapping(row)" class="space-y-0.5 text-xs">
            <div class="wrap-anywhere font-medium text-gray-900 dark:text-fg-primary">{{ row.requested_model }}</div>
            <div class="wrap-anywhere text-gray-500 dark:text-gray-400"><span class="mr-0.5">↳</span>{{ row.upstream_model }}</div>
          </div>
          <span v-else-if="displayModel(row)" class="text-sm font-medium text-gray-900 dark:text-fg-primary">{{ displayModel(row) }}</span>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
        </template>

        <template #cell-group="{ row }">
          <span
            v-if="row.group_id"
            class="oel-tag capsule text-xs"
            :data-pf="row.platform || undefined"
            :title="t('admin.ops.errorLog.id') + ' ' + row.group_id"
          >
            {{ row.group_name || '#' + row.group_id }}
          </span>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
        </template>

        <template #cell-user="{ row }">
          <!-- At most 240px (it is the frozen first column on tablets and phones): a long email wraps, breaking anywhere
               rather than being cut; a click on it still opens the balance history. -->
          <div v-if="row.user_id" class="table-identity-box flex max-lg:max-w-[240px] items-center text-sm" data-testid="error-user-cell">
            <button
              v-if="userClickable && row.user_email"
              type="button"
              class="relative min-w-0 text-left font-medium text-primary-600 transition-colors before:absolute before:inset-x-0 before:-inset-y-3 before:content-[''] hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300"
              :title="`${row.user_email}\n${t('admin.usage.clickToViewBalance')}`"
              @click.stop="emit('userClick', row.user_id, row.user_email)"
            >
              <span class="block whitespace-normal wrap-anywhere underline decoration-dashed underline-offset-2">{{ row.user_email }}</span>
            </button>
            <span v-else class="min-w-0 whitespace-normal wrap-anywhere font-medium text-gray-900 dark:text-fg-primary">{{ row.user_email || '-' }}</span>
            <span class="ml-1 flex-none text-gray-500 dark:text-gray-400">#{{ row.user_id }}</span>
          </div>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
        </template>

        <template #cell-api_key="{ row }">
          <div v-if="row.api_key_id || row.api_key_name" class="text-sm">
            <span class="text-gray-900 dark:text-fg-primary">{{ row.api_key_name || '#' + row.api_key_id }}</span>
            <span v-if="row.api_key_deleted" class="oel-err ml-1 text-xs">{{ t('admin.ops.errorLog.keyDeletedBadge') }}</span>
          </div>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
        </template>

        <template #cell-account="{ row }">
          <span
            v-if="row.account_id"
            class="text-sm text-gray-900 dark:text-fg-primary"
            :title="t('admin.ops.errorLog.accountId') + ' ' + row.account_id"
          >{{ row.account_name || '#' + row.account_id }}</span>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
        </template>

        <!-- Round 14: the kind of error in its colour (utils/categoryTone.ts errorCategory), as on the user's error list -->
        <template #cell-category="{ row }">
          <span class="cat-tag" :data-cat="categoryCat('errorCategory', mapErrorCategory(row.phase, row.type))" data-testid="ops-error-category">
            {{ t('usage.errors.categories.' + mapErrorCategory(row.phase, row.type)) }}
          </span>
        </template>

        <template #cell-status="{ row }">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span v-if="row.severity" class="hue-tag" :class="severityHue(row.severity)">{{ row.severity }}</span>
            <span class="oel-code text-xs">{{ row.status_code }}</span>
            <span v-if="row.request_type != null && row.request_type > 0" class="oel-tag capsule text-xs" :data-cat="requestTypeCat(row.request_type)">{{ formatRequestType(row.request_type) }}</span>
          </div>
        </template>

        <template #cell-message="{ row }">
          <span
            v-if="row.message"
            class="block max-w-[280px] whitespace-normal break-words text-sm text-gray-600 dark:text-gray-400"
          >{{ formatSmartMessage(row.message) || '-' }}</span>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
        </template>

        <template #cell-user_agent="{ row }">
          <span
            v-if="row.user_agent"
            class="block max-w-[320px] whitespace-normal wrap-anywhere text-sm text-gray-600 dark:text-gray-400"
          >{{ row.user_agent }}</span>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
        </template>

        <template #cell-client_ip="{ row }">
          <div @click.stop>
            <div v-if="row.client_ip">
              <span class="text-sm font-mono text-gray-600 dark:text-gray-400">{{ row.client_ip }}</span>
              <IpGeoCell :ip="row.client_ip" />
            </div>
            <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
          </div>
        </template>

        <!-- The details column is 44px at every width: its header the buttons' icon, named by aria-label. -->
        <template #header-actions>
          <span role="img" class="inline-flex w-full justify-center text-gray-400 dark:text-gray-500" :aria-label="t('admin.ops.errorLog.details')" data-testid="error-detail-header">
            <Icon name="document" size="sm" aria-hidden="true" />
          </span>
        </template>
        <template #cell-actions="{ row }">
          <!-- A 40px button; in the table its block's negative margins give back 20px, so the row keeps its height. -->
          <div class="-my-2.5 flex justify-center">
            <button
              type="button"
              class="inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:hover:bg-dark-600 dark:hover:text-primary-400"
              :title="t('admin.ops.errorLog.details')"
              :aria-label="t('usage.errors.detail.open', { time: formatDateTime(row.created_at) })"
              aria-haspopup="dialog"
              data-testid="error-detail-open"
              @click.stop="emit('openErrorDetail', row.id)"
            >
              <Icon name="document" size="sm" />
            </button>
          </div>
        </template>

        <template #empty><EmptyState :message="t('admin.ops.errorLog.noErrors')" /></template>
      </DataTable>
    </div>

    <div class="flex-shrink-0">
      <Pagination
        v-if="total > 0"
        :total="total"
        :page="page"
        :page-size="pageSize"
        :max-page-size="maxPageSize"
        @update:page="emit('update:page', $event)"
        @update:pageSize="emit('update:pageSize', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DataTable from '@/components/common/DataTable.vue'
import Icon from '@/components/icons/Icon.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import Pagination from '@/components/common/Pagination.vue'
import IpGeoCell from '@/components/common/IpGeoCell.vue'
import IpGeoBatchToolbar from '@/components/common/IpGeoBatchToolbar.vue'
import type { OpsErrorLog } from '@/api/admin/ops'
import type { Column } from '@/components/common/types'
import { formatDateTime } from '../utils/opsFormatters'
import { mapErrorCategory } from '@/utils/errorCategory'
import { categoryCat } from '@/utils/categoryTone'
import { platformLabel } from '@/utils/platformColors'
import { mapErrorSortKey } from '@/utils/errorBadges'

const { t } = useI18n()

// 列序对齐管理端用量明细:身份(用户→Key→账号)→ 请求形态(平台→模型→端点→分组→类型)
// → 结果(状态→消息)→ 时间→UA→IP→操作
const allColumns = computed<Column[]>(() => [
  { key: 'user', label: t('admin.ops.errorLog.user') },
  { key: 'api_key', label: t('admin.ops.errorLog.apiKey') },
  { key: 'account', label: t('admin.ops.errorLog.account') },
  { key: 'platform', label: t('admin.ops.errorLog.platform') },
  { key: 'model', label: t('admin.ops.errorLog.model'), sortable: true },
  { key: 'endpoint', label: t('admin.ops.errorLog.endpoint') },
  { key: 'group', label: t('admin.ops.errorLog.group') },
  { key: 'type', label: t('admin.ops.errorLog.type') },
  { key: 'category', label: t('usage.errors.category') },
  { key: 'status', label: t('admin.ops.errorLog.status'), sortable: true },
  { key: 'message', label: t('admin.ops.errorLog.message'), flex: true },
  { key: 'created_at', label: t('admin.ops.errorLog.time'), sortable: true },
  { key: 'user_agent', label: t('usage.userAgent') },
  { key: 'client_ip', label: t('admin.ops.errorLog.ip') },
  { key: 'actions', label: t('admin.ops.errorLog.details'), class: 'w-11 min-w-11 !px-0 text-center' },
])

// 传入 visibleColumnKeys 时按其过滤(列设置);未传则全量(Ops 弹窗等使用方)
const columns = computed<Column[]>(() => {
  const visibleColumns = props.visibleColumnKeys
    ? allColumns.value.filter((c) => props.visibleColumnKeys!.includes(c.key))
    : allColumns.value
  if (!props.summaryFirst) return visibleColumns

  return [
    ...visibleColumns.filter((c) => c.key === 'created_at'),
    ...visibleColumns.filter((c) => c.key === 'message'),
    ...visibleColumns.filter((c) => c.key !== 'created_at' && c.key !== 'message'),
  ]
})

function isUpstreamRow(log: OpsErrorLog): boolean {
  const phase = String(log.phase || '').toLowerCase()
  const owner = String(log.error_owner || '').toLowerCase()
  return phase === 'upstream' && owner === 'provider'
}

function hasModelMapping(log: OpsErrorLog): boolean {
  const requested = String(log.requested_model || '').trim()
  const upstream = String(log.upstream_model || '').trim()
  return !!requested && !!upstream && requested !== upstream
}

function displayModel(log: OpsErrorLog): string {
  const upstream = String(log.upstream_model || '').trim()
  if (upstream) return upstream
  const requested = String(log.requested_model || '').trim()
  if (requested) return requested
  return String(log.model || '').trim()
}

/** A request type in the usage records' colour (utils/categoryTone.ts): sync neutral, stream sky, websocket violet. */
const REQUEST_TYPE_KEYS: Record<number, string> = { 1: 'sync', 2: 'stream', 3: 'ws_v2' }
function requestTypeCat(type: number | null | undefined) {
  return categoryCat('requestType', type == null ? '' : REQUEST_TYPE_KEYS[type] ?? '')
}

function formatRequestType(type: number | null | undefined): string {
  switch (type) {
    case 1: return t('admin.ops.errorLog.requestTypeSync')
    case 2: return t('admin.ops.errorLog.requestTypeStream')
    case 3: return t('admin.ops.errorLog.requestTypeWs')
    default: return ''
  }
}

/** The level as a status dot: P0 and P1 want a person now (error), P2 the amber of a state that heals, P3 news. */
/** A level's hue, as before the redesign: P0 red, P1 orange, P2 amber, P3 sky. */
function severityHue(severity: string): string {
  return { P0: 'hue-tag--red', P1: 'hue-tag--orange', P2: 'hue-tag--amber' }[severity] ?? 'hue-tag--sky'
}

/**
 * A type: the phase the error happened in, with its owner where that narrows it (as before the redesign). Round 14 (the
 * owner: "some capsules are coloured, some still are not"): a phase whose owner is not the usual one (a request error
 * owned by the platform, a routing error owned by the client …) used to fall through to its raw English name in a grey
 * tag; it now reads as its phase, in the phase's colour. Upstream red, request yellow, auth blue, account auth orange,
 * routing purple, internal violet; only a phase the console does not know stays neutral.
 */
const PHASE_TYPE: Record<string, { label: string; hue: string }> = {
  upstream: { label: 'admin.ops.errorLog.typeUpstream', hue: 'hue-tag--red' },
  request: { label: 'admin.ops.errorLog.typeRequest', hue: 'hue-tag--amber' },
  auth: { label: 'admin.ops.errorLog.typeAuth', hue: 'hue-tag--blue' },
  account_auth: { label: 'admin.ops.errorLog.typeAccountAuth', hue: 'hue-tag--orange' },
  routing: { label: 'admin.ops.errorLog.typeRouting', hue: 'hue-tag--purple' },
  internal: { label: 'admin.ops.errorLog.typeInternal', hue: 'hue-tag--violet' }
}

function typeHue(log: OpsErrorLog): string {
  const phase = String(log.phase || '').toLowerCase()
  const owner = String(log.error_owner || '').toLowerCase()
  if (isUpstreamRow(log)) return 'hue-tag--red'
  if (phase === 'request' && owner === 'client') return 'hue-tag--amber'
  if (phase === 'auth' && owner === 'client') return 'hue-tag--blue'
  if (phase === 'account_auth') return 'hue-tag--orange'
  if (phase === 'routing' && owner === 'platform') return 'hue-tag--purple'
  return PHASE_TYPE[phase]?.hue ?? ''
}

function typeLabel(log: OpsErrorLog): string {
  const phase = String(log.phase || '').toLowerCase()
  const owner = String(log.error_owner || '').toLowerCase()

  if (isUpstreamRow(log)) {
    return t('admin.ops.errorLog.typeUpstream')
  }
  if (phase === 'request' && owner === 'client') {
    return t('admin.ops.errorLog.typeRequest')
  }
  if (phase === 'auth' && owner === 'client') {
    return t('admin.ops.errorLog.typeAuth')
  }
  if (phase === 'account_auth') {
    return t('admin.ops.errorLog.typeAccountAuth')
  }
  if (phase === 'routing' && owner === 'platform') {
    return t('admin.ops.errorLog.typeRouting')
  }
  if (phase === 'internal' && owner === 'platform') {
    return t('admin.ops.errorLog.typeInternal')
  }

  if (PHASE_TYPE[phase]) return t(PHASE_TYPE[phase].label)
  const fallback = phase || owner || t('common.unknown')
  return fallback
}

interface Props {
  rows: OpsErrorLog[]
  total: number
  loading: boolean
  page: number
  pageSize: number
  /** The list API's page-size cap, for the pager (review 11, G3 #1). */
  maxPageSize?: number
  /** 用户邮箱可点击(emit userClick),仅在有弹窗承接的使用方开启 */
  userClickable?: boolean
  /** 列设置:仅显示这些 key 的列;不传则全量 */
  visibleColumnKeys?: string[]
  /** 运维弹窗优先展示时间和响应内容 */
  summaryFirst?: boolean
  /** 嵌入统一卡片内使用：去掉自身卡片外观 */
  flat?: boolean
  /** The page's sort as it requests it (API keys): the headers follow it, also while its column is hidden. */
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
  /** Names the table's scroll area. */
  scrollLabel?: string
}

interface Emits {
  (e: 'openErrorDetail', id: number): void
  (e: 'update:page', value: number): void
  (e: 'update:pageSize', value: number): void
  (e: 'ipGeoBatchFailed'): void
  (e: 'sort', sortBy: string, sortOrder: 'asc' | 'desc'): void
  (e: 'userClick', userId: number, email?: string): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

/**
 * The page's sort for the headers (the API's status_code is the status column). A page that gives none (the ops modal)
 * leaves the sort to the table, time newest first.
 */
const pageSort = computed(() =>
  props.sortBy ? { key: props.sortBy === 'status_code' ? 'status' : props.sortBy, order: props.sortOrder ?? 'desc' } : undefined
)

function onSort(key: string, order: 'asc' | 'desc') {
  emit('sort', mapErrorSortKey(key), order)
}


function formatSmartMessage(msg: string): string {
  if (!msg) return ''

  if (msg.startsWith('{') || msg.startsWith('[')) {
    try {
      const obj = JSON.parse(msg)
      if (obj?.error?.message) return String(obj.error.message)
      if (obj?.message) return String(obj.message)
      if (obj?.detail) return String(obj.detail)
      if (typeof obj === 'object') return JSON.stringify(obj)
    } catch {
      // ignore parse error
    }
  }

  if (msg.includes('context deadline exceeded')) return t('admin.ops.errorLog.commonErrors.contextDeadlineExceeded')
  if (msg.includes('connection refused')) return t('admin.ops.errorLog.commonErrors.connectionRefused')
  if (msg.toLowerCase().includes('rate limit')) return t('admin.ops.errorLog.commonErrors.rateLimit')

  // Written whole: the cell wraps (no ellipsis on this page)
  return msg
}
</script>

<style scoped>
/* Round 9: the type, the level and the platform are tags in their own hue again (.hue-tag, styles/status.css); a group
   and a request kind stay neutral tags (the pressed fill, the secondary ink); a deleted key is a word in the error ink.
   12px, as the usage table wants. */
/* A group (in its platform's colour) or a request type (in its category colour): a capsule (styles/capsule.css) */
.oel-tag {
  min-height: 0;
  padding: 1px 6px;
  border-radius: var(--r-ctl);
  font-size: var(--fs-micro);
  font-weight: var(--fw-regular, 400);
}
.oel-code {
  color: var(--ink-1);
  font-variant-numeric: tabular-nums;
}
.oel-err {
  color: var(--err-ink);
}
</style>
