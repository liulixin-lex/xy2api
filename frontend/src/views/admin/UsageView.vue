<template>
  <AppLayout>
    <PageBar
      :title="t('nav.usage')"
      :stamp="stamp"
      :auto-refresh="liveOn"
      :refresh-interval="30000"
      :refreshing="usageLoading"
      @update:auto-refresh="setLive"
      @refresh="refreshData"
    >
      <template #scope>
        <InsightRange :model-value="rangeId" :custom="customSpan" :ranges="['today', 'h24', 'd7', 'd30', 'custom']" rolling :max="todayDate" @update:model-value="setRange" @apply-custom="applyCustom" />
      </template>
      <template v-if="desktopView && barChips.length" #filters>
        <UiChip v-for="c in barChips" :key="c.key" :label="c.label" :value="c.text" tone="accent" @remove="removeChip(c.key)" />
      </template>
      <template #actions>
        <UiButton ref="moreBtn" variant="ghost" icon="more" icon-only :label="t('admin.insight.usage.actions.more')" data-testid="usage-more-open" aria-haspopup="menu" @click="moreOpen = !moreOpen" />
        <UiMenu v-model:open="moreOpen" :anchor="moreAnchor" :items="moreItems" @select="onMore" />
      </template>
    </PageBar>

    <UsageInsightPaper
      class="ux--joined"
      :stats="usageStats"
      :stats-phase="usageStatsState"
      :trend="trendData"
      :yesterday="yesterdayTrend"
      :range="rangeId"
      :span="insightSpan"
      :gran="granularity"
      :now="loadedAt"
      :range-text="rangeText"
      :models="insightModels"
      :models-loading="modelStatsLoading"
      :models-failed="modelsFailed[modelDistributionSource]"
      :groups="groupStats"
      :endpoints="insightEndpoints"
      :filters="filters"
      :metric="insightMetric"
      :model-source="modelDistributionSource"
      :endpoint-source="endpointDistributionSource"
      :mode="insightMode"
      :roll="insightRoll"
      :rates="siteRates"
      :rates-phase="siteRatesPhase"
      :trend-failed="trendFailed"
      :groups-failed="groupsFailed"
      :windows="insightWindows"
      @update:metric="setInsightMetric"
      @update:gran="setGran"
      @update:model-source="(v) => (modelDistributionSource = v)"
      @update:endpoint-source="(v) => (endpointDistributionSource = v)"
      @filter="filterFromInsight"
    />

    <section class="paper ux-list ux-list--joined" data-testid="usage-list-paper">
      <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
      <header class="ux-list__head">
        <UiSegmented
          class="ux-list__tabs"
          :model-value="activeTab"
          :options="detailTabs"
          size="sm"
          :aria-label="t('usage.tabs.usage')"
          data-testid="usage-detail-tabs"
          @update:model-value="switchTab($event as DetailTab)"
        />
        <!-- Desktop only: below 1024px the toolbar's own info row carries the count and the sort hint. From 1024px the
             pager under the list writes the total, so the head no longer counts the rows too (round 11 D1, the lead's
             C6, as D2's S1 for the other lists); the hidden sort's hint stays. -->
        <span v-if="desktopView && activeTab !== 'ranking' && hiddenSort" class="ux-list__info" data-testid="usage-head-info">
          <TableSortHint :label="hiddenSort.label" :order="hiddenSort.order" />
        </span>
        <span v-if="desktopView" class="ux-list__tools">
          <span v-show="activeTab === 'usage'" id="ux-ipgeo-slot" class="ux-list__ip" data-testid="usage-ipgeo-slot"></span>
          <!-- Round 18 (owner decision 1): the filters without a shown column, in a popover that opens over the list (it
               was in the page bar and opened over the KPI band and the chart); the others are in the columns' headers. -->
          <UiButton
            v-if="popHasFields"
            ref="filterBtn"
            variant="secondary"
            icon="filter"
            :label="t('admin.insight.usage.actions.filter')"
            data-testid="usage-filter-open"
            aria-haspopup="dialog"
            @click="filterOpen = !filterOpen"
          />
          <UsageColumnSettings
            v-if="activeTab !== 'ranking'"
            :columns="currentToggleableColumns"
            :is-visible="isCurrentColumnVisible"
            :at-default="currentColumnsAtDefault"
            @toggle="toggleCurrentColumn"
            @reset="resetCurrentColumns"
          >
            <template #icon>
              <svg class="h-4 w-4 md:mr-1.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 4.5v15m6-15v15m-10.875 0h15.75c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H4.125C3.504 4.5 3 5.004 3 5.625v12.75c0 .621.504 1.125 1.125 1.125z" />
              </svg>
            </template>
          </UsageColumnSettings>
        </span>
      </header>

      <UsageFilters
        v-model="filters"
        ref="usageFiltersRef"
        flat
        pop-mode
        :pop-open="filterOpen"
        :pop-anchor="filterAnchor"
        :mode="activeTab"
        :start-date="startDate"
        :end-date="endDate"
        :exporting="exporting"
        :model-options="modelNameOptions"
        :omit="headFields"
        :can-cleanup="!adminAccess.isOperator"
        :can-export="has('data.export')"
        @update:pop-open="(v: boolean) => (filterOpen = v)"
        @change="applyFilters"
        @refresh="refreshData"
        @reset="resetFilters"
        @cleanup="openCleanupDialog"
        @export="exportToExcel"
      >
        <template v-if="activeTab === 'usage'" #status>
          <LiveStatusIndicator :status="liveShown" :pause="() => setLive(false)" :resume="() => setLive(true)" :detail="t('admin.usage.liveDetail')" />
        </template>
        <template #info>
          <template v-if="activeTab !== 'ranking'">
            <span v-if="countShown" data-testid="usage-count">{{ t('common.table.count', { n: (activeTab === 'errors' ? errTotal : usageTotal).toLocaleString() }) }}</span>
            <span v-else-if="reservedCount !== null" class="usage-count-reserved invisible" aria-hidden="true">{{ t('common.table.count', { n: reservedCount.toLocaleString() }) }}</span>
            <template v-if="hiddenSort">
              <span v-if="countShown || reservedCount !== null" class="table-toolbar__sep" :class="{ invisible: !countShown }" aria-hidden="true">·</span>
              <TableSortHint :label="hiddenSort.label" :order="hiddenSort.order" />
            </template>
          </template>
        </template>
        <template #phone-tools>
          <UsageColumnSettings
            v-if="activeTab !== 'ranking'"
            variant="sheet"
            :columns="currentToggleableColumns"
            :is-visible="isCurrentColumnVisible"
            :at-default="currentColumnsAtDefault"
            @toggle="toggleCurrentColumn"
            @reset="resetCurrentColumns"
          />
        </template>
      </UsageFilters>
      <UsageExportTasks v-if="has('data.export')" ref="exportPanel" scope="admin" @busy="exporting = $event" />

      <!-- overflow-clip, not hidden: the sticky anchor below must follow the page scroll -->
      <div v-show="activeTab === 'usage'" v-swap-in="activeTab" class="overflow-clip">
        <UsageTable
          ref="usageTableRef"
          flat
          viewer="admin"
          row-open
          :row-class="usageRowClass"
          :dimmed="usageTransitioning"
          :show-cache-hit-rate="adminSettingsStore.usageCacheHitRateEnabled"
          :show-token-speed="adminSettingsStore.usageTokenSpeedEnabled"
          show-fallback-origin
          show-end-to-end
          :ip-toolbar-to="desktopView ? '#ux-ipgeo-slot' : undefined"
          :data="usageRows"
          :result-key="usageAnswer?.query"
          :inactive="activeTab !== 'usage'"
          :loading="usageLoading"
          :columns="visibleColumns"
          :server-side-sort="true"
          :sort="tableSort"
          :scroll-label="t('usage.tabs.usage')"
          :head-filters="headFilters"
          :picks="hoverPicks ? cellPicks : undefined"
          @sort="handleSort"
          @head-pick="onHeadPick"
          @head-clear="onHeadClear"
          @cell-pick="onCellPick"
          @userClick="handleUserClick"
          @ipGeoBatchFailed="handleIpGeoBatchFailed"
          @open="openRequest"
        >
          <!-- "N new records" shows only while the list is away from its top (new records come in by themselves
               there), so from 1024px it rides this zero-height anchor right above the table: in the header band while
               the list's top is in view, under the page header once it has scrolled away. -->
          <template #above-table>
            <div class="h-0 lg:sticky lg:top-16 lg:z-10">
              <PendingChangesPill :count="pending" :more="pendingMore" :label="newRecordsText" @merge="applyPending" />
            </div>
          </template>
        </UsageTable>
        <Pagination v-if="usageTotal > 0" :page="pagination.page" :total="usagePaginationTotal" :total-exact="usageTotalExact" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </div>
      <div v-show="activeTab === 'errors'" v-swap-in="activeTab" class="overflow-hidden">
        <OpsErrorLogTable
          flat
          :rows="errRows" :total="errTotal" :loading="errLoading"
          :page="errPage" :page-size="errPageSize" :max-page-size="ERR_PAGE_SIZE_MAX"
          :visible-column-keys="errVisibleColumnKeys"
          :sort-by="errSortBy"
          :sort-order="errSortOrder"
          :scroll-label="t('usage.tabs.errors')"
          user-clickable
          @userClick="handleUserClick"
          @openErrorDetail="openError"
          @sort="onErrSort"
          @update:page="onErrPage"
          @update:pageSize="onErrPageSize"
          @ipGeoBatchFailed="handleIpGeoBatchFailed" />
      </div>
      <!-- 懒挂载：首次切到该 tab 才请求排行数据，之后随筛选自动刷新 -->
      <div v-if="rankingMounted" v-show="activeTab === 'ranking'" v-swap-in="activeTab" class="overflow-hidden">
        <UserTokenRanking
          ref="rankingRef"
          :start-date="startDate"
          :end-date="endDate"
          :rolling="rangeId === 'h24'"
          :filters="breakdownFilters"
          :model="filters.model"
          @select-user="handleRankingSelectUser"
        />
      </div>
    </section>
    <OpsErrorDetailModal v-model:show="showErrorModal" :error-id="selectedErrorId" :error-type="'request'" />
    <UsageRequestDrawer
      :row="openRow"
      :picks="hoverPicks ? undefined : cellPicks"
      @cell-pick="onCellPick"
      :list="openList"
      :index="openIndex"
      :show-token-speed="adminSettingsStore.usageTokenSpeedEnabled"
      :show-cache-hit-rate="adminSettingsStore.usageCacheHitRateEnabled"
      @close="openRow = null"
      @step="stepRequest"
    />
  </AppLayout>
  <UsageCleanupDialog
    :show="cleanupDialogVisible"
    :filters="filters"
    :start-date="cleanupSpan.start"
    :end-date="cleanupSpan.end"
    @close="cleanupDialogVisible = false"
  />
  <!-- Balance history modal triggered from usage table user click -->
  <UserBalanceHistoryModal
    :show="showBalanceHistoryModal"
    :user="balanceHistoryUser"
    :hide-actions="true"
    @close="showBalanceHistoryModal = false; balanceHistoryUser = null"
  />
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useQuerySync } from '@/components/admin/usage/useQuerySync'
import { useAdminSettingsStore } from '@/stores/adminSettings'
import { useAppStore } from '@/stores/app'; import { adminAPI } from '@/api/admin'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { sameValue, useLiveTable, type LiveStatus } from '@/composables/useLiveTable'
import { IDLE, clock, resourceKey, useRequestSlot, type RunContext } from '@/composables/useRefreshScheduler'
import { requestTypeToLegacyStream } from '@/utils/usageRequestType'
import AppLayout from '@/components/layout/AppLayout.vue'; import Pagination from '@/components/common/Pagination.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { isMotionReduced } from '@/composables/useAppearance'
import UiChip from '@/components/ui/UiChip.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { MenuItem, SegmentedOption } from '@/components/ui/types'
import InsightRange from '@/components/admin/insight/InsightRange.vue'
import { addDays, defaultGran, hhmm, localDate, rangeParams, rollingWindow, shortDay, spanOf, type DateSpan, type Gran, type RangeId, type TimeWindow } from '@/components/admin/insight/insightTime'
import type { InsightMetric } from '@/components/admin/insight/insightFormat'
import type { MorphMode } from '@/components/viz'
import { useTableViewport } from '@/composables/useTableViewport'
import { useMediaQuery } from '@vueuse/core'
import UsageInsightPaper from '@/components/admin/usage/UsageInsightPaper.vue'
import UsageRequestDrawer from '@/components/admin/usage/UsageRequestDrawer.vue'
import '@/components/admin/usage/usage.css'
import { useAfterPaint } from '@/components/admin/usage/afterPaint'
import { vSwapIn } from '@/utils/swapIn'
import { useUsageStatsState } from './usageStatsState'
import UsageFilters from '@/components/admin/usage/UsageFilters.vue'
import UsageTable from '@/components/admin/usage/UsageTable.vue'; import { usageTotalIsExact } from '@/components/admin/usage/usageTotal'; import UsageExportTasks from '@/components/usage/UsageExportTasks.vue'
import UserTokenRanking from '@/components/admin/usage/UserTokenRanking.vue'
import UsageCleanupDialog from '@/components/admin/usage/UsageCleanupDialog.vue'
import { adminExportParams } from '@/components/admin/usage/usageExportParams'
import {
  ADMIN_ERROR_ALWAYS_VISIBLE, ADMIN_ERROR_DEFAULT_HIDDEN, ADMIN_ERROR_NARROW_DEFAULT_HIDDEN, ADMIN_ERROR_NARROW_STORAGE_KEY,
  ADMIN_ERROR_NARROW_VERSION_KEY, ADMIN_ERROR_STORAGE_KEY, ADMIN_ERROR_VERSION, ADMIN_ERROR_VERSION_KEY,
  ADMIN_USAGE_ALWAYS_VISIBLE, ADMIN_USAGE_DEFAULT_VISIBLE, ADMIN_USAGE_NARROW_DEFAULT_VISIBLE, ADMIN_USAGE_NARROW_STORAGE_KEY,
  ADMIN_USAGE_NARROW_VERSION_KEY, ADMIN_USAGE_STORAGE_KEY, ADMIN_USAGE_VERSION, ADMIN_USAGE_VERSION_KEY,
  adminErrorColumns, adminUsageColumns, migrateAdminErrorHidden, migrateAdminUsageHidden, migrateAdminUsageNarrowHidden,
  versionedColumnMigration,
} from '@/components/admin/usage/usageColumns'
import { HOVER_PICK_QUERY, type CellPickKind, type CellPicks, type HeadFilterOption, type HeadFilterSpec } from '@/components/admin/usage/headFilter'
import { groupLabel } from '@/components/admin/usage/usageRow'
import UsageColumnSettings from '@/components/admin/usage/UsageColumnSettings.vue'
import TableSortHint from '@/components/common/TableSortHint.vue'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import UserBalanceHistoryModal from '@/components/admin/user/UserBalanceHistoryModal.vue'
import OpsErrorLogTable from '@/views/admin/ops/components/OpsErrorLogTable.vue'
import OpsErrorDetailModal from '@/views/admin/ops/components/OpsErrorDetailModal.vue'
import { listErrorLogs } from '@/api/admin/ops'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import type { OpsErrorLog } from '@/api/admin/ops'
import LiveStatusIndicator from '@/components/common/LiveStatusIndicator.vue'
import PendingChangesPill from '@/components/common/PendingChangesPill.vue'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useAdminAccessStore } from '@/stores/adminAccess'
import type { AdminUsageLog, TrendDataPoint, ModelStat, GroupStat, EndpointStat, AdminUser } from '@/types'; import type { AdminUsageStatsResponse, AdminUsageQueryParams } from '@/api/admin/usage'

