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
        <template #cell-model="{ row }">
          <span v-if="row.model" class="text-sm font-medium text-gray-900 dark:text-fg-primary">{{ row.model }}</span>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
        </template>

        <template #cell-key_name="{ row }">
          <!-- At most 240px (the frozen first column on tablets and phones): the name written whole, wrapping. -->
          <div class="table-identity-box cell2 whitespace-normal max-lg:max-w-[240px]" data-testid="error-key-cell">
            <span class="cell2__main wrap-anywhere">{{ row.key_name || '-' }}</span>
            <span v-if="row.key_deleted" class="cell2__sub uu-warn">{{ t('usage.errors.keyDeleted') }}</span>
          </div>
        </template>

        <!-- Round 14 (the owner: "the error requests page is badly out of line"): a table cell is nowrap (DataTable), so every
             capped block below says it wraps — the message ran 850–2000px past its 320px cap, over the time column. -->
        <template #cell-endpoint="{ row }">
          <div class="max-w-[320px] whitespace-normal text-xs">
            <div class="wrap-anywhere text-gray-700 dark:text-gray-300">
              <span class="font-medium text-gray-500 dark:text-gray-400">{{ t('usage.inbound') }}:</span>
              <span class="ml-1">{{ row.inbound_endpoint?.trim() || '-' }}</span>
            </div>
          </div>
        </template>

        <template #cell-status="{ row }">
          <span class="status" :data-tone="statusTone(row.status_code)" data-testid="error-status"><i class="status__dot"></i><span class="num">{{ row.status_code || '-' }}</span></span>
        </template>

        <!-- Round 14: the kind of error as a capsule in its colour (utils/categoryTone.ts errorCategory), as the usage list's
             request type and billing mode beside it. -->
        <template #cell-category="{ row }">
          <span class="cat-tag" :data-cat="categoryCat('errorCategory', row.category)" data-testid="error-category">{{ t('usage.errors.categories.' + row.category) }}</span>
        </template>

        <!-- The message, the row's main text: whole (never cut), wrapping inside 280–440px. -->
        <template #cell-message="{ row }">
          <span v-if="row.message" class="ue-msg block min-w-[280px] max-w-[440px] whitespace-normal wrap-anywhere text-sm" data-testid="error-message">{{ row.message }}</span>
          <span v-else class="tx-empty text-sm">-</span>
        </template>

        <!-- The group as the usage list writes it: a capsule in its platform's colour with the platform's mark. -->
        <template #cell-group="{ row }">
          <GroupBadge v-if="row.group_name" :name="row.group_name" :platform="groupPlatform(row.platform)" :show-rate="false" data-testid="error-group" />
          <span v-else class="tx-empty text-sm">-</span>
        </template>

        <template #cell-type="{ row }">
          <span v-if="requestTypeBadge(row)" class="cat-tag" :data-cat="requestTypeBadge(row)!.cat" data-testid="error-type">{{ requestTypeBadge(row)!.label }}</span>
          <span v-else class="tx-empty text-sm">-</span>
        </template>

        <!-- The platform: its mark and name in the platform's own ink (the group capsule beside it carries the wash). -->
        <template #cell-platform="{ row }">
          <span v-if="row.platform" class="ue-pf inline-flex items-center gap-1.5 text-sm" :data-pf="row.platform" data-testid="error-platform"><PlatformIcon :platform="groupPlatform(row.platform)!" size="xs" />{{ platformLabel(row.platform) }}</span>
          <span v-else class="tx-empty text-sm">-</span>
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

        <template #cell-created_at="{ row }">
          <span class="num text-sm text-gray-600 dark:text-gray-400">{{ formatDateTime(row.created_at) }}</span>
        </template>

        <template #cell-user_agent="{ row }">
          <span v-if="row.user_agent" class="block max-w-[320px] whitespace-normal wrap-anywhere text-sm text-gray-600 dark:text-gray-400">{{ row.user_agent }}</span>
          <span v-else class="text-sm text-gray-400 dark:text-gray-500">-</span>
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
import { formatDateTime } from '@/utils/format'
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

// 列序对齐用户端用量明细:Key → 模型 → 端点 → IP → 分组 → 类型 → 平台 → 分类
// → 结果(状态→消息)→ 时间 → UA(用量明细 UA 同在时间之后的尾部)
const allColumns = computed<Column[]>(() => [
  { key: 'key_name', label: t('usage.errors.keyName') },
  { key: 'model', label: t('usage.errors.model'), sortable: true },
  { key: 'endpoint', label: t('usage.errors.endpoint') },
  { key: 'client_ip', label: 'IP' },
  { key: 'group', label: t('admin.usage.group') },
  { key: 'type', label: t('usage.type') },
  { key: 'platform', label: t('usage.errors.platform') },
  { key: 'category', label: t('usage.errors.category') },
  { key: 'status', label: t('usage.errors.status'), sortable: true },
  { key: 'message', label: t('usage.errors.message') },
  { key: 'created_at', label: t('usage.errors.time'), sortable: true },
  { key: 'user_agent', label: t('usage.userAgent') },
])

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
