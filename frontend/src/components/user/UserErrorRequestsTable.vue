<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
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
        @rowClick="(row) => openDetail(row.id)"
      >
        <!-- Round 18 (G1/G4): the model whole, breaking only after "-", "_" or "." inside its column's cap. -->
        <template #cell-model="{ row }">
          <BreakText v-if="row.model" :text="row.model" kind="slug" class="ue-ink-1 text-sm font-medium" data-testid="error-model" />
          <CellEmpty v-else />
        </template>

        <!-- The key's name (a name its owner wrote) inside 150px, breaking at a space, after a "-" or before a bracket —
             never inside a word or brackets (R18 fix: 「测试 key（临时，周五删除）」 spilled out of the phone's frozen cell
             as one slug piece); a deleted key with a small mark after it. -->
        <template #cell-key_name="{ row }">
          <span v-if="row.key_name" class="text-sm" data-testid="error-key-cell">
            <BreakText :text="row.key_name" kind="name" class="ue-ink-1" />
            <span v-if="row.key_deleted" class="ue-mark" data-testid="error-key-deleted">{{ t('usage.errors.keyDeleted') }}</span>
          </span>
          <CellEmpty v-else />
        </template>

        <!-- The inbound path alone (no "入站:" label), breaking only after "/" or ":" inside 170px (as the usage list). -->
        <template #cell-endpoint="{ row }">
          <BreakText v-if="row.inbound_endpoint?.trim()" :text="row.inbound_endpoint.trim()" kind="path" class="ue-ink-2 text-xs" data-testid="error-endpoint" />
          <CellEmpty v-else />
        </template>

        <template #cell-status="{ row }">
          <span class="status" :data-tone="statusTone(row.status_code)" data-testid="error-status"><i class="status__dot"></i><span class="num">{{ row.status_code || '-' }}</span></span>
        </template>

        <!-- Round 14: the kind of error as a capsule in its colour (utils/categoryTone.ts errorCategory), as the usage list's
             request type and billing mode beside it. -->
        <template #cell-category="{ row }">
          <span class="cat-tag" :data-cat="categoryCat('errorCategory', row.category)" data-testid="error-category">{{ t('usage.errors.categories.' + row.category) }}</span>
        </template>

        <!-- The message whole: a short one as wide as it is, a long one wrapping at its spaces inside the column's 360px
             (round 18: no 280px minimum; the detail dialog has it with everything else). -->
        <template #cell-message="{ row }">
          <template v-if="row.message">
            <BreakText v-if="fitsLines(row.message, USER_ERROR_MESSAGE_WRAP)" :text="row.message" kind="plain" class="ue-msg text-sm" data-testid="error-message" />
            <button v-else type="button" class="ue-more" data-testid="error-message-long" @click.stop="openDetail(row.id)">{{ t('admin.usage.cols.longMessage') }}</button>
          </template>
          <CellEmpty v-else />
        </template>

        <!-- The group as the usage list writes it: a capsule in its platform's colour with the platform's mark. -->
        <template #cell-group="{ row }">
          <GroupBadge v-if="row.group_name" :name="row.group_name" :platform="groupPlatform(row.platform)" :show-rate="false" :second-line="false" data-testid="error-group" />
          <CellEmpty v-else />
        </template>

        <template #cell-type="{ row }">
          <span v-if="requestTypeBadge(row)" class="cat-tag" :data-cat="requestTypeBadge(row)!.cat" data-testid="error-type">{{ requestTypeBadge(row)!.label }}</span>
          <CellEmpty v-else />
        </template>

        <!-- The platform: its mark and name in the platform's own ink (the group capsule beside it carries the wash). -->
        <template #cell-platform="{ row }">
          <span v-if="row.platform" class="ue-pf inline-flex items-center gap-1.5 text-sm" :data-pf="row.platform" data-testid="error-platform"><PlatformIcon :platform="groupPlatform(row.platform)!" size="xs" />{{ platformLabel(row.platform) }}</span>
          <CellEmpty v-else />
        </template>

        <!-- The IP and its region: two columns (round 18, G1). The region looks itself up on demand. -->
        <template #cell-client_ip="{ row }">
          <span v-if="row.client_ip" class="ue-ink-3 font-mono text-sm" data-testid="error-ip">{{ row.client_ip }}</span>
          <CellEmpty v-else />
        </template>
        <template #cell-ip_geo="{ row }">
          <div v-if="row.client_ip" @click.stop>
            <IpGeoCell :ip="row.client_ip" class="!mt-0" />
          </div>
          <CellEmpty v-else />
        </template>

        <!-- Round 18 (D10): the time over its date, as the usage list. -->
        <template #cell-created_at="{ row }">
          <span class="ue-time" data-testid="error-time">
            <span>{{ timePart(row.created_at) }}</span>
            <span class="ue-time__d">{{ datePart(row.created_at) }}</span>
          </span>
        </template>

        <template #cell-user_agent="{ row }">
          <BreakText v-if="row.user_agent" :text="row.user_agent" kind="plain" class="ue-ink-3 text-xs" />
          <CellEmpty v-else />
        </template>

        <!-- The details column, frozen on the right, 44px at every width: a row is one tap from its detail without
             scrolling (a click anywhere on the row still opens it). Its header is the buttons' icon, named by aria-label. -->
        <template #header-actions>
          <span role="img" class="inline-flex w-full justify-center text-gray-400 dark:text-gray-500" :aria-label="t('usage.errors.detail.button')" data-testid="error-detail-header">
            <Icon name="document" size="sm" aria-hidden="true" />
          </span>
        </template>
        <template #cell-actions="{ row }">
          <!-- A 40px button in a block whose negative margins give back 20px: the row keeps its height. -->
          <div class="-my-2.5 flex justify-center">
            <button
              type="button"
              class="inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:hover:bg-dark-700 dark:hover:text-primary-400"
              :title="t('usage.errors.detail.button')"
              :aria-label="t('usage.errors.detail.open', { time: formatDateTime(row.created_at) })"
              aria-haspopup="dialog"
              data-testid="error-detail-open"
              @click.stop="openDetail(row.id)"
            >
              <Icon name="document" size="sm" />
            </button>
          </div>
        </template>

        <template #empty><EmptyState :message="t('usage.errors.empty')" /></template>
      </DataTable>
    </div>

    <div class="flex-shrink-0">
      <Pagination
        v-if="total > 0"
        :page="page"
        :page-size="pageSize"
        :total="total"
        :max-page-size="maxPageSize"
        @update:page="$emit('update:page', $event)"
        @update:pageSize="$emit('update:pageSize', $event)"
      />
    </div>

    <UserErrorDetailModal v-model:show="showDetail" :error-id="selectedId" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DataTable from '@/components/common/DataTable.vue'