const { t } = useI18n()
const appStore = useAppStore()
// 导出面板需要“导出业务数据”权限；清理使用记录只有超级管理员可以操作
const { has } = useAdminPermission('usage')
const adminAccess = useAdminAccessStore()
type EndpointSource = 'inbound' | 'upstream' | 'path'
type ModelDistributionSource = 'requested' | 'upstream' | 'mapping'
const adminSettingsStore = useAdminSettingsStore()
const route = useRoute()
// Round 19 (R21): a click's deferred reload belongs to the page: leaving it within that frame drops the reload.
const afterPaint = useAfterPaint()
const usageStats = ref<AdminUsageStatsResponse | null>(null); const exporting = ref(false)
const trendData = ref<TrendDataPoint[]>([]); const requestedModelStats = ref<ModelStat[]>([]); const upstreamModelStats = ref<ModelStat[]>([]); const mappingModelStats = ref<ModelStat[]>([]); const groupStats = ref<GroupStat[]>([]); const chartsLoading = ref(false); const modelStatsLoading = ref(false); const granularity = ref<'day' | 'hour'>('hour')
const modelDistributionSource = ref<ModelDistributionSource>('requested')
const loadedModelSources = reactive<Record<ModelDistributionSource, boolean>>({
  requested: false,
  upstream: false,
  mapping: false,
})
const endpointDistributionSource = ref<EndpointSource>('inbound')
const inboundEndpointStats = ref<EndpointStat[]>([])
const upstreamEndpointStats = ref<EndpointStat[]>([])
const endpointPathStats = ref<EndpointStat[]>([])
const endpointStatsLoading = ref(false)
let chartReqSeq = 0
let modelStatsReqSeq = 0
/** The trend's and the groups' last read failed: each panel says so on its own (round 17 review). */
const trendFailed = ref(false)
const groupsFailed = ref(false)
/*
 * The rolling window each distribution was read over (null when read by dates): a row's drawer reads the users behind it
 * over the same window, so they never add up past the row (round 17 review).
 */
const modelWindows = reactive<Record<ModelDistributionSource, TimeWindow | null>>({ requested: null, upstream: null, mapping: null })
const groupWindow = ref<TimeWindow | null>(null)
const endpointWindow = ref<TimeWindow | null>(null)
const windowOf = (p: { start_time?: string; end_time?: string }): TimeWindow | null =>
  p.start_time && p.end_time ? { start_time: p.start_time, end_time: p.end_time } : null
const cleanupDialogVisible = ref(false)
// Balance history modal state
const showBalanceHistoryModal = ref(false)
const balanceHistoryUser = ref<AdminUser | null>(null)

