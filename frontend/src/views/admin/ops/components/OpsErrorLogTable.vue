<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden" :class="flat ? '' : 'card'">
      <!-- The region lookup fills the region column (round 18: the IP and its region are two columns). -->
      <IpGeoBatchToolbar :ips="geoShown ? rows.map((r) => r.client_ip) : []" @failed="emit('ipGeoBatchFailed')" />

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
        <!-- Round 18 (D10): the time over its date, as the usage list. -->
        <template #cell-created_at="{ row }">
          <span class="oel-time" :title="row.request_id || row.client_request_id" data-testid="error-time">
            <span>{{ timePart(row.created_at) }}</span>
            <span class="oel-time__d">{{ datePart(row.created_at) }}</span>
          </span>
        </template>

        <template #cell-type="{ row }">
          <span class="hue-tag" :class="typeHue(row)">{{ typeLabel(row) }}</span>
        </template>

        <!-- Round 18 (G1/G4): one path a column, no label, breaking only after "/" or ":" inside 170px. -->
        <template #cell-inbound_endpoint="{ row }">
          <BreakText v-if="row.inbound_endpoint?.trim()" :text="row.inbound_endpoint.trim()" kind="path" class="oel-ink-2 text-xs" data-testid="error-inbound-endpoint" />
          <CellEmpty v-else />
        </template>
        <template #cell-upstream_endpoint="{ row }">
          <BreakText v-if="row.upstream_endpoint?.trim()" :text="row.upstream_endpoint.trim()" kind="path" class="oel-ink-2 text-xs" data-testid="error-upstream-endpoint" />
          <CellEmpty v-else />
        </template>

        <template #cell-platform="{ row }">
          <span v-if="row.platform" class="hue-tag" :data-pf="row.platform">{{ platformLabel(row.platform) }}</span>
          <CellEmpty v-else />
        </template>

        <!-- The model asked for, and (its own column) the model sent upstream. -->
        <template #cell-model="{ row }">
          <BreakText v-if="requestedModel(row)" :text="requestedModel(row)" kind="slug" class="oel-ink-1 text-xs font-medium" data-testid="error-model" />
          <CellEmpty v-else />
        </template>
        <template #cell-upstream_model="{ row }">
          <BreakText v-if="row.upstream_model?.trim()" :text="row.upstream_model.trim()" kind="slug" class="oel-ink-2 text-xs" data-testid="error-upstream-model" />
          <CellEmpty v-else />
        </template>

        <!-- The group as the usage list writes it: one capsule, its platform's mark and name (no rate on an error). -->
        <template #cell-group="{ row }">
          <GroupBadge
            v-if="row.group_id"
            :name="row.group_name || '#' + row.group_id"
            :platform="groupPlatform(row.platform)"
            :show-rate="false"
            :second-line="false"
            :title="t('admin.ops.errorLog.id') + ' ' + row.group_id"
            data-testid="error-group"
          />
          <CellEmpty v-else />
        </template>

        <!-- Round 18 (G1): the e-mail alone (the user id is its own column); wraps before its "@" first inside 180px. -->
        <template #cell-email="{ row }">
          <template v-if="row.user_id && row.user_email">
            <button
              v-if="userClickable"
              type="button"
              class="oel-email"
              :title="`${row.user_email}\n${t('admin.usage.clickToViewBalance')}`"
              data-testid="error-user-cell"
              @click.stop="emit('userClick', row.user_id, row.user_email)"
            ><BreakText :text="row.user_email" kind="email" /></button>
            <BreakText v-else :text="row.user_email" kind="email" class="oel-ink-1 text-sm font-medium" data-testid="error-user-cell" />
          </template>
          <CellEmpty v-else />
        </template>
        <template #cell-user_id="{ row }">
          <span v-if="row.user_id" class="oel-ink-3 text-sm tabular-nums" data-testid="error-user-id">{{ row.user_id }}</span>
          <CellEmpty v-else />
        </template>

        <!-- The key's name (its id once when it has none), a deleted key with a small mark. -->
        <template #cell-api_key="{ row }">
          <span v-if="row.api_key_id || row.api_key_name" class="text-sm" data-testid="error-api-key">
            <BreakText :text="row.api_key_name || '#' + row.api_key_id" kind="slug" class="oel-ink-1" />
            <span v-if="row.api_key_deleted" class="oel-mark">{{ t('admin.ops.errorLog.keyDeletedBadge') }}</span>
          </span>
          <CellEmpty v-else />
        </template>

        <template #cell-account="{ row }">
          <BreakText
            v-if="row.account_id"
            :text="row.account_name || '#' + row.account_id"
            kind="name"
            class="oel-ink-1 text-sm"
            :title="t('admin.ops.errorLog.accountId') + ' ' + row.account_id"
          />
          <CellEmpty v-else />
        </template>

        <!-- Round 14: the kind of error in its colour (utils/categoryTone.ts errorCategory), as on the user's error list -->
        <template #cell-category="{ row }">
          <span class="cat-tag" :data-cat="categoryCat('errorCategory', mapErrorCategory(row.phase, row.type))" data-testid="ops-error-category">
            {{ t('usage.errors.categories.' + mapErrorCategory(row.phase, row.type)) }}
          </span>
        </template>

        <!-- Round 18 (G1): the level, the HTTP code and the request type, a column each (the code right-aligned). -->
        <template #cell-severity="{ row }">
          <span v-if="row.severity" class="hue-tag" :class="severityHue(row.severity)" data-testid="error-severity">{{ row.severity }}</span>
          <CellEmpty v-else />
        </template>
        <template #cell-status="{ row }">
          <span class="oel-code text-sm" data-testid="error-status-code">{{ row.status_code || '—' }}</span>
        </template>
        <template #cell-request_type="{ row }">
          <span v-if="row.request_type != null && row.request_type > 0" class="cat-tag" :data-cat="requestTypeCat(row.request_type)" data-testid="error-request-type">{{ formatRequestType(row.request_type) }}</span>
          <CellEmpty v-else />
        </template>

        <!-- Round 18 (G4/G5): the message whole, wrapping at its spaces inside 280px — as wide as a short one, two lines
             at most. A longer one is read whole in the detail: the cell says so and opens it (no cut, no 6-line row). -->
        <template #cell-message="{ row }">
          <template v-if="row.message">
            <BreakText v-if="messageFits(row)" :text="formatSmartMessage(row.message)" kind="plain" class="oel-msg text-sm" data-testid="error-message" />
            <button v-else type="button" class="oel-more" data-testid="error-message-long" @click.stop="emit('openErrorDetail', row.id)">{{ t('admin.usage.cols.longMessage') }}</button>
          </template>
          <CellEmpty v-else />
        </template>

        <template #cell-user_agent="{ row }">
          <BreakText v-if="row.user_agent" :text="row.user_agent" kind="plain" class="oel-ink-3 text-xs" />
          <CellEmpty v-else />
        </template>

        <!-- The IP and its region: two columns (round 18, G1). -->
        <template #cell-client_ip="{ row }">
          <span v-if="row.client_ip" class="oel-ink-3 font-mono text-sm">{{ row.client_ip }}</span>
          <CellEmpty v-else />
        </template>
        <template #cell-ip_geo="{ row }">
          <div v-if="row.client_ip" @click.stop>
            <IpGeoCell :ip="row.client_ip" class="!mt-0" />
          </div>
          <CellEmpty v-else />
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
import BreakText from '@/components/common/BreakText.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import GroupBadge from '@/components/common/GroupBadge.vue'
import { formatListDateTime } from '@/utils/format'
import { ADMIN_ERROR_DEFAULT_HIDDEN, ADMIN_ERROR_MESSAGE_WRAP, adminErrorColumns, fitsLines } from '@/components/admin/usage/usageColumns'
import type { GroupPlatform } from '@/types'
import type { OpsErrorLog } from '@/api/admin/ops'
import type { Column } from '@/components/common/types'
import { formatDateTime } from '../utils/opsFormatters'
import { mapErrorCategory } from '@/utils/errorCategory'
import { categoryCat } from '@/utils/categoryTone'
import { platformLabel } from '@/utils/platformColors'
import { mapErrorSortKey } from '@/utils/errorBadges'