import Icon from '@/components/icons/Icon.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import Pagination from '@/components/common/Pagination.vue'
import UserErrorDetailModal from '@/components/user/UserErrorDetailModal.vue'
import IpGeoCell from '@/components/common/IpGeoCell.vue'
import IpGeoBatchToolbar from '@/components/common/IpGeoBatchToolbar.vue'
import GroupBadge from '@/components/common/GroupBadge.vue'
import PlatformIcon from '@/components/common/PlatformIcon.vue'
import { platformLabel } from '@/utils/platformColors'
import { categoryCat } from '@/utils/categoryTone'
import BreakText from '@/components/common/BreakText.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import { formatDateTime, formatListDateTime } from '@/utils/format'
import { USER_ERROR_MESSAGE_WRAP, fitsLines, userErrorColumns } from '@/components/admin/usage/usageColumns'
import { mapErrorSortKey, numericRequestTypeKind, requestTypeLabelKey } from '@/utils/errorBadges'
import type { GroupPlatform, UserErrorRequest } from '@/types'
import type { Column } from '@/components/common/types'

const props = defineProps<{
  rows: UserErrorRequest[]
  total: number
  loading: boolean
  page: number
  pageSize: number
  /** The list API's page-size cap, for the pager (review 11, G3 #1). */
  maxPageSize?: number
  /** 列设置:仅显示这些 key 的列;不传则全显(key 须与 allColumns 一致) */
  visibleColumnKeys?: string[]
  /** The page's sort as it requests it (API keys): the headers follow it, also while its column is hidden. */
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
  /** Names the table's scroll area. */
  scrollLabel?: string
}>()

