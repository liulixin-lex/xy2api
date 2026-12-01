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
        <InsightRange :model-value="rangeId" :custom="customSpan" :ranges="['today', 'd7', 'd30', 'custom']" :max="todayDate" @update:model-value="setRange" @apply-custom="applyCustom" />
      </template>
      <template v-if="desktopView && barChips.length" #filters>
        <UiChip v-for="c in barChips" :key="c.key" :label="c.label" :value="c.text" tone="accent" @remove="removeChip(c.key)" />
      </template>
      <template #actions>
        <UiButton
          v-if="desktopView"
          ref="filterBtn"
          variant="secondary"
          icon="filter"
          :label="t('admin.insight.usage.actions.filter')"
          data-testid="usage-filter-open"
          aria-haspopup="dialog"
          @click="filterOpen = !filterOpen"
        />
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
      :groups="groupStats"
      :endpoints="insightEndpoints"
      :filters="filters"
      :metric="insightMetric"
      :model-source="modelDistributionSource"
      :endpoint-source="endpointDistributionSource"
      :mode="insightMode"
      :roll="insightRoll"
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
            <template v-if="hiddenSort">
              <span v-if="countShown" class="table-toolbar__sep" aria-hidden="true">·</span>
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
          :loading="usageLoading"
          :columns="visibleColumns"
          :server-side-sort="true"
          :sort="tableSort"
          :scroll-label="t('usage.tabs.usage')"
          @sort="handleSort"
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
          :filters="breakdownFilters"
          :model="filters.model"
          @select-user="handleRankingSelectUser"
        />
      </div>
    </section>
    <OpsErrorDetailModal v-model:show="showErrorModal" :error-id="selectedErrorId" :error-type="'request'" />
    <UsageRequestDrawer
      :row="openRow"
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
    :start-date="startDate"
    :end-date="endDate"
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
import { useAdminSettingsStore } from '@/stores/adminSettings'
import { useAppStore } from '@/stores/app'; import { adminAPI } from '@/api/admin'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { useLiveTable, type LiveStatus } from '@/composables/useLiveTable'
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
import { addDays, defaultGran, hhmm, localDate, shortDay, spanOf, type DateSpan, type Gran, type RangeId } from '@/components/admin/insight/insightTime'
import type { InsightMetric } from '@/components/admin/insight/insightFormat'
import type { MorphMode } from '@/components/viz'
import { useTableViewport } from '@/composables/useTableViewport'
import UsageInsightPaper from '@/components/admin/usage/UsageInsightPaper.vue'
import UsageRequestDrawer from '@/components/admin/usage/UsageRequestDrawer.vue'
import '@/components/admin/usage/usage.css'
import { afterPaint } from '@/components/admin/usage/afterPaint'
import { vSwapIn } from '@/utils/swapIn'
import { useUsageStatsState } from './usageStatsState'
import UsageFilters from '@/components/admin/usage/UsageFilters.vue'
import UsageTable from '@/components/admin/usage/UsageTable.vue'; import { usageTotalIsExact } from '@/components/admin/usage/usageTotal'; import UsageExportTasks from '@/components/usage/UsageExportTasks.vue'
import UserTokenRanking from '@/components/admin/usage/UserTokenRanking.vue'
import UsageCleanupDialog from '@/components/admin/usage/UsageCleanupDialog.vue'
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