const { t } = useI18n()

// 列序对齐管理端用量明细:身份(邮箱→用户 ID→Key→账号)→ 请求形态(平台→模型→端点→分组→类型)→ 结果(级别→状态码→请求类型
// →消息)→ 时间→UA→IP→归属地→详情。Round 18: one field a column (usageColumns.ts, shared with the usage page's settings).
const allColumns = computed<Column[]>(() => adminErrorColumns(t))
const DEFAULT_HIDDEN: readonly string[] = ADMIN_ERROR_DEFAULT_HIDDEN

// 传入 visibleColumnKeys 时按其过滤(列设置);未传(Ops 弹窗)则显示默认列,可选列(UA、IP、上游模型…)不显示
const columns = computed<Column[]>(() => {
  const visibleColumns = props.visibleColumnKeys
    ? allColumns.value.filter((c) => props.visibleColumnKeys!.includes(c.key))
    : allColumns.value.filter((c) => !DEFAULT_HIDDEN.includes(c.key))
  if (!props.summaryFirst) return visibleColumns

  return [
    ...visibleColumns.filter((c) => c.key === 'created_at'),
    ...visibleColumns.filter((c) => c.key === 'message'),
    ...visibleColumns.filter((c) => c.key !== 'created_at' && c.key !== 'message'),
  ]
})
/** The region column is shown: the lookup bar above the table offers to fill it. */
const geoShown = computed(() => columns.value.some((c) => c.key === 'ip_geo'))