const breakdownFilters = computed(() => {
  const f: Record<string, any> = {}
  if (filters.value.user_id) f.user_id = filters.value.user_id
  if (filters.value.api_key_id) f.api_key_id = filters.value.api_key_id
  if (filters.value.account_id) f.account_id = filters.value.account_id
  if (filters.value.group_id) f.group_id = filters.value.group_id
  if (filters.value.request_type != null) f.request_type = filters.value.request_type
  if (filters.value.native_compaction_v2 != null) f.native_compaction_v2 = filters.value.native_compaction_v2
  if (filters.value.billing_type != null) f.billing_type = filters.value.billing_type
  return f
})

const modelNameOptions = computed(() =>
  Array.from(new Set(requestedModelStats.value.map((m) => m.model).filter(Boolean))).sort()
)

const handleUserClick = async (userId: number) => {
  try {
    const user = await adminAPI.users.getById(userId, true)
    balanceHistoryUser.value = user
    showBalanceHistoryModal.value = true
  } catch {
    appStore.showError(t('admin.usage.failedToLoadUser'))
  }
}

// Drill down from the per-user token ranking: scope the whole usage view to
// that user and jump to the usage-detail tab so the drill-down is visible.
const handleRankingSelectUser = (userId: number, email: string) => {
  filters.value = { ...filters.value, user_id: userId }
  usageFiltersRef.value?.setUserKeyword?.(email || '')
  activeTab.value = 'usage'
  applyFilters()
}

/*
 * The range in the bar (today · last 24 hours · 7 days · 30 days · custom): dates in the browser's calendar, as before.
 * Round 17 (owner): "last 24 hours" is the default and a rolling window, now − 24 h … now. Its reads send start_time /
 * end_time computed at each request (rangeParams), so the live beat slides it. Only the trend reads whole hours (the
 * dashboard's way: from the date of the oldest of the last 24 hours to today, by the hour, as of each read; the paper
 * keeps the last 24). Cleanup takes whole days only, so from the last 24 hours it opens with no days chosen (cleanupSpan)
 * rather than yesterday and today, which reach back past what the page lists (round 17 review).
 */
const todayDate = localDate(new Date())
const DEFAULT_RANGE: RangeId = 'h24'
const rangeId = ref<RangeId>(DEFAULT_RANGE)
const customSpan = ref<DateSpan | null>(null)
const initialSpan = spanOf(DEFAULT_RANGE, new Date())
const startDate = ref(initialSpan.start); const endDate = ref(initialSpan.end)
/** The range's own granularity: hours for one day and for the last 24 hours, days otherwise. */
const rangeGran = (): Gran => defaultGran(rangeId.value, { start: startDate.value, end: endDate.value })
/** A read's range: the rolling 24 hours as start_time / end_time computed now, any other range as its dates. */
const ranged = <T extends { start_date?: string; end_date?: string }>(params: T) => rangeParams(rangeId.value, params)
/** The days the cleanup dialog opens with: none for the rolling 24 hours (the operator picks them), else the range's. */
const cleanupSpan = computed(() => (rangeId.value === 'h24' ? { start: '', end: '' } : { start: startDate.value, end: endDate.value }))
const rangeText = computed(() => {
  if (rangeId.value !== 'custom') return t(`admin.insight.range.${rangeId.value}`)
  return startDate.value === endDate.value ? shortDay(startDate.value) : `${shortDay(startDate.value)} – ${shortDay(endDate.value)}`
})
/** The range a pair of dates is: today, the last 7 or 30 days ending today, or custom. */
const rangeOf = (start: string, end: string): RangeId => {
  if (end !== todayDate) return 'custom'
  if (start === todayDate) return 'today'
  if (start === addDays(todayDate, -6)) return 'd7'
  if (start === addDays(todayDate, -29)) return 'd30'
  return 'custom'
}
/** Dates the bar shows: a preset by name, or dates that are read back into one (today, 7, 30 days) or stay custom. */
const applyDates = (span: DateSpan, range: RangeId = rangeOf(span.start, span.end)) => {
  startDate.value = span.start
  endDate.value = span.end
  rangeId.value = range
  customSpan.value = range === 'custom' ? span : null
  filters.value = { ...filters.value, start_date: span.start, end_date: span.end }
  granularity.value = rangeGran()
}
const setRange = (r: RangeId) => {
  if (r === rangeId.value) return
  insightMode.value = 'morph'
  applyDates(spanOf(r, new Date()), r)
  afterPaint(applyFilters)
}
const applyCustom = (span: DateSpan) => {
  insightMode.value = 'morph'
  applyDates(span)
  applyFilters()
}
const setGran = (g: Gran) => {
  // The last 24 hours read by the hour only (by day they would be two calendar days), as on the dashboard.
  if (g === granularity.value || rangeId.value === 'h24') return
  insightMode.value = 'morph'
  granularity.value = g
  void loadChartData()
}
const filters = ref<AdminUsageQueryParams>({ user_id: undefined, model: undefined, group_id: undefined, request_type: undefined, native_compaction_v2: null, billing_type: null, start_date: startDate.value, end_date: endDate.value })
// The link-settable filters keep the URL in step (R18 fix: a cleared deep-linked user came back on reload).
useQuerySync(() => ({ user_id: filters.value.user_id, account_id: filters.value.account_id }))
const pagination = reactive({ page: 1, page_size: getPersistedPageSize() })
const sortState = reactive({
  sort_by: 'created_at',
  sort_order: 'desc' as 'asc' | 'desc'
})
/** The sort the list is requested with: the table's headers follow it (DataTable's page-owned sort). */
const tableSort = computed(() => ({ key: sortState.sort_by, order: sortState.sort_order }))