// The range in the bar (today · 7 days · 30 days · custom): dates in the browser's calendar, as before.
const todayDate = localDate(new Date())
const rangeId = ref<RangeId>('today')
const customSpan = ref<DateSpan | null>(null)
const getGranularityForRange = (start: string, end: string): Gran => defaultGran('custom', { start, end })
const initialSpan = spanOf('today', new Date())
const startDate = ref(initialSpan.start); const endDate = ref(initialSpan.end)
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
const applyDates = (span: DateSpan) => {
  startDate.value = span.start
  endDate.value = span.end
  rangeId.value = rangeOf(span.start, span.end)
  customSpan.value = rangeId.value === 'custom' ? span : null
  filters.value = { ...filters.value, start_date: span.start, end_date: span.end }
  granularity.value = getGranularityForRange(span.start, span.end)
}
const setRange = (r: RangeId) => {
  if (r === rangeId.value) return
  insightMode.value = 'morph'
  applyDates(spanOf(r, new Date()))
  afterPaint(applyFilters)
}
const applyCustom = (span: DateSpan) => {
  insightMode.value = 'morph'
  applyDates(span)
  applyFilters()
}
const setGran = (g: Gran) => {
  if (g === granularity.value) return
  insightMode.value = 'morph'
  granularity.value = g
  void loadChartData()
}
const filters = ref<AdminUsageQueryParams>({ user_id: undefined, model: undefined, group_id: undefined, request_type: undefined, native_compaction_v2: null, billing_type: null, start_date: startDate.value, end_date: endDate.value })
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
  granularity.value = getGranularityForRange(startDate.value, endDate.value)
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
  return {
    page,
    page_size: pageSize,
    exact_total: exactTotal,
    ...filters.value,
    stream: legacyStream === null ? undefined : legacyStream,
    sort_by: sortState.sort_by,
    sort_order: sortState.sort_order
  }
}

// The list is a live table in log mode: every 5 s the current page is fetched again; on page 1, newest first, with the
// list's top in view, new records come in at the top (trimmed to the page size); otherwise they are only counted
// (liveUsage.pending / pendingMore, taken in by liveUsage.applyPending). Usage rows never change once written, so there
// is no per-row source. The stats cards are a 30 s page task that also runs after every successful load. On the errors
// and ranking tabs the list's 5 s check is held (the cards go on) and runs at once on the way back (spec 8.5a).
type DetailTab = 'usage' | 'errors' | 'ranking'
const activeTab = ref<DetailTab>('usage')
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
      if (!signal.aborted) list?.failed()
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
  tasks: [{ name: 'stats', intervalMs: 30_000, run: (signal) => runStatsTask(signal) }]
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
const reloadUsage = () => liveUsage.reload().catch(logLoadError)
const applyPending = () => liveUsage.applyPending().catch(logLoadError)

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
const runStatsTask = async (signal: AbortSignal) => {
  const run = statsCard.statsStarted()
  const withEndpoints = endpointStatsDue
  const noCache = statsNoCache
  const requestType = filters.value.request_type
  const legacyStream = requestType ? requestTypeToLegacyStream(requestType) : filters.value.stream
  try {
    const s = await adminAPI.usage.getStats({
      ...filters.value,
      stream: legacyStream === null ? undefined : legacyStream,
      ...(noCache ? { nocache: 1 } : {}),
    })
    if (signal.aborted || !run.latest()) return // a load started: the filter may have changed
    if (noCache) statsNoCache = false
    // The KPI digits roll when an answer refreshes the same query (the 30 s beat, "refresh"), not for a new query.
    const key = JSON.stringify(filters.value)
    insightRoll.value = key === statsKey && !isMotionReduced()
    statsKey = key
    usageStats.value = s
    statsAt.value = new Date()
    run.loaded()
    if (!withEndpoints) return
    inboundEndpointStats.value = s.endpoints || []
    upstreamEndpointStats.value = s.upstream_endpoints || []
    endpointPathStats.value = s.endpoint_paths || []
    endpointStatsDue = false
    endpointStatsLoading.value = false
  } catch (error) {
    if (signal.aborted || !run.latest()) return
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

const loadModelStats = async (source: ModelDistributionSource, force = false) => {
  if (!force && loadedModelSources[source]) {
    return
  }

  const seq = ++modelStatsReqSeq
  modelStatsLoading.value = true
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

    const response = await adminAPI.dashboard.getModelStats({ ...baseParams, model_source: source })

    if (seq !== modelStatsReqSeq) return

    const models = response.models || []
    if (source === 'requested') {
      requestedModelStats.value = models
    } else if (source === 'upstream') {
      upstreamModelStats.value = models
    } else {
      mappingModelStats.value = models
    }
    loadedModelSources[source] = true
  } catch (error) {
    if (seq !== modelStatsReqSeq) return
    console.error('Failed to load model stats:', error)
    if (source === 'requested') {
      requestedModelStats.value = []
    } else if (source === 'upstream') {
      upstreamModelStats.value = []
    } else {
      mappingModelStats.value = []
    }
    loadedModelSources[source] = false
  } finally {
    if (seq === modelStatsReqSeq) modelStatsLoading.value = false
  }
}

const loadChartData = async () => {
  const seq = ++chartReqSeq
  chartsLoading.value = true
  loadedAt.value = Date.now()
  void loadYesterday()
  try {
    const requestType = filters.value.request_type
    const legacyStream = requestType ? requestTypeToLegacyStream(requestType) : filters.value.stream
    const snapshot = await adminAPI.dashboard.getSnapshotV2({
      start_date: filters.value.start_date || startDate.value,
      end_date: filters.value.end_date || endDate.value,
      granularity: granularity.value,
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
      include_trend: true,
      include_model_stats: false,
      include_group_stats: true,
      include_users_trend: false
    })
    if (seq !== chartReqSeq) return
    trendData.value = snapshot.trend || []
    groupStats.value = snapshot.groups || []
  } catch (error) { console.error('Failed to load chart data:', error) } finally { if (seq === chartReqSeq) chartsLoading.value = false }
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
    errRows.value = []
  }
}
const refreshData = () => afterPaint(refreshNow)
const refreshNow = () => {
  statsCard.retry()
  void adminSettingsStore.fetch(true)
  invalidateModelStatsCache()
  askEndpointStats(true)
  void reloadUsage()
  loadModelStats(modelDistributionSource.value, true)
  loadChartData()
  if (activeTab.value === 'errors') loadAdminErrors()
  if (rankingMounted.value) rankingRef.value?.reload()
}
const resetFilters = () => {
  const range = spanOf('today', new Date())
  startDate.value = range.start
  endDate.value = range.end
  rangeId.value = 'today'
  customSpan.value = null
  filters.value = { start_date: startDate.value, end_date: endDate.value, request_type: undefined, native_compaction_v2: null, billing_type: null, billing_mode: undefined, result: null }
  granularity.value = getGranularityForRange(startDate.value, endDate.value)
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
  const params = buildUsageListParams(1, 100, false)
  delete params.result
  await exportPanel.value?.create({ ...params })
}