/** The time of day, then the date (this year's without the year). */
const timePart = (value: string) => formatListDateTime(value).split(' ')[1] ?? ''
const datePart = (value: string) => formatListDateTime(value).split(' ')[0] ?? ''

/** The message reads in two lines of its column (else the cell sends the reader to the detail). */
const messageFits = (log: OpsErrorLog) => fitsLines(formatSmartMessage(log.message), ADMIN_ERROR_MESSAGE_WRAP)

/** The row's platform as the group capsule takes it (none for an empty value). */
const groupPlatform = (platform: string | null | undefined): GroupPlatform | undefined => (platform || undefined) as GroupPlatform | undefined

/** The model the request asked for (older rows carry only `model`). */
function requestedModel(log: OpsErrorLog): string {
  return String(log.requested_model || '').trim() || String(log.model || '').trim()
}

function isUpstreamRow(log: OpsErrorLog): boolean {
  const phase = String(log.phase || '').toLowerCase()
  const owner = String(log.error_owner || '').toLowerCase()
  return phase === 'upstream' && owner === 'provider'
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
.oel-ink-1 { color: var(--ink-1); }
.oel-ink-2 { color: var(--ink-2); }
.oel-ink-3 { color: var(--ink-3); }
/* A deleted key: a small mark after its name. */
.oel-mark {
  display: inline-block;
  margin-left: 6px;
  padding: 0 4px;
  border-radius: 4px;
  font-size: 12px;
  line-height: 18px;
  color: var(--err-ink);
  background: color-mix(in oklab, var(--err-ink) 12%, transparent);
  white-space: nowrap;
}
.oel-email {
  all: unset;
  position: relative;
  cursor: pointer;
  color: var(--accent-ink);
  font-size: var(--fs-small, 13px);
  font-weight: var(--fw-medium);
  text-decoration: underline dashed;
  text-underline-offset: 3px;
}
.oel-email::before { content: ""; position: absolute; inset: -10px 0; }
.oel-email:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; border-radius: 2px; }
.oel-time { display: inline-flex; flex-direction: column; line-height: 1.25; color: var(--ink-2); font-size: var(--fs-small, 13px); font-variant-numeric: tabular-nums; }
.oel-time__d { color: var(--ink-4); font-size: 12px; }
/* The message wraps at its spaces (BreakText); a longer one is a link to the detail. */
.oel-msg { color: var(--ink-2); }
.oel-more {
  all: unset; position: relative; cursor: pointer; color: var(--accent-ink); font-size: var(--fs-small, 13px);
  text-decoration: underline dashed; text-underline-offset: 3px; white-space: nowrap;
}
.oel-more::before { content: ""; position: absolute; inset: -10px -4px; }
.oel-more:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; border-radius: 2px; }
</style>