const getSingleQueryValue = (value: string | null | Array<string | null> | undefined): string | undefined => {
  if (Array.isArray(value)) return value.find((item): item is string => typeof item === 'string' && item.length > 0)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

const getNumericQueryValue = (value: string | null | Array<string | null> | undefined): number | undefined => {
  const raw = getSingleQueryValue(value)
  if (!raw) return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : undefined
}

const applyRouteQueryFilters = () => {
  const queryStartDate = getSingleQueryValue(route.query.start_date)
  const queryEndDate = getSingleQueryValue(route.query.end_date)
  const queryUserId = getNumericQueryValue(route.query.user_id)
  const queryAccountId = getNumericQueryValue(route.query.account_id)

  // A link's dates (the dashboard's): read back into today / 7 / 30 days, or a custom span (its "last 24 hours" sends
  // its two whole dates, as its record module shows them). Without dates the page keeps its default, the last 24 hours.
  if (queryStartDate || queryEndDate) {
    const span = { start: queryStartDate ?? queryEndDate ?? startDate.value, end: queryEndDate ?? queryStartDate ?? endDate.value }
    applyDates(span.start <= span.end ? span : { start: span.end, end: span.start })
  }

  filters.value = {
    ...filters.value,
    user_id: queryUserId,
    account_id: queryAccountId,
    start_date: startDate.value,
    end_date: endDate.value
  }
  granularity.value = rangeGran()
}

// 链接带来的账号筛选（?tab=errors&account_id=）：回显账号名。
const loadRouteAccountFilterLabel = async () => {
  const requestedAccountId = filters.value.account_id
  if (!requestedAccountId) return
  try {
    const account = await adminAPI.accounts.getById(requestedAccountId)
    if (filters.value.account_id !== requestedAccountId) return
    usageFiltersRef.value?.setAccountKeyword?.(account.name || String(requestedAccountId))
  } catch {
    if (filters.value.account_id !== requestedAccountId) return
    usageFiltersRef.value?.setAccountKeyword?.(String(requestedAccountId))
  }
}

const loadRouteUserFilterLabel = async () => {
  const requestedUserId = filters.value.user_id
  if (!requestedUserId) return
  const userSearchRevision = usageFiltersRef.value?.getUserSearchRevision?.()

  const routeUserFilterIsCurrent = () => (
    filters.value.user_id === requestedUserId
    && usageFiltersRef.value?.getUserSearchRevision?.() === userSearchRevision
  )

  try {
    const user = await adminAPI.users.getById(requestedUserId, true)
    if (!routeUserFilterIsCurrent()) return
    usageFiltersRef.value?.setUserKeyword?.(user.email || String(requestedUserId))
  } catch {
    if (!routeUserFilterIsCurrent()) return
    usageFiltersRef.value?.setUserKeyword?.(String(requestedUserId))
  }
}

const buildUsageListParams = (
  page: number,
  pageSize: number,
  exactTotal: boolean
): AdminUsageQueryParams => {
  const requestType = filters.value.request_type
  const legacyStream = requestType ? requestTypeToLegacyStream(requestType) : filters.value.stream
  return ranged({
    page,
    page_size: pageSize,
    exact_total: exactTotal,
    ...filters.value,
    stream: legacyStream === null ? undefined : legacyStream,
    sort_by: sortState.sort_by,
    sort_order: sortState.sort_order
  })
}

// The list is a live table in log mode: every 5 s the current page is fetched again; on page 1, newest first, with the
// list's top in view, new records come in at the top (trimmed to the page size); otherwise they are only counted
// (liveUsage.pending / pendingMore, taken in by liveUsage.applyPending). Usage rows never change once written, so there
// is no per-row source. The stats cards are a 30 s page task that also runs after every successful load. On the errors
// and ranking tabs the list's 5 s check is held (the cards go on) and runs at once on the way back (spec 8.5a).
type DetailTab = 'usage' | 'errors' | 'ranking'
const activeTab = ref<DetailTab>('usage')
/** The stats cards' and the RPM / TPM cell's beat. */
const STATS_BEAT_MS = 30_000
const usageTableRef = ref<InstanceType<typeof UsageTable> | null>(null)
const usageRowId = (row: AdminUsageLog) => `${row.source ?? 'usage'}:${row.id}`
// The user-wait card's state for the current filter (see usageStatsState.ts): the list and the stats requests report
// to it, each with its generation. The other cards keep the last stats answer until a new one arrives, as before.
const statsCard = useUsageStatsState(() => JSON.stringify(filters.value))
const usageStatsState = statsCard.phase
/** The list a page belongs to: filters, page size and sort. */
const usageList = () => JSON.stringify([filters.value, pagination.page_size, sortState.sort_by, sortState.sort_order])
/** The query a list answer is for: the list and the page. */
const usageQuery = () => JSON.stringify([usageList(), pagination.page])
/** The last list answer the table took, with what it was asked for (an active load's or the 5 s check's). */
const usageAnswer = ref<{ list: string; query: string; filters: AdminUsageQueryParams; page: number; pageSize: number; rows: number; total: number } | null>(null)
const liveUsage = useLiveTable<AdminUsageLog>({
  getId: usageRowId,
  // Read-only records whose nested values are only replaced whole (round 11, G4): reactive by top-level field.
  shallowRows: true,
  fetchPage: async (signal) => {
    // The stats run only after an active list load succeeds: its failure means the current filter's stats are not
    // asked. The 5 s membership check uses the same request but starts no stats, so its failure says nothing about
    // them (fourth review). The engine sets `loading` before an active load asks, and runs no check during one.
    const list = liveUsage.loading.value ? statsCard.listStarted() : null
    const asked = { list: usageList(), query: usageQuery(), filters: { ...filters.value }, page: pagination.page, pageSize: pagination.page_size }
    try {
      const answer = await adminAPI.usage.list(buildUsageListParams(asked.page, asked.pageSize, false), { signal })
      // The engine aborts what a newer load replaces: an answer that comes back unaborted is the one it takes.
      if (!signal.aborted) usageAnswer.value = { ...asked, rows: answer.items.length, total: answer.total }
      return answer
    } catch (error) {
      // Round 19 fix pass (A6): a refresh read this filter's stats alongside its list: they were asked, not blocked.
      if (!signal.aborted && statsAlongsideFor !== JSON.stringify(asked.filters)) list?.failed()
      throw error
    }
  },
  membershipIntervalMs: 5000,
  membershipActive: () => activeTab.value === 'usage',
  tail: {
    enabled: () => pagination.page === 1 && sortState.sort_by === 'created_at' && sortState.sort_order === 'desc'
      && (usageTableRef.value?.isAtTop?.() ?? true),
    pageSize: () => pagination.page_size
  },
  tasks: [
    { name: 'stats', intervalMs: STATS_BEAT_MS, run: (signal, ctx) => runStatsTask(signal, ctx) },
    // Round 17: the RPM / TPM cell on the same 30 s beat (and paused with it)
    { name: 'rates', intervalMs: STATS_BEAT_MS, run: (signal, ctx) => runRatesTask(signal, ctx) }
  ]
})
const { rows: usageRows, loading: usageLoading, total: usageTotal, pending, pendingMore, status: liveStatus, transitioning: usageTransitioning } = liveUsage
/** The answer for the query on screen; none while a new page, filter or sort is on its way, or after it failed. */
const currentUsageAnswer = computed(() => (usageAnswer.value?.query === usageQuery() ? usageAnswer.value : null))
/**
 * The usage total is a count (see usageTotalIsExact), judged on the answer for the query on screen only: an earlier
 * answer's total says nothing about this page or filter. The errors list always counts.
 */
const usageTotalExact = computed(() => {
  const answer = currentUsageAnswer.value
  return !!answer && usageTotalIsExact(answer.filters, answer)
})
const countShown = computed(() => activeTab.value === 'errors' || usageTotalExact.value)
// Keep the previous count's exact width in the wrapping phone toolbar while its replacement is pending.
const reservedCount = computed(() => {
  const last = usageAnswer.value
  return usageLoading.value && !currentUsageAnswer.value && last && usageTotalIsExact(last.filters, last)
    ? last.total
    : null
})
/**
 * The pagination's total. While a page is on its way (or failed) it shows the page asked for as an open range, and
 * "next" goes no further than the last answer for this list showed pages for: never past a page not yet answered
 * (previous, and the retry, stay).
 */
const usagePaginationTotal = computed(() => {
  if (currentUsageAnswer.value) return usageTotal.value
  const size = pagination.page_size
  const answer = usageAnswer.value
  const known = answer && answer.list === usageList() ? Math.ceil(answer.total / size) : 0
  return Math.max(pagination.page, known) * size
})
// A page past the end (rows went since the pages were counted) comes back empty with only its offset as the total:
// back to the last page that answer allows, asked again (each step is a lower page, page 1 ends it).
watch(currentUsageAnswer, (answer) => {
  if (!answer || answer.page <= 1 || answer.rows > 0) return
  pagination.page = Math.min(answer.page - 1, Math.max(1, Math.ceil(answer.total / answer.pageSize)))
  void reloadUsage()
})
const newRecordsText = (n: string) => t('admin.usage.newRecords', { n })
// While a reload is on its way the whole body dims (UsageTable's `dimmed`, F1); a row reads the reload flag only when it
// is dimmed itself, so the flag re-renders no other row.
const usageRowClass = (row: AdminUsageLog) => [
  liveUsage.isDimmed(usageRowId(row)) && !usageTransitioning.value ? 'opacity-60' : '',
  openRow.value && usageRowId(openRow.value) === usageRowId(row) ? 'is-active' : ''
].filter(Boolean).join(' ') || undefined
const logLoadError = (error: unknown) => console.error('Failed to load usage logs:', error)
// A load of these follows the list with its stats (no read alongside it: see readStatsAlongside).
const reloadUsage = () => {
  statsAlongsideFor = ''
  return liveUsage.reload().catch(logLoadError)
}
const applyPending = () => {
  statsAlongsideFor = ''
  return liveUsage.applyPending().catch(logLoadError)
}

/*
 * Round 17 (owner: the usage pages get an RPM / TPM cell, and accepted that it ignores the page's filters): the site's
 * last five minutes from GET /admin/usage/rates (the dashboard stats' two figures alone, under usage:view: an operator
 * with the usage module but not the dashboard could not read GET /admin/dashboard/stats). A page task runs after every
 * list load too, so a page change or a sort within 20 s of the last attempt asks nothing, a failed one included; the
 * manual refresh always asks. A failed read shows "unknown" rather than keep figures that no longer say "now".
 */
const siteRates = ref<{ rpm: number | null; tpm: number | null } | null>(null)
const siteRatesPhase = ref<'loading' | 'loaded' | 'failed'>('loading')
let siteRatesAt = 0
let siteRatesSeq = 0
// Round 19 (R8, R21): leaving the page aborts the read on the wire. Round 19 fix pass (A5): a read while one is on its
// way joins it (the manual refresh and the run after its list ask once).
const ratesSlot = useRequestSlot<{ rpm: number; tpm: number }>()
const RATES_KEY = 'admin/usage/rates'
/** Resolves to the read's failure (the latest read's only), else undefined. `auto`: the beat's read (see runRatesTask). */
const loadSiteRates = async (force = false, auto?: { signal: AbortSignal; settled: () => Promise<void> }): Promise<unknown> => {
  if (!force && Date.now() - siteRatesAt < 20_000) return
  if (auto && ratesSlot.key === RATES_KEY) return // the read on its way is this one
  siteRatesAt = Date.now()
  const seq = ++siteRatesSeq
  try {
    const answer = await ratesSlot.run(RATES_KEY, (signal) => adminAPI.usage.getRates({ signal }))
    if (!answer || seq !== siteRatesSeq) return
    if (auto) {
      await auto.settled()
      if (auto.signal.aborted || seq !== siteRatesSeq) return
    }
    const s = answer.value
    const next = { rpm: s.rpm ?? null, tpm: s.tpm ?? null }
    if (!sameValue(siteRates.value, next)) siteRates.value = next
    siteRatesPhase.value = 'loaded'
  } catch (error) {
    if (seq !== siteRatesSeq || auto?.signal.aborted) return
    // siteRatesAt stays: the throttle holds after a failure too (no retry on every list load)
    siteRates.value = null
    siteRatesPhase.value = 'failed'
    console.error('Failed to load the site RPM / TPM:', error)
    return error
  }
}
/**
 * Round 19 fix pass (A3): the RPM / TPM task hands a failed read to the scheduler, which backs the beat off; a permanent
 * one (a 4xx other than 408 / 429) is not asked again on the beat until the next list load or manual refresh. The
 * beat's answer waits for a scroll to stop (≤ 1 s) and is dropped once its run is aborted.
 */
const runRatesTask = async (signal: AbortSignal, ctx: RunContext) => {
  const error = await loadSiteRates(false, ctx.auto ? { signal, settled: ctx.settled } : undefined)
  if (error !== undefined) throw error
}

// The endpoint distribution charts come from the stats answer but follow only page opens, filter changes and manual
// refreshes, not the 30 s beat (spec 8.5); values stay until new ones arrive.
let endpointStatsDue = true
let statsNoCache = false
const insightRoll = ref(false)
let statsKey = ''

const askEndpointStats = (noCache = false) => {
  endpointStatsDue = true
  endpointStatsLoading.value = true
  if (noCache) statsNoCache = true
}
/**
 * Round 19 fix pass (A6): the stats the manual refresh read alongside its list (the stats on screen were that query's).
 * The run after the list takes this read (on its way or answered) instead of asking again; any other run drops it.
 */
let statsAlongside: { key: string; at: number; done: Promise<void> } | null = null
let statsAlongsideCtl: AbortController | null = null
/** The filters whose stats a refresh read alongside the list, until a load that follows the list again. */
let statsAlongsideFor = ''
const readStatsAlongside = () => {
  statsAlongsideCtl?.abort()
  const controller = new AbortController()
  statsAlongsideCtl = controller
  const done = readStats(controller.signal)
  // Its failure is the card's (failed); the run that takes it hands it to the scheduler.
  done.catch(() => undefined)
  statsAlongsideFor = JSON.stringify(filters.value)
  statsAlongside = { key: statsAlongsideFor, at: clock(), done }
}
const runStatsTask = async (signal: AbortSignal, ctx?: RunContext) => {
  const asked = statsAlongside
  statsAlongside = null
  if (asked && !ctx?.auto && asked.key === JSON.stringify(filters.value) && clock() - asked.at < STATS_BEAT_MS - 1000) return asked.done
  // The stats follow a list load: while the current list's load failed (it is retried on its back-off) they are not
  // asked, and the card says so (blocked); the load that succeeds runs them. Round 19: said here, where until now the
  // retry's timer firing before the 30 s beat kept it (the retry now has jitter).
  if (liveUsage.loadFailed.value) return IDLE
  return readStats(signal, ctx)
}
const readStats = async (signal: AbortSignal, ctx?: RunContext) => {
  const run = statsCard.statsStarted()
  // The filters this read is for: an answer for others is not written (a read alongside a list has no run to abort).
  const askedFor = JSON.stringify(filters.value)
  const withEndpoints = endpointStatsDue
  const noCache = statsNoCache
  const requestType = filters.value.request_type
  const legacyStream = requestType ? requestTypeToLegacyStream(requestType) : filters.value.stream
  try {
    const ask = ranged({
      ...filters.value,
      stream: legacyStream === null ? undefined : legacyStream,
      ...(noCache ? { nocache: 1 } : {}),
    })
    // Round 19 (R8): the request itself is aborted when a load replaces it; the beat's answer waits for a scroll to stop.
    const s = await adminAPI.usage.getStats(ask, { signal })
    if (!signal.aborted) await ctx?.settled()
    // a load started (the filter may have changed), or the filters moved since this read was asked
    if (signal.aborted || !run.latest() || JSON.stringify(filters.value) !== askedFor) return
    if (noCache) statsNoCache = false
    // The KPI digits roll when an answer refreshes the same query (the 30 s beat, "refresh"), not for a new query.
    const key = JSON.stringify(filters.value)
    insightRoll.value = key === statsKey && !isMotionReduced()
    statsKey = key
    // Round 19: an equal answer keeps what is on screen (the band and the charts do not re-render).
    if (!sameValue(usageStats.value, s)) usageStats.value = s
    statsAt.value = new Date()
    run.loaded()
    if (!withEndpoints) return
    const keep = <T>(target: { value: T[] }, next: T[] | undefined) => {
      if (!sameValue(target.value, next || [])) target.value = next || []
    }
    keep(inboundEndpointStats, s.endpoints)
    keep(upstreamEndpointStats, s.upstream_endpoints)
    keep(endpointPathStats, s.endpoint_paths)
    endpointWindow.value = windowOf(ask)
    endpointStatsDue = false
    endpointStatsLoading.value = false
  } catch (error) {
    if (signal.aborted || !run.latest() || JSON.stringify(filters.value) !== askedFor) return
    run.failed()
    console.error('Failed to load usage stats:', error)
    if (withEndpoints) endpointStatsLoading.value = false
    throw error // the engine retries it on the back-off beat
  }
}

// 失效模型统计缓存:仅标记需要重取,保留旧数据直到新数据到达(避免刷新时图表闪空)。
const invalidateModelStatsCache = () => {
  loadedModelSources.requested = false
  loadedModelSources.upstream = false
  loadedModelSources.mapping = false
}

const modelSlot = useRequestSlot<Awaited<ReturnType<typeof adminAPI.dashboard.getModelStats>>>()
const modelLists = { requested: requestedModelStats, upstream: upstreamModelStats, mapping: mappingModelStats }
/** The query each source's distribution on screen was read for ('' for none). */
const modelShownFor: Record<ModelDistributionSource, string> = { requested: '', upstream: '', mapping: '' }
/** Round 19 fix pass (A7): each source's last read failed (a refresh keeps the rows; the paper says they are old). */
const modelsFailed = reactive<Record<ModelDistributionSource, boolean>>({ requested: false, upstream: false, mapping: false })
const loadModelStats = async (source: ModelDistributionSource, force = false) => {
  if (!force && loadedModelSources[source]) {
    return
  }

  const seq = ++modelStatsReqSeq
  modelStatsLoading.value = true
  let key = ''
  try {
    const requestType = filters.value.request_type
    const legacyStream = requestType ? requestTypeToLegacyStream(requestType) : filters.value.stream
    const baseParams = {
      start_date: filters.value.start_date || startDate.value,
      end_date: filters.value.end_date || endDate.value,
      user_id: filters.value.user_id,
      model: filters.value.model,
      api_key_id: filters.value.api_key_id,
      account_id: filters.value.account_id,
      group_id: filters.value.group_id,
      request_type: requestType,
      stream: legacyStream === null ? undefined : legacyStream,
      native_compaction_v2: filters.value.native_compaction_v2,
      billing_type: filters.value.billing_type,
	  upstream_model_mismatch: filters.value.upstream_model_mismatch,
    }

    const ask = ranged({ ...baseParams, model_source: source })
    // Round 19 (R8): one read at a time; a newer one (another source or query) aborts this one on the wire. The key is
    // the query, not the rolling window's exact times, which move with every read.
    key = resourceKey('dashboard/models', { ...baseParams, model_source: source, range: rangeId.value })
    const answer = await modelSlot.run(key, (signal) => adminAPI.dashboard.getModelStats(ask, { signal }))

    if (!answer || seq !== modelStatsReqSeq) return
    const response = answer.value
    modelWindows[source] = windowOf(ask)

    const models = response.models || []
    const list = modelLists[source]
    // Round 19: an equal answer keeps the list on screen (the distribution does not re-render).
    if (!sameValue(list.value, models)) list.value = models
    modelShownFor[source] = key
    modelsFailed[source] = false
    loadedModelSources[source] = true
  } catch (error) {
    if (seq !== modelStatsReqSeq) return
    console.error('Failed to load model stats:', error)
    // Round 19 (R10): a failed refresh keeps the distribution it was refreshing; a new query's failure clears it.
    if (modelShownFor[source] !== key) {
      modelLists[source].value = []
      modelWindows[source] = null
      modelShownFor[source] = ''
    }
    modelsFailed[source] = true
    loadedModelSources[source] = false
  } finally {
    if (seq === modelStatsReqSeq) modelStatsLoading.value = false
  }
}

type Snapshot = Awaited<ReturnType<typeof adminAPI.dashboard.getSnapshotV2>>
const trendSlot = useRequestSlot<Snapshot>()
const groupSlot = useRequestSlot<Snapshot>()
/** The query the trend and the group distribution on screen were read for ('' for none). */
let trendShownFor = ''
let groupsShownFor = ''
const loadChartData = async () => {
  const seq = ++chartReqSeq
  chartsLoading.value = true
  loadedAt.value = Date.now()
  void loadYesterday()
  const requestType = filters.value.request_type
  const legacyStream = requestType ? requestTypeToLegacyStream(requestType) : filters.value.stream
  const base = {
    user_id: filters.value.user_id,
    model: filters.value.model,
    api_key_id: filters.value.api_key_id,
    account_id: filters.value.account_id,
    group_id: filters.value.group_id,
    request_type: requestType,
    stream: legacyStream === null ? undefined : legacyStream,
    native_compaction_v2: filters.value.native_compaction_v2,
    billing_type: filters.value.billing_type,
	  upstream_model_mismatch: filters.value.upstream_model_mismatch,
    include_stats: false,
    include_model_stats: false,
    include_users_trend: false
  }
  /*
   * The last 24 hours: the trend keeps whole-hour buckets as the dashboard does (from the date of the oldest of the 24
   * hours to today by the hour, read now; the paper keeps the last 24), while the group distribution reads the rolling
   * window as the figures do. Two reads then, each committed as soon as it answers, in its own handler (round 17
   * review): a trend that has answered shows while the groups are still on their way, and one failing leaves the
   * other's answer in place and marks only its own panel. A calendar range reads both in one request: its failure is
   * both panels' failure, and both say so.
   */
  const rolling = rangeId.value === 'h24'
  const days = rolling ? spanOf('h24', new Date()) : { start: filters.value.start_date || startDate.value, end: filters.value.end_date || endDate.value }
  const groupAsk = rolling ? ranged({ ...base, start_date: days.start, end_date: days.end, include_trend: false, include_group_stats: true }) : null
  const live = () => seq === chartReqSeq
  // Round 19: the query the panels show (the rolling window's exact times left out: they move with every read). A
  // refresh of it that fails keeps the panel's data and marks the panel; a new query that fails clears it (R10).
  const key = resourceKey('dashboard/charts', { ...base, start_date: days.start, end_date: days.end, gran: granularity.value, range: rangeId.value })
  const commitGroups = (groups: GroupStat[] | undefined) => {
    if (!sameValue(groupStats.value, groups || [])) groupStats.value = groups || []
    groupWindow.value = groupAsk ? windowOf(groupAsk) : null
    groupsFailed.value = false
    groupsShownFor = key
  }
  const failGroups = () => {
    if (groupsShownFor !== key) {
      groupStats.value = []
      groupWindow.value = null
      groupsShownFor = ''
    }
    groupsFailed.value = true
  }
  // Round 19 (R8): a read of another query aborts this one on the wire, and so does leaving the page. Round 19 fix pass
  // (A5): keyed by that query, so the same read again (a second refresh) joins the one on its way.
  const trendDone = trendSlot.run(key, (signal) => adminAPI.dashboard.getSnapshotV2({
    ...base,
    start_date: days.start,
    end_date: days.end,
    granularity: rolling ? 'hour' : granularity.value,
    include_trend: true,
    include_group_stats: !rolling
  }, { signal })).then(
    (answer) => {
      if (!answer || !live()) return
      if (!sameValue(trendData.value, answer.value.trend || [])) trendData.value = answer.value.trend || []
      trendFailed.value = false
      trendShownFor = key
      if (!groupAsk) commitGroups(answer.value.groups)
    },
    (error) => {
      if (!live()) return
      console.error('Failed to load the usage trend:', error)
      if (trendShownFor !== key) {
        trendData.value = []
        trendShownFor = ''
      }
      trendFailed.value = true
      if (!groupAsk) failGroups()
    }
  )
  const groupsDone = groupAsk
    ? groupSlot.run(key, (signal) => adminAPI.dashboard.getSnapshotV2(groupAsk, { signal })).then(
      (answer) => { if (answer && live()) commitGroups(answer.value.groups) },
      (error) => {
        if (!live()) return
        console.error('Failed to load the group distribution:', error)
        failGroups()
      }
    )
    : Promise.resolve()
  await Promise.all([trendDone, groupsDone])
  if (live()) chartsLoading.value = false
}
const applyFilters = () => {
  statsCard.retry()
  pagination.page = 1
  invalidateModelStatsCache()
  usageTableRef.value?.scrollToTop?.()
  askEndpointStats()
  void reloadUsage()
  loadModelStats(modelDistributionSource.value, true)
  loadChartData()
  errPage.value = 1
  if (activeTab.value === 'errors') {
    loadAdminErrors()
  } else {
    // The hidden list is emptied for the new filter: an earlier read still on its way must not fill it back in.
    errSeq++
    errLoading.value = false
    errRows.value = []
    errTotal.value = 0
  }
}
const refreshData = () => afterPaint(refreshNow)
const refreshNow = () => {
  statsCard.retry()
  void adminSettingsStore.fetch(true)
  invalidateModelStatsCache()
  askEndpointStats(true)
  // Round 19 fix pass (A6): the stats on screen are this query's: they are read now, alongside the list, so a slow list
  // does not hold them and a failed one does not stop them. A new query's stats still follow its list (blocked state).
  const statsSameQuery = statsKey === JSON.stringify(filters.value)
  // Round 19: the same query read again (stale while revalidate): the rows stay undimmed, only the progress bar runs
  void liveUsage.reload({ revalidate: true }).catch(logLoadError)
  if (statsSameQuery) readStatsAlongside()
  loadModelStats(modelDistributionSource.value, true)
  loadChartData()
  if (activeTab.value === 'errors') loadAdminErrors()
  if (rankingMounted.value) rankingRef.value?.reload()
  void loadSiteRates(true)
}
const resetFilters = () => {
  // Back to the default range, the last 24 hours (round 17)
  const range = spanOf(DEFAULT_RANGE, new Date())
  startDate.value = range.start
  endDate.value = range.end
  rangeId.value = DEFAULT_RANGE
  customSpan.value = null
  filters.value = { start_date: startDate.value, end_date: endDate.value, request_type: undefined, native_compaction_v2: null, billing_type: null, billing_mode: undefined, result: null }
  granularity.value = rangeGran()
  applyFilters()
}
// Round 11 (A0 P2-02): the click paints its own answer first (the page, the sort arrow), the reload starts a frame later
const handlePageChange = (p: number) => { pagination.page = p; afterPaint(() => void reloadUsage()) }
const handlePageSizeChange = (s: number) => { pagination.page_size = s; pagination.page = 1; afterPaint(() => void reloadUsage()) }
const handleSort = (key: string, order: 'asc' | 'desc') => {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  afterPaint(() => void reloadUsage())
}

const handleIpGeoBatchFailed = () => {
  appStore.showError(t('usage.ipGeo.batchFailed'))
}
const openCleanupDialog = () => { cleanupDialogVisible.value = true }
const exportPanel = ref<InstanceType<typeof UsageExportTasks> | null>(null)
const exportToExcel = async () => {
  // 导出的是账单记录（usage 日志），不含无账单请求，也不按请求结果筛选；不把 result 带过去，免得看似已筛。
  // Round 17 review: only what the export accepts — the filter object is shared with the errors tab, whose status
  // code, error phase and category would make the export answer 400.
  await exportPanel.value?.create(adminExportParams(buildUsageListParams(1, 100, false)))
}

// Column visibility (round 18, decision 8: one field a column; the default 邮箱 | 账号 | 模型 | 分组 | Token | 费用 | 延迟 |
// 时间, the rest optional). A choice saved before round 18 moves to the new keys once (usageColumns.ts).
const allColumns = computed(() => adminUsageColumns(t, { tokenSpeed: adminSettingsStore.usageTokenSpeedEnabled }))
const ALWAYS_VISIBLE: readonly string[] = ADMIN_USAGE_ALWAYS_VISIBLE

const toggleableColumns = computed(() =>
  allColumns.value.filter(col => !ALWAYS_VISIBLE.includes(col.key))
)

const usageColumns = useColumnVisibility({
  keys: computed(() => toggleableColumns.value.map(col => col.key)),
  wide: {
    storageKey: ADMIN_USAGE_STORAGE_KEY,
    defaultVisible: ADMIN_USAGE_DEFAULT_VISIBLE,
    migrate: versionedColumnMigration(ADMIN_USAGE_STORAGE_KEY, ADMIN_USAGE_VERSION_KEY, ADMIN_USAGE_VERSION, migrateAdminUsageHidden),
  },
  narrow: {
    storageKey: ADMIN_USAGE_NARROW_STORAGE_KEY,
    defaultVisible: ADMIN_USAGE_NARROW_DEFAULT_VISIBLE,
    migrate: versionedColumnMigration(ADMIN_USAGE_NARROW_STORAGE_KEY, ADMIN_USAGE_NARROW_VERSION_KEY, ADMIN_USAGE_VERSION, migrateAdminUsageNarrowHidden),
  },
})

const visibleColumns = computed(() =>
  allColumns.value.filter(col =>
    ALWAYS_VISIBLE.includes(col.key) || usageColumns.isVisible(col.key)
  )
)

// ---- 错误请求 tab 列设置(与用量明细同机制,独立存储) ----
const ERR_ALWAYS_VISIBLE: readonly string[] = ADMIN_ERROR_ALWAYS_VISIBLE

// key 集合与 OpsErrorLogTable 的列一致（同一份定义，usageColumns.ts）
const errAllColumns = computed(() => adminErrorColumns(t))

const errToggleableColumns = computed(() =>
  errAllColumns.value.filter(col => !ERR_ALWAYS_VISIBLE.includes(col.key))
)

// The errors tab keeps its own two memories; phones start from their own defaults.
const errorColumns = useColumnVisibility({
  keys: computed(() => errToggleableColumns.value.map(col => col.key)),
  wide: {
    storageKey: ADMIN_ERROR_STORAGE_KEY,
    defaultHidden: ADMIN_ERROR_DEFAULT_HIDDEN,
    migrate: versionedColumnMigration(ADMIN_ERROR_STORAGE_KEY, ADMIN_ERROR_VERSION_KEY, ADMIN_ERROR_VERSION, migrateAdminErrorHidden),
  },
  narrow: {
    storageKey: ADMIN_ERROR_NARROW_STORAGE_KEY,
    defaultHidden: ADMIN_ERROR_NARROW_DEFAULT_HIDDEN,
    migrate: versionedColumnMigration(ADMIN_ERROR_NARROW_STORAGE_KEY, ADMIN_ERROR_NARROW_VERSION_KEY, ADMIN_ERROR_VERSION, migrateAdminErrorHidden),
  },
})

const errVisibleColumnKeys = computed(() =>
  errAllColumns.value
    .filter(col => ERR_ALWAYS_VISIBLE.includes(col.key) || errorColumns.isVisible(col.key))
    .map(col => col.key)
)

/*
 * Round 18 (owner decision 1, 表头筛选 + 点选下钻): on the usage tab every column whose filter exists carries a funnel in its
 * header (round 19: at every width); the desktop filter popover keeps only the filters without a shown column, and the
 * chips in the bar still show every filter set (one on a hidden column too).
 */
const HEAD_FIELDS: Record<string, string> = {
  email: 'user_id',
  api_key: 'api_key_id',
  account: 'account_id',
  model: 'model',
  upstream_model: 'upstream_model_mismatch',
  group: 'group_id',
  stream: 'request_type',
  native_compaction: 'native_compaction_v2',
  billing_mode: 'billing_mode',
  result: 'result',
}
const isSet = (value: unknown) => value !== null && value !== undefined && value !== ''
/** The fields the shown columns' headers carry (left out of the popover). */
const headFields = computed(() =>
  activeTab.value === 'usage' && desktopView.value
    ? visibleColumns.value.map((col) => HEAD_FIELDS[col.key]).filter((f): f is string => !!f)
    : []
)
/** The popover still has a field to offer (else its button goes). */
const popHasFields = computed(() => {
  if (activeTab.value !== 'usage') return true
  const left = ['user_id', 'api_key_id', 'model', 'account_id', 'request_type', 'native_compaction_v2', 'billing_type', 'billing_mode', 'result', 'upstream_model_mismatch', 'group_id']
  return left.some((f) => !headFields.value.includes(f))
})
const filterText = (field: string) => {
  const tag = ({ user_id: 'user', api_key_id: 'api_key', account_id: 'account', group_id: 'group' } as Record<string, string>)[field] ?? field
  return barChips.value.find((c) => c.key === tag)?.text
}
const optionList = (field: string): HeadFilterOption[] =>
  (usageFiltersRef.value?.fieldOptions?.[field] ?? [])
    .filter((o) => isSet(o.value))
    .map((o) => ({ value: o.value as string | number | boolean, label: o.label }))
const headSearch: Record<string, (q: string) => Promise<HeadFilterOption[]>> = {
  user_id: async (q) => ((await usageFiltersRef.value?.searchUsers(q)) ?? []).map((u) => ({
    value: u.id, label: u.email, hint: `#${u.id}`, mark: u.deleted ? t('admin.usage.userDeletedBadge') : undefined,
  })),
  api_key_id: async (q) => ((await usageFiltersRef.value?.searchApiKeys(q)) ?? []).map((k) => ({
    value: k.id, label: k.name || `#${k.id}`, hint: k.name ? `#${k.id}` : undefined,
  })),
  account_id: async (q) => ((await usageFiltersRef.value?.searchAccounts(q)) ?? []).map((a) => ({
    value: a.id, label: a.name || `#${a.id}`, hint: a.name ? `#${a.id}` : undefined,
  })),
}
const HEAD_PLACEHOLDERS: Record<string, string> = {
  user_id: 'admin.usage.searchUserPlaceholder',
  api_key_id: 'admin.usage.searchApiKeyPlaceholder',
  account_id: 'admin.usage.searchAccountPlaceholder',
}
const headFilters = computed<Record<string, HeadFilterSpec> | undefined>(() => {
  if (activeTab.value !== 'usage') return undefined
  const out: Record<string, HeadFilterSpec> = {}
  for (const col of visibleColumns.value) {
    const field = HEAD_FIELDS[col.key]
    if (!field) continue
    const value = (filters.value as Record<string, unknown>)[field]
    out[col.key] = {
      active: isSet(value),
      value,
      activeText: filterText(field),
      ...(headSearch[field] ? { search: headSearch[field] } : { options: optionList(field) }),
      placeholder: HEAD_PLACEHOLDERS[field] ? t(HEAD_PLACEHOLDERS[field]) : undefined,
    }
  }
  return out
})
const onHeadPick = (columnKey: string, option: HeadFilterOption) => {
  const field = HEAD_FIELDS[columnKey]
  if (field) usageFiltersRef.value?.pickField(field, option.value, option.label)
}
const onHeadClear = (columnKey: string) => {
  const field = HEAD_FIELDS[columnKey]
  if (field) usageFiltersRef.value?.clearField(field)
}
/** Round 19: the same filter actions live in the cells with a mouse and in the detail drawer on touch. */
const hoverPicks = useMediaQuery(HOVER_PICK_QUERY)
const cellPicks = computed<CellPicks>(() => ({
  user: { value: filters.value.user_id },
  api_key: { value: filters.value.api_key_id },
  account: { value: filters.value.account_id },
  model: { value: filters.value.model },
  group: { value: filters.value.group_id },
}))
const onCellPick = (kind: CellPickKind, row: AdminUsageLog) => {
  const f = usageFiltersRef.value
  if (!f) return
  const pick: Record<CellPickKind, { field: string; value: unknown; name?: string }> = {
    user: { field: 'user_id', value: row.user_id, name: row.user?.email },
    api_key: { field: 'api_key_id', value: row.api_key_id, name: row.api_key?.name },
    account: { field: 'account_id', value: row.account_id, name: row.account?.name },
    model: { field: 'model', value: row.model },
    // The list filters by the serving group: a fallback row's pick (offered on its 服务分组 cell) is that group (R18 fix)
    group: { field: 'group_id', value: row.group_id ?? row.group?.id, name: row.group?.name || groupLabel(row, true) },
  }
  const { field, value, name } = pick[kind]
  if (value == null || value === '') return
  if ((filters.value as Record<string, unknown>)[field] === value) f.clearField(field)
  else f.pickField(field, value, name)
}

// 列设置按当前 tab 分发（两类日志各自两份记忆）
const currentColumns = computed(() => (activeTab.value === 'errors' ? errorColumns : usageColumns))
const currentToggleableColumns = computed(() =>
  activeTab.value === 'errors' ? errToggleableColumns.value : toggleableColumns.value
)
const isCurrentColumnVisible = (key: string) => currentColumns.value.isVisible(key)
const toggleCurrentColumn = (key: string) => currentColumns.value.toggle(key)
const resetCurrentColumns = () => currentColumns.value.reset()
const currentColumnsAtDefault = computed(() => currentColumns.value.atDefault.value)
/**
 * The tab's sort while its column is hidden (only the model column can be), named in the toolbar: the request keeps the
 * sort, so the headers show no arrow (the usage tab's sort, or the errors tab's in API keys, status_code = status).
 */
const hiddenSort = computed(() => {
  if (activeTab.value === 'ranking') return null
  const errors = activeTab.value === 'errors'
  const key = errors ? (errSortBy.value === 'status_code' ? 'status' : errSortBy.value) : sortState.sort_by
  const columns: { key: string; label: string }[] = errors ? errAllColumns.value : allColumns.value
  const column = columns.find((col) => col.key === key)
  const shown = errors ? errVisibleColumnKeys.value.includes(key) : visibleColumns.value.some((col) => col.key === key)
  if (!column || shown) return null
  return { label: column.label, order: (errors ? errSortOrder.value : sortState.sort_order) as 'asc' | 'desc' }
})

// Detail tabs
const detailTabs = computed<SegmentedOption<DetailTab>[]>(() => [
  { value: 'usage', label: t('usage.tabs.usage') },
  { value: 'errors', label: t('usage.tabs.errors') },
  { value: 'ranking', label: t('usage.tabs.ranking') },
])
const usageFiltersRef = ref<InstanceType<typeof UsageFilters> | null>(null)
const rankingMounted = ref(false)
const rankingRef = ref<InstanceType<typeof UserTokenRanking> | null>(null)

const switchTab = (tab: DetailTab) => {
  const reentry = tab !== activeTab.value
  activeTab.value = tab
  // The rolling 24 hours have moved on since the tab was last shown: coming back reads it again (round 17 review).
  const rolling = rangeId.value === 'h24'
  if (tab === 'errors' && (errRows.value.length === 0 || (rolling && reentry))) loadAdminErrors()
  if (tab === 'ranking') {
    if (rankingMounted.value && rolling && reentry) rankingRef.value?.reload()
    rankingMounted.value = true
  }
}

// Error tab state
const errRows = ref<OpsErrorLog[]>([])
const errLoading = ref(false)
const errPage = ref(1)
const errPageSize = ref(20)
// The error list API serves at most 500 a page (ops_handler GetErrorLogs): ask for no more and page by the size served.
const ERR_PAGE_SIZE_MAX = API_PAGE_CAPS.opsErrorLogs
const errTotal = ref(0)
const errSortBy = ref('created_at')
const errSortOrder = ref<'asc' | 'desc'>('desc')
const showErrorModal = ref(false)
const selectedErrorId = ref<number | null>(null)

// 注意：'YYYY-MM-DDT00:00:00' 无时区后缀，按本地时区解析后再转 UTC——与页面其它日期处理语义一致，刻意如此，勿改成 'T00:00:00Z'
const toRFC3339 = (d: string | undefined, endOfDay = false): string | undefined =>
  d ? new Date(d + (endOfDay ? 'T23:59:59.999' : 'T00:00:00')).toISOString() : undefined

/*
 * Each read of the error list takes a number; only the newest commits rows, total, the error and loading, so an
 * earlier filter or page answering late cannot replace the one the head shows.
 */
let errSeq = 0
// Round 19 (R8, R21): each read replaces the last on the wire too; leaving the page aborts it.
const errSlot = useRequestSlot<Awaited<ReturnType<typeof listErrorLogs>>>()
const loadAdminErrors = async () => {
  const seq = ++errSeq
  errLoading.value = true
  try {
    // The last 24 hours: the rolling window, read now; any other range: its dates' local day bounds.
    const window = rangeId.value === 'h24'
      ? rollingWindow(Date.now())
      : { start_time: toRFC3339(filters.value.start_date), end_time: toRFC3339(filters.value.end_date, true) }
    const query = {
      page: errPage.value,
      page_size: Math.min(errPageSize.value, ERR_PAGE_SIZE_MAX),
      view: 'all' as const,
      user_id: filters.value.user_id ?? undefined,
      api_key_id: filters.value.api_key_id ?? undefined,
      account_id: filters.value.account_id ?? undefined,
      group_id: filters.value.group_id ?? undefined,
      model: filters.value.model || undefined,
      phase: filters.value.error_phase || undefined,
      category: filters.value.error_category || undefined,
      status_codes: filters.value.status_code != null ? String(filters.value.status_code) : undefined,
      sort_by: errSortBy.value,
      sort_order: errSortOrder.value,
    }
    // Round 19 fix pass (A5): keyed by the query (the rolling window's exact times left out), so the same read again
    // joins the one on its way; another query replaces it.
    const key = resourceKey('ops/errors', { ...query, range: rangeId.value, start_date: filters.value.start_date, end_date: filters.value.end_date })
    const answer = await errSlot.run(key, (signal) => listErrorLogs({ ...query, ...window }, { signal }))
    if (!answer || seq !== errSeq) return
    const resp = answer.value
    errRows.value = resp.items
    errTotal.value = resp.total
    if (resp.page_size > 0) errPageSize.value = resp.page_size
  } catch (error) {
    if (seq !== errSeq) return
    console.error('Failed to load admin errors:', error)
    appStore.showError(t('usage.errors.failedToLoad'))
  } finally {
    if (seq === errSeq) errLoading.value = false
  }
}

const onErrSort = (sortBy: string, sortOrder: 'asc' | 'desc') => {
  errSortBy.value = sortBy
  errSortOrder.value = sortOrder
  errPage.value = 1
  loadAdminErrors()
}
const onErrPage = (p: number) => { errPage.value = p; loadAdminErrors() }
const onErrPageSize = (s: number) => { errPageSize.value = s; errPage.value = 1; loadAdminErrors() }
const openError = (id: number) => { selectedErrorId.value = id; showErrorModal.value = true }

/* ---------------- redesign: bar, insight paper, request drawer ---------------- */
const { desktop: desktopView } = useTableViewport()
const loadedAt = ref(Date.now())
const statsAt = ref<Date | null>(null)
const stamp = computed(() => (statsAt.value ? { time: hhmm(statsAt.value.toISOString()) ?? '', tip: t('admin.insight.stampTip') } : null))
/*
 * The bar's auto-refresh is the list's live polling (5 s list check, 30 s stats). The bar's switch, the phone's tool
 * row and the table head's live state are one setting: `liveOn` is what the user chose, and every entry goes through
 * setLive. The engine also pauses on its own while the tab is hidden; that never turns the switch off, and the head
 * shows "paused" for the user's choice and the engine's state otherwise.
 */
const liveOn = ref(true)
const setLive = (on: boolean) => {
  liveOn.value = on
  if (on) liveUsage.resume()
  else liveUsage.pause()
}
const liveShown = computed<LiveStatus>(() => (liveOn.value ? liveStatus.value : 'paused'))
const insightMetric = ref<InsightMetric>('tokens')
const insightMode = ref<MorphMode>('grow')
const setInsightMetric = (m: InsightMetric) => {
  insightMode.value = 'morph'
  insightMetric.value = m
}
/** A requested model or a group picked in the distribution filters the table (picking it again clears it). */
const filterFromInsight = (f: { model?: string; group_id?: number }) => {
  insightMode.value = 'morph'
  if ('model' in f) filters.value = { ...filters.value, model: f.model }
  if ('group_id' in f) filters.value = { ...filters.value, group_id: f.group_id }
  applyFilters()
}

/** Yesterday's hours, for the trend's comparison line: today, without filters. */
const yesterdayTrend = ref<TrendDataPoint[] | null>(null)
let ydaySeq = 0
// Round 19: the same day's read joins the one on its way; leaving the page aborts it. A failed refresh keeps the line.
const ydaySlot = useRequestSlot<Awaited<ReturnType<typeof adminAPI.dashboard.getUsageTrend>>>()
let ydayShownFor = ''
const loadYesterday = async () => {
  const s = ++ydaySeq
  // Yesterday's line is the site's whole day: only a query with no filter the trend follows may compare with it.
  const plain = Object.keys(breakdownFilters.value).length === 0 && !filters.value.model && filters.value.result == null &&
    !filters.value.upstream_model_mismatch && filters.value.stream == null
  if (rangeId.value !== 'today' || !plain) {
    yesterdayTrend.value = null
    ydayShownFor = ''
    return
  }
  const y = addDays(todayDate, -1)
  try {
    const answer = await ydaySlot.run(y, (signal) => adminAPI.dashboard.getUsageTrend({ start_date: y, end_date: y, granularity: 'hour' }, { signal }))
    if (!answer || s !== ydaySeq) return
    const next = answer.value.trend ?? []
    if (!sameValue(yesterdayTrend.value, next)) yesterdayTrend.value = next
    ydayShownFor = y
  } catch {
    if (s === ydaySeq && ydayShownFor !== y) yesterdayTrend.value = null
  }
}

/* The chosen filters as chips on the bar (the filter component knows the names of the chosen user, key, account). */
const barChips = computed(() => usageFiltersRef.value?.tags ?? [])
const removeChip = (key: string) => usageFiltersRef.value?.removeFilter(key)
const filterBtn = ref<InstanceType<typeof UiButton> | null>(null)
const filterAnchor = computed(() => (filterBtn.value?.$el as HTMLElement | undefined) ?? null)
const filterOpen = ref(false)
const moreBtn = ref<InstanceType<typeof UiButton> | null>(null)
const moreAnchor = computed(() => (moreBtn.value?.$el as HTMLElement | undefined) ?? null)
const moreOpen = ref(false)
const moreItems = computed<MenuItem[]>(() => [
  ...(has('data.export') && activeTab.value === 'usage' ? [{ key: 'export', label: t('usage.exportExcel'), icon: 'download' as const, disabled: exporting.value }] : []),
  { key: 'reset', label: t('common.reset'), icon: 'refresh' as const },
  ...(!adminAccess.isOperator && activeTab.value === 'usage' ? [{ key: 'cleanup', label: t('admin.usage.cleanup.button'), icon: 'trash' as const, danger: true, separator: true }] : [])
])
const onMore = (item: MenuItem) => {
  if (item.key === 'export') void exportToExcel()
  else if (item.key === 'reset') resetFilters()
  else if (item.key === 'cleanup') openCleanupDialog()
}

/*
 * What the insight paper and the request drawer are handed, as values that change only with their contents (F1): a
 * page change, a sort or a refresh re-renders this page (the loading state, the new rows), and a new object literal in
 * the template re-rendered the paper and all its charts each time.
 */
const insightSpan = computed(() => ({ start: startDate.value, end: endDate.value }))
const insightModels = computed(() => ({ requested: requestedModelStats.value, upstream: upstreamModelStats.value, mapping: mappingModelStats.value }))
const insightEndpoints = computed(() => ({ inbound: inboundEndpointStats.value, upstream: upstreamEndpointStats.value, path: endpointPathStats.value }))
const insightWindows = computed(() => ({ model: { ...modelWindows }, group: groupWindow.value, endpoint: endpointWindow.value }))
/*
 * The request drawer: the row as the list returned it; J / K walk the page. Round 20 (review 3, #7): the rows the table
 * shows, which a refresh joins once measured (and a scroll has ended): the drawer's list, place and steps are the rows
 * the reader sees, not an answer the table has not shown yet.
 */
const shownUsageRows = computed(() => usageTableRef.value?.shownRows ?? usageRows.value)
const openList = computed(() => shownUsageRows.value.map(usageRowId))
const openRow = ref<AdminUsageLog | null>(null)
const openIndex = computed(() => (openRow.value ? shownUsageRows.value.findIndex((r) => usageRowId(r) === usageRowId(openRow.value!)) : -1))
const openRequest = (row: AdminUsageLog) => { openRow.value = row }
const stepRequest = (dir: -1 | 1) => {
  const next = shownUsageRows.value[openIndex.value + dir]
  if (next) openRow.value = next
}

let chartTimer = 0
let unmounted = false

onMounted(() => {
  void adminSettingsStore.fetch(true)
  applyRouteQueryFilters()
  void loadRouteUserFilterLabel()
  void loadRouteAccountFilterLabel()
  if (getSingleQueryValue(route.query.tab) === 'errors') switchTab('errors')
  askEndpointStats()
  void reloadUsage()
  loadModelStats(modelDistributionSource.value, true)
  chartTimer = window.setTimeout(() => {
    chartTimer = 0
    void loadChartData().then(() => {
      if (!unmounted) requestAnimationFrame(() => (insightMode.value = 'morph'))
    })
  }, 120)
})

onBeforeUnmount(() => {
  unmounted = true
  window.clearTimeout(chartTimer)
  statsAlongsideCtl?.abort()
})

watch(modelDistributionSource, (source) => {
  void loadModelStats(source)
})

defineExpose({ requestedModelStats, refreshData, applyCustom })
</script>

<style scoped>
/* TableToolbar inserts its status separator after a nonempty info slot. Reserve that gap too. */
.usage-count-reserved + :deep(.table-toolbar__sep) { visibility: hidden; }
</style>