// Column visibility
const ALWAYS_VISIBLE = ['user', 'created_at']
const DEFAULT_HIDDEN_COLUMNS = ['reasoning_effort', 'request_id', 'upstream_request_id', 'user_agent']
// Below 768px (mobile list plan): user (frozen), account, model, tokens, cost, latency and time; the rest in the settings.
const NARROW_DEFAULT_HIDDEN_COLUMNS = [
  'api_key', 'endpoint', 'group', 'stream', 'billing_mode', 'ip_address', ...DEFAULT_HIDDEN_COLUMNS,
]
const HIDDEN_COLUMNS_KEY = 'usage-hidden-columns'
const NARROW_HIDDEN_COLUMNS_KEY = 'usage-hidden-columns-narrow'
const HIDDEN_COLUMNS_VERSION_KEY = 'usage-hidden-columns-version'
// 隐藏列版本链：每级只把当级新增列加入隐藏集，不重置用户已显式打开的列。
const HIDDEN_COLUMNS_PREV_VERSION = 'request-id-hidden-by-default'
const HIDDEN_COLUMNS_CURRENT_VERSION = 'upstream-request-id-hidden-by-default'
// The redesign's preview (never released) saved its own version after both request-ID steps: its set already holds the
// user's choice on the two IDs. It hid these six columns by default (folded into two-line cells) and had a result column.
const HIDDEN_COLUMNS_PREVIEW_VERSION = 'two-line-cells'
const PREVIEW_FOLDED_COLUMNS = ['api_key', 'account', 'stream', 'endpoint', 'billing_mode', 'ip_address']