/**
 * The page's sort for the headers (the API's status_code is the status column). A page that gives none (the ops modal)
 * leaves the sort to the table, time newest first.
 */
const pageSort = computed(() =>
  props.sortBy ? { key: props.sortBy === 'status_code' ? 'status' : props.sortBy, order: props.sortOrder ?? 'desc' } : undefined
)

const emit = defineEmits<{
  (e: 'update:page', v: number): void
  (e: 'update:pageSize', v: number): void
  (e: 'ipGeoBatchFailed'): void
  (e: 'sort', sortBy: string, sortOrder: 'asc' | 'desc'): void
}>()

function onSort(key: string, order: 'asc' | 'desc') {
  emit('sort', mapErrorSortKey(key), order)
}

const { t } = useI18n()

// 列序对齐用户端用量明细:Key → 模型 → 端点 → IP → 归属地 → 分组 → 类型 → 平台 → 分类 → 结果(状态→消息)→ 时间 → UA.
// Round 18: one field a column, the definition shared with the page's column settings (usageColumns.ts).
const allColumns = computed<Column[]>(() => userErrorColumns(t))

/** The time of day, then the date (this year's without the year). */
const timePart = (value: string) => formatListDateTime(value).split(' ')[1] ?? ''
const datePart = (value: string) => formatListDateTime(value).split(' ')[0] ?? ''

/** The chosen columns, then the details column (always shown, not in the column settings). */
const columns = computed<Column[]>(() => [
  ...(props.visibleColumnKeys
    ? allColumns.value.filter((c) => props.visibleColumnKeys!.includes(c.key))
    : allColumns.value),
  { key: 'actions', label: t('usage.errors.detail.button'), class: 'w-11 min-w-11 !px-0 text-center' },
])

function requestTypeBadge(row: UserErrorRequest): { label: string; cat: ReturnType<typeof categoryCat> } | null {
  const kind = numericRequestTypeKind(row.request_type, row.stream)
  if (!kind) return null
  return { label: t(requestTypeLabelKey(kind)), cat: categoryCat('requestType', kind) }
}

/** The row's platform as the group capsule and the platform mark take it (none for an empty value). */
const groupPlatform = (platform: string | null | undefined): GroupPlatform | undefined => (platform || undefined) as GroupPlatform | undefined

const showDetail = ref(false)
const selectedId = ref<number | null>(null)

function openDetail(id: number) {
  selectedId.value = id
  showDetail.value = true
}

/** The status code's tone: server errors red, rate limits and other client errors amber. */
const statusTone = (code: number | null | undefined) => (!code ? 'neutral' : code >= 500 ? 'err' : code >= 400 ? 'warn' : 'neutral')
</script>

<style scoped>
.ue-ink-1 { color: var(--ink-1); }
.ue-ink-2 { color: var(--ink-2); }
.ue-ink-3 { color: var(--ink-3); }
.ue-msg { color: var(--ink-2); }
.ue-more {
  all: unset; position: relative; cursor: pointer; color: var(--accent-ink); font-size: var(--fs-small, 13px);
  text-decoration: underline dashed; text-underline-offset: 3px; white-space: nowrap;
}
.ue-more::before { content: ""; position: absolute; inset: -10px -4px; }
.ue-more:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; border-radius: 2px; }
/* A deleted key: a small mark after its name. */
.ue-mark {
  display: inline-block; margin-left: 6px; padding: 0 4px; border-radius: 4px; font-size: 12px; line-height: 18px;
  color: var(--err-ink); background: color-mix(in oklab, var(--err-ink) 12%, transparent); white-space: nowrap;
}
.ue-time { display: inline-flex; flex-direction: column; line-height: 1.25; color: var(--ink-2); font-size: var(--fs-small, 13px); font-variant-numeric: tabular-nums; }
.ue-time__d { color: var(--ink-4); font-size: 12px; }
</style>