const allColumns = computed(() => [
  { key: 'user', label: t('admin.usage.user'), sortable: false },
  { key: 'api_key', label: t('usage.apiKeyFilter'), sortable: false },
  { key: 'account', label: t('admin.usage.account'), sortable: false },
  { key: 'model', label: t('usage.model'), sortable: true },
  { key: 'reasoning_effort', label: t('usage.reasoningEffort'), sortable: false },
  { key: 'endpoint', label: t('usage.endpoint'), sortable: false },
  { key: 'group', label: t('admin.usage.group'), sortable: false },
  { key: 'stream', label: t('usage.type'), sortable: false },
  { key: 'billing_mode', label: t('admin.usage.billingMode'), sortable: false },
  { key: 'tokens', label: t('usage.tokens'), sortable: false, class: 'text-right' },
  { key: 'cost', label: t('usage.cost'), sortable: false, class: 'text-right' },
  { key: 'latency', label: t('usage.latency'), sortable: false },
  { key: 'created_at', label: t('usage.time'), sortable: true },
  { key: 'request_id', label: t('admin.usage.requestId'), sortable: false },
  { key: 'upstream_request_id', label: t('admin.usage.upstreamRequestId'), sortable: false },
  { key: 'user_agent', label: t('usage.userAgent'), sortable: false },
  { key: 'ip_address', label: t('admin.usage.ipAddress'), sortable: false }
])

const toggleableColumns = computed(() =>
  allColumns.value.filter(col => !ALWAYS_VISIBLE.includes(col.key))
)

/**
 * The wide memory is the page's existing key. An upgrade gives today's default only to the columns the user never chose
 * for, and keeps every column they opened or hid (review 9 #8): the version chain hides the columns added since the set
 * was saved; a set from the preview keeps its two request IDs as they are, and shows the folded columns it still hides
 * at the preview's default.
 */
const migrateUsageColumns = (hidden: Set<string>) => {
  const savedVersion = localStorage.getItem(HIDDEN_COLUMNS_VERSION_KEY)
  if (savedVersion === HIDDEN_COLUMNS_CURRENT_VERSION) return false
  if (savedVersion === HIDDEN_COLUMNS_PREVIEW_VERSION) {
    for (const key of PREVIEW_FOLDED_COLUMNS) hidden.delete(key)
    hidden.delete('result')
  } else {
    if (savedVersion !== HIDDEN_COLUMNS_PREV_VERSION) hidden.add('request_id')
    hidden.add('upstream_request_id')
  }
  localStorage.setItem(HIDDEN_COLUMNS_VERSION_KEY, HIDDEN_COLUMNS_CURRENT_VERSION)
  return true
}
// Nothing saved yet: the defaults are current, so a set saved later is not run through the chain again.
try {
  if (localStorage.getItem(HIDDEN_COLUMNS_KEY) === null) localStorage.setItem(HIDDEN_COLUMNS_VERSION_KEY, HIDDEN_COLUMNS_CURRENT_VERSION)
} catch { /* storage unavailable: the defaults apply */ }

const usageColumns = useColumnVisibility({
  keys: computed(() => toggleableColumns.value.map(col => col.key)),
  wide: { storageKey: HIDDEN_COLUMNS_KEY, defaultHidden: DEFAULT_HIDDEN_COLUMNS, migrate: migrateUsageColumns },
  narrow: { storageKey: NARROW_HIDDEN_COLUMNS_KEY, defaultHidden: NARROW_DEFAULT_HIDDEN_COLUMNS },
})

const visibleColumns = computed(() =>
  allColumns.value.filter(col =>
    ALWAYS_VISIBLE.includes(col.key) || usageColumns.isVisible(col.key)
  )
)

// ---- 错误请求 tab 列设置(与用量明细同机制,独立存储) ----
const ERR_ALWAYS_VISIBLE = ['user', 'status', 'created_at', 'actions']
const ERR_DEFAULT_HIDDEN_COLUMNS = ['user_agent']
// Below 768px: user (frozen), category, status and time, then the details button; the rest in the settings.
const ERR_NARROW_DEFAULT_HIDDEN_COLUMNS = ['api_key', 'account', 'platform', 'model', 'endpoint', 'group', 'type', 'message', 'user_agent', 'client_ip']
const ERR_HIDDEN_COLUMNS_KEY = 'usage-error-hidden-columns'

// key 集合须与 OpsErrorLogTable 内部 allColumns 一致
const errAllColumns = computed(() => [
  { key: 'user', label: t('admin.ops.errorLog.user') },
  { key: 'api_key', label: t('admin.ops.errorLog.apiKey') },
  { key: 'account', label: t('admin.ops.errorLog.account') },
  { key: 'platform', label: t('admin.ops.errorLog.platform') },
  { key: 'model', label: t('admin.ops.errorLog.model') },
  { key: 'endpoint', label: t('admin.ops.errorLog.endpoint') },
  { key: 'group', label: t('admin.ops.errorLog.group') },
  { key: 'type', label: t('admin.ops.errorLog.type') },
  { key: 'category', label: t('usage.errors.category') },
  { key: 'status', label: t('admin.ops.errorLog.status') },
  { key: 'message', label: t('admin.ops.errorLog.message') },
  { key: 'created_at', label: t('admin.ops.errorLog.time') },
  { key: 'user_agent', label: t('usage.userAgent') },
  { key: 'client_ip', label: t('admin.ops.errorLog.ip') },
  { key: 'actions', label: t('admin.ops.errorLog.action') },
])

const errToggleableColumns = computed(() =>
  errAllColumns.value.filter(col => !ERR_ALWAYS_VISIBLE.includes(col.key))
)

// The errors tab keeps its own two memories; phones start from their own defaults.
const errorColumns = useColumnVisibility({
  keys: computed(() => errToggleableColumns.value.map(col => col.key)),
  wide: { storageKey: ERR_HIDDEN_COLUMNS_KEY, defaultHidden: ERR_DEFAULT_HIDDEN_COLUMNS },
  narrow: { storageKey: `${ERR_HIDDEN_COLUMNS_KEY}-narrow`, defaultHidden: ERR_NARROW_DEFAULT_HIDDEN_COLUMNS },
})

const errVisibleColumnKeys = computed(() =>
  errAllColumns.value
    .filter(col => ERR_ALWAYS_VISIBLE.includes(col.key) || errorColumns.isVisible(col.key))
    .map(col => col.key)
)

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
  activeTab.value = tab
  if (tab === 'errors' && errRows.value.length === 0) loadAdminErrors()
  if (tab === 'ranking') rankingMounted.value = true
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
const loadAdminErrors = async () => {
  const seq = ++errSeq
  errLoading.value = true
  try {
    const resp = await listErrorLogs({
      page: errPage.value,
      page_size: Math.min(errPageSize.value, ERR_PAGE_SIZE_MAX),
      view: 'all',
      start_time: toRFC3339(filters.value.start_date),
      end_time: toRFC3339(filters.value.end_date, true),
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
    })
    if (seq !== errSeq) return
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
const loadYesterday = async () => {
  const s = ++ydaySeq
  // Yesterday's line is the site's whole day: only a query with no filter the trend follows may compare with it.
  const plain = Object.keys(breakdownFilters.value).length === 0 && !filters.value.model && filters.value.result == null &&
    !filters.value.upstream_model_mismatch && filters.value.stream == null
  if (rangeId.value !== 'today' || !plain) {
    yesterdayTrend.value = null
    return
  }
  const y = addDays(todayDate, -1)
  try {
    const r = await adminAPI.dashboard.getUsageTrend({ start_date: y, end_date: y, granularity: 'hour' })
    if (s === ydaySeq) yesterdayTrend.value = r.trend ?? []
  } catch {
    if (s === ydaySeq) yesterdayTrend.value = null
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
const openList = computed(() => usageRows.value.map(usageRowId))

/* The request drawer: the row as the list returned it; J / K walk the page. */
const openRow = ref<AdminUsageLog | null>(null)
const openIndex = computed(() => (openRow.value ? usageRows.value.findIndex((r) => usageRowId(r) === usageRowId(openRow.value!)) : -1))
const openRequest = (row: AdminUsageLog) => { openRow.value = row }
const stepRequest = (dir: -1 | 1) => {
  const next = usageRows.value[openIndex.value + dir]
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
})

watch(modelDistributionSource, (source) => {
  void loadModelStats(source)
})

defineExpose({ requestedModelStats, refreshData, applyCustom })
</script>
