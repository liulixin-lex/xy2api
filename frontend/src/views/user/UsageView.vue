<template>
  <AppLayout>
    <PageBar
      :title="t('nav.usage')"
      :stamp="stamp"
      :auto-refresh="auto"
      :refresh-interval="REFRESH_MS"
      :refreshing="loading || chartsLoading"
      @update:auto-refresh="auto = $event"
      @refresh="refreshData"
    >
      <template #scope>
        <InsightRange :model-value="rangeId" :custom="customSpan" :ranges="['today', 'h24', 'd7', 'd30', 'custom']" rolling :max="todayDate" @update:model-value="setRange" @apply-custom="applyCustom" />
      </template>
      <template v-if="!toolbarSheet && filterTags.length" #filters>
        <UiChip v-for="c in filterTags" :key="c.key" :label="c.label" :value="c.text" tone="accent" @remove="removeFilterTag(c.key)" />
      </template>
      <template #actions>
        <UiButton ref="barMoreBtn" variant="ghost" icon="more" icon-only :label="t('admin.insight.usage.actions.more')" data-testid="usage-bar-more" aria-haspopup="menu" @click="barMoreOpen = !barMoreOpen" />
        <UiMenu v-model:open="barMoreOpen" :anchor="barMoreAnchor" :items="barMoreItems" @select="onBarMore" />
      </template>
    </PageBar>

    <!-- One sheet (round 11 A0 P1-04): the range's figures and trend, then its records, joined by a fading rule, not two
         boxes each with its own edge and shadow. -->
    <div class="uu-sheet">
    <UserUsageInsight
      :stats="usageStats"
      :stats-failed="statsFailed"
      :trend="trendData"
      :yesterday="yesterdayTrend"
      :range="rangeId"
      :span="insightSpan"
      :gran="granularity"
      :now="loadedAt"
      :range-text="rangeText"
      :models="requestedModelStats"
      :models-loading="modelStatsLoading"
      :groups="groupStats"
      :endpoints="inboundEndpointStats"
      :filters="insightFilters"
      :metric="insightMetric"
      :mode="insightMode"
      :roll="insightRoll"
      :rates="myRates"
      :rates-phase="myRatesPhase"
      :trend-failed="trendFailed"
      :groups-failed="groupsFailed"
      :models-failed="modelsFailed"
      @update:metric="setInsightMetric"
      @update:gran="setGran"
      @filter="filterFromInsight"
      @retry-stats="loadStats()"
    />

    <section ref="filtersRootRef" class="paper ux-list" data-testid="usage-list-paper">
      <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
      <!-- The tab's fields, defined once: in the bar's popover from 1024px, in the list's bottom sheet below it. Each
           carries its filter's key (data-filter), so focus can move to the same field when the form changes. -->
      <DefineFields>
        <template v-if="activeTab === 'errors'">
          <div data-filter="error_api_key_id">
            <label class="input-label">{{ t('usage.errors.keyName') }}</label>
            <Select v-model="errorFilter.api_key_id" :options="errorKeyOptions" @change="applyErrorFilters" />
          </div>
          <div data-filter="error_model">
            <label class="input-label">{{ t('usage.errors.model') }}</label>
            <Select
              v-model="errorFilter.model"
              :options="errorModelOptions"
              searchable
              creatable
              clearable
              :placeholder="t('usage.errors.modelPlaceholder')"
              @change="applyErrorFilters"
            />
          </div>
          <div data-filter="error_category">
            <label class="input-label">{{ t('usage.errors.category') }}</label>
            <Select v-model="errorFilter.category" :options="errorCategoryOptions" @change="applyErrorFilters" />
          </div>
          <div data-filter="error_status_code">
            <label class="input-label">{{ t('usage.errors.status') }}</label>
            <Select v-model="errorFilter.status_code" :options="errorStatusOptions" @change="applyErrorFilters" />
          </div>
        </template>
        <template v-else>
          <div v-if="showsField('api_key_id')" data-filter="api_key_id">
            <label class="input-label">{{ t('usage.apiKeyFilter') }}</label>
            <Select v-model="filters.api_key_id" :options="apiKeyOptions" @change="applyFilters" />
          </div>
          <div v-if="showsField('model')" data-filter="model">
            <label class="input-label">{{ t('usage.model') }}</label>
            <Select v-model="filters.model" :options="modelOptions" searchable @change="applyFilters" />
          </div>
          <div v-if="showsField('group_id')" data-filter="group_id">
            <label class="input-label">{{ t('admin.usage.group') }}</label>
            <Select v-model="filters.group_id" :options="groupOptions" searchable @change="applyFilters" />
          </div>
          <div v-if="showsField('request_type')" data-filter="request_type">
            <label class="input-label">{{ t('usage.type') }}</label>
            <Select v-model="filters.request_type" :options="requestTypeOptions" @change="applyFilters" />
          </div>
          <div v-if="showsField('native_compaction_v2')" data-filter="native_compaction_v2">
            <label class="input-label">{{ t('usage.compactionFilter') }}</label>
            <Select v-model="filters.native_compaction_v2" :options="compactionOptions" @change="applyFilters" />
          </div>
          <div data-filter="billing_type" v-if="subscriptionFeatureEnabled && showsField('billing_type')">
            <label class="input-label">{{ t('admin.usage.billingType') }}</label>
            <Select v-model="filters.billing_type" :options="billingTypeOptions" @change="applyFilters" />
          </div>
          <div v-if="showsField('billing_mode')" data-filter="billing_mode">
            <label class="input-label">{{ t('admin.usage.billingMode') }}</label>
            <Select v-model="filters.billing_mode" :options="billingModeOptions" @change="applyFilters" />
          </div>
        </template>
      </DefineFields>

      <header class="ux-list__head">
        <UiSegmented
          v-if="errorViewEnabled"
          class="ux-list__tabs"
          :model-value="activeTab"
          :options="detailTabs"
          size="sm"
          :aria-label="t('usage.tabs.usage')"
          data-testid="usage-detail-tabs"
          @update:model-value="($event as string) === 'errors' ? switchToErrors() : switchToUsage()"
        />
        <h2 v-else class="uu-list__title">{{ t('usage.tabs.usage') }}</h2>
        <!-- The pager under the list writes the total: the head does not count the rows again (round 11 D1, the lead's
             C6, the same head as the admin page's); the hidden sort's hint stays. -->
        <span v-if="!toolbarSheet && hiddenSort" class="ux-list__info" data-testid="usage-head-info">
          <TableSortHint :label="hiddenSort.label" :order="hiddenSort.order" />
        </span>
        <!-- Round 19 fix pass (A7): a failed refresh keeps the records; one quiet line on the head's own row says so -->
        <span v-if="activeTab === 'usage' && recordsStale" class="uu-stale" data-testid="usage-list-stale">{{ t('admin.insight.staleNote') }}</span>
        <span v-if="!toolbarSheet" class="ux-list__tools">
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
            :columns="currentToggleableColumns"
            :is-visible="isCurrentColumnVisible"
            :at-default="currentColumnsAtDefault"
            @toggle="toggleCurrentColumn"
            @reset="resetCurrentColumns"
          />
        </span>
      </header>

      <!-- Below 1024px (mobile list plan; the fields are a long form): "Filters n" opens them in a bottom sheet (applied
           at once), the chosen ones as removable tags; the count, columns and "more" (reset, export) on one row. -->
      <div v-if="toolbarSheet" class="p-4 pt-2">
        <TableToolbar filter-sheet sheet-below="desktop" :filter-count="filterTags.length" data-testid="usage-filters-phone" @clear-filters="clearAllFilters">
          <template #sheet>
            <div class="grid gap-4"><ReuseFields /></div>
          </template>
          <template #tags>
            <UsageFilterTags :tags="filterTags" @remove="removeFilterTag" />
          </template>
          <template #info>
            <span data-testid="usage-count">{{ t('common.table.count', { n: (activeTab === 'errors' ? errorTotal : pagination.total).toLocaleString() }) }}</span>
            <template v-if="hiddenSort">
              <span class="table-toolbar__sep" aria-hidden="true">·</span>
              <TableSortHint :label="hiddenSort.label" :order="hiddenSort.order" />
            </template>
          </template>
          <template #actions>
            <UsageColumnSettings
              variant="sheet"
              :columns="currentToggleableColumns"
              :is-visible="isCurrentColumnVisible"
              :at-default="currentColumnsAtDefault"
              @toggle="toggleCurrentColumn"
              @reset="resetCurrentColumns"
            />
          </template>
        </TableToolbar>
      </div>

      <UiPopover
        v-if="!toolbarSheet"
        :open="filterOpen"
        :anchor="filterAnchor"
        placement="bottom-end"
        padded
        panel-class="uu-fpop"
        :aria-label="t('common.filter')"
        @update:open="(v: boolean) => (filterOpen = v)"
      >
        <div ref="filtersRowRef" class="uu-fpop__grid" data-testid="usage-filters-pop">
          <ReuseFields />
        </div>
        <div class="uu-fpop__foot">
          <button type="button" class="btn btn-secondary" :disabled="!filterTags.length" @click="clearAllFilters">{{ t('common.reset') }}</button>
        </div>
      </UiPopover>

      <!-- The export tasks sit flat on the list paper, a band above the table -->
      <UsageExportTasks ref="exportPanel" scope="user" @busy="exporting = $event" />

      <!-- overflow-clip, not hidden: the table's sticky header must follow the page scroll -->
      <div v-show="activeTab === 'usage'" class="overflow-clip">
        <UsageTable
          ref="usageTableRef"
          flat
          row-open
          :row-class="usageRowClass"
          :data="usageLogs"
          :result-key="usageAnswerQuery"
          :inactive="activeTab !== 'usage'"
          :loading="loading"
          :dimmed="usageTransitioning"
          :columns="visibleColumns"
          :server-side-sort="true"
          viewer="user"
          :show-account-billing="false"
          :show-upstream-endpoint="false"
          :show-cache-hit-rate="appStore.cachedPublicSettings?.user_usage_cache_hit_rate_enabled === true"
          :show-token-speed="appStore.cachedPublicSettings?.user_usage_token_speed_enabled === true"
          :sort="tableSort"
          :scroll-label="t('usage.tabs.usage')"
          :head-filters="headFilters"
          :picks="hoverPicks ? cellPicks : undefined"
          @sort="handleSort"
          @head-pick="onHeadPick"
          @head-clear="onHeadClear"
          @cell-pick="onCellPick"
          @ipGeoBatchFailed="handleIpGeoBatchFailed"
          @open="openRequest"
        >
          <!-- Round 19: records that came in while the list is read away from its top wait here (as on the admin page) -->
          <template #above-table>
            <div class="h-0 lg:sticky lg:top-16 lg:z-10">
              <PendingChangesPill :count="pending" :more="pendingMore" :label="newRecordsText" @merge="applyPending" />
            </div>
          </template>
        </UsageTable>
        <Pagination
          v-if="pagination.total > 0"
          :page="pagination.page"
          :total="pagination.total"
          :page-size="pagination.page_size"
          @update:page="handlePageChange"
          @update:pageSize="handlePageSizeChange"
        />
      </div>

      <div v-if="errorViewEnabled" v-show="activeTab === 'errors'" class="uu-errors">
        <UserErrorRequestsTable
          :rows="errorRows"
          :total="errorTotal"
          :loading="errorLoading"
          :page="errorPage"
          :page-size="errorPageSize"
          :max-page-size="ERROR_PAGE_SIZE_MAX"
          :visible-column-keys="errVisibleColumnKeys"
          :sort-by="errorSortBy"
          :sort-order="errorSortOrder"
          :scroll-label="t('usage.tabs.errors')"
          @sort="onErrorSort"
          @update:page="onErrorPage"
          @update:pageSize="onErrorPageSize"
          @ipGeoBatchFailed="handleIpGeoBatchFailed"
        />
      </div>
    </section>
    </div>

    <UserRequestDrawer
      :row="openRow"
      :picks="hoverPicks ? undefined : cellPicks"
      @cell-pick="onCellPick"
      :list="openList"
      :index="openIndex"
      :show-token-speed="appStore.cachedPublicSettings?.user_usage_token_speed_enabled === true"
      :show-cache-hit-rate="appStore.cachedPublicSettings?.user_usage_cache_hit_rate_enabled === true"
      @close="openRow = null"
      @step="stepRequest"
    />
  </AppLayout>
</template>

<script setup lang="ts">
/*
 * The user usage page (batch 4, after the admin usage page 2A): the bar (range, the filters' chips, "Filters", ⋯ with
 * reset and export), the insight paper (KPI band, trend, distribution; a model or a group filters the list), and the
 * list paper (usage and, when the site allows, error requests; columns; the request drawer). Every filter is the
 * page's as before; below 1024px the filters sit in the list's bottom sheet.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useQuerySync } from '@/components/admin/usage/useQuerySync'
import { sameValue, useLiveTable } from '@/composables/useLiveTable'
import { IDLE, clock, isDeterministicFailure, resourceKey, useRequestSlot, type RunContext } from '@/composables/useRefreshScheduler'
import PendingChangesPill from '@/components/common/PendingChangesPill.vue'
import { useAppStore } from '@/stores/app'
import { FeatureFlags, resolveFeatureFlag } from '@/utils/featureFlags'
import { keysAPI, usageAPI, userGroupsAPI } from '@/api'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import Pagination from '@/components/common/Pagination.vue'
import Select, { type SelectOption } from '@/components/common/Select.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { MenuItem } from '@/components/ui/types'
import InsightRange from '@/components/admin/insight/InsightRange.vue'
import { addDays, defaultGran, hhmm, localDate, rangeParams, shortDay, spanOf, type DateSpan, type Gran, type RangeId } from '@/components/admin/insight/insightTime'
import type { InsightMetric } from '@/components/admin/insight/insightFormat'
import type { MorphMode } from '@/components/viz'
import UsageColumnSettings from '@/components/admin/usage/UsageColumnSettings.vue'
import UsageFilterTags, { type UsageFilterTag } from '@/components/admin/usage/UsageFilterTags.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import { useFilterFocusHandoff } from '@/components/admin/usage/useFilterFocusHandoff'
import TableSortHint from '@/components/common/TableSortHint.vue'
import { usePhoneViewport, useTableViewport } from '@/composables/useTableViewport'
import { createReusableTemplate, useMediaQuery } from '@vueuse/core'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import UsageTable from '@/components/admin/usage/UsageTable.vue'
import {
  USER_ERROR_DEFAULT_HIDDEN, USER_ERROR_NARROW_DEFAULT_HIDDEN, USER_ERROR_NARROW_STORAGE_KEY, USER_ERROR_NARROW_VERSION_KEY,
  USER_ERROR_STORAGE_KEY, USER_ERROR_VERSION, USER_ERROR_VERSION_KEY, USER_USAGE_ALWAYS_VISIBLE_WIDE, USER_USAGE_DEFAULT_VISIBLE,
  USER_USAGE_NARROW_DEFAULT_VISIBLE, USER_USAGE_NARROW_STORAGE_KEY, USER_USAGE_NARROW_VERSION_KEY, USER_USAGE_STORAGE_KEY,
  USER_USAGE_VERSION, USER_USAGE_VERSION_KEY, migrateUserErrorHidden, migrateUserUsageHidden, userErrorColumns, userUsageColumns,
  versionedColumnMigration,
} from '@/components/admin/usage/usageColumns'
import { HOVER_PICK_QUERY, type CellPickKind, type CellPicks, type HeadFilterOption, type HeadFilterSpec } from '@/components/admin/usage/headFilter'
import UsageExportTasks from '@/components/usage/UsageExportTasks.vue'
import UserErrorRequestsTable from '@/components/user/UserErrorRequestsTable.vue'
import UserUsageInsight from '@/components/user/usage/UserUsageInsight.vue'
import { STAMP_PENDING } from '@/components/user/pagePending'
import UserRequestDrawer from '@/components/user/usage/UserRequestDrawer.vue'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import { requestTypeToLegacyStream } from '@/utils/usageRequestType'
import { isMotionReduced } from '@/composables/useAppearance'
import type {
  ApiKey,
  EndpointStat,
  Group,
  GroupStat,
  ModelStat,
  TrendDataPoint,
  UsageLog,
  UsageQueryParams,
  UsageStatsResponse,
  UserErrorRequest,
} from '@/types'
import type { Column } from '@/components/common/types'
import { COMMON_ERROR_STATUS_CODES } from '@/utils/errorBadges'
import '@/components/admin/usage/usage.css'
import '@/components/user/usage/userUsage.css'

const { t } = useI18n()
const appStore = useAppStore()
const route = useRoute()

const REFRESH_MS = 30_000
const usageStats = ref<UsageStatsResponse | null>(null)
// (the records: the live table, by loadLogs below)
const trendData = ref<TrendDataPoint[]>([])
const yesterdayTrend = ref<TrendDataPoint[] | null>(null)
const requestedModelStats = ref<ModelStat[]>([])
const groupStats = ref<GroupStat[]>([])
const inboundEndpointStats = ref<EndpointStat[]>([])
const generatedAt = ref<string | null>(null)
/** The moment the trend was read for (its running bucket and "now") */
const loadedAt = ref(Date.now())

const chartsLoading = ref(false)
const modelStatsLoading = ref(false)
const exporting = ref(false)
const errorRows = ref<UserErrorRequest[]>([])
const errorLoading = ref(false)
const errorPage = ref(1)
/** The error list API serves at most 100 a page: the pager offers no more, and the paging goes by the size served (review 11, G3 #1). */
const ERROR_PAGE_SIZE_MAX = API_PAGE_CAPS.myErrorRequests
const errorPageSize = ref(20)
const errorSortBy = ref('created_at')
const errorSortOrder = ref<'asc' | 'desc'>('desc')
const errorTotal = ref(0)
const errorFilter = ref<{ model: string | null; category: string; api_key_id: number | null; status_code: number | null }>({
  model: '',
  category: '',
  api_key_id: null,
  status_code: null,
})

const errorKeyOptions = computed<SelectOption[]>(() => [
  { value: null, label: t('usage.errors.allKeys') },
  ...apiKeys.value.map((k) => ({ value: k.id, label: k.name })),
])

// 模型候选取自当前已加载错误中出现过的模型；creatable 允许输入任意片段做后端模糊。
const errorModelOptions = computed<SelectOption[]>(() => {
  const seen = new Set<string>()
  const opts: SelectOption[] = []
  for (const r of errorRows.value) {
    if (r.model && !seen.has(r.model)) {
      seen.add(r.model)
      opts.push({ value: r.model, label: r.model })
    }
  }
  return opts
})

const errorCategoryCodes = ['auth', 'rate_limit', 'quota', 'invalid_request', 'service_unavailable', 'upstream', 'internal', 'cyber']

const errorCategoryOptions = computed<SelectOption[]>(() => [
  { value: '', label: t('usage.errors.allCategories') },
  ...errorCategoryCodes.map((c) => ({ value: c, label: t('usage.errors.categories.' + c) })),
])

// 状态码候选用固定常用列表(与管理端 UsageFilters 共用常量),不受当前页数据限制:
// 后端 status_code 过滤对全量生效,若只列当前页出现过的码,用户就选不到仅在后续页的码。
const errorStatusOptions = computed<SelectOption[]>(() => [
  { value: null, label: t('usage.errors.allStatuses') },
  ...COMMON_ERROR_STATUS_CODES.map((c) => ({ value: c, label: String(c) })),
])

const applyErrorFilters = () => {
  errorPage.value = 1
  void loadErrors()
}

let chartReqSeq = 0
let statsReqSeq = 0
let modelStatsReqSeq = 0
let ydayReqSeq = 0

/* ---------------- range (today · last 24 hours · 7 days · 30 days · custom), in the browser's calendar ---------------- */
/*
 * Round 17 (owner): "last 24 hours" is the default and a rolling window, now − 24 h … now. Its reads send start_time /
 * end_time computed at each request (rangeParams), so the automatic refresh slides it; the trend keeps whole-hour slots
 * as the dashboard does, asked from the date of the oldest of the 24 hours (spanOf, at each read).
 */
/** Today in the browser's calendar; refreshes and the page showing again move it (and a relative range) past midnight. */
const todayDate = ref(localDate(new Date()))
const DEFAULT_RANGE: RangeId = 'h24'
const rangeId = ref<RangeId>(DEFAULT_RANGE)
const customSpan = ref<DateSpan | null>(null)
const initialSpan = spanOf(DEFAULT_RANGE, new Date())
const startDate = ref(initialSpan.start)
const endDate = ref(initialSpan.end)
const granularity = ref<Gran>(defaultGran(DEFAULT_RANGE, initialSpan))
/** A read's range: the rolling 24 hours as start_time / end_time computed now, any other range as its dates. */
const ranged = <T extends { start_date?: string; end_date?: string }>(params: T) => rangeParams(rangeId.value, params)
const rangeOf = (start: string, end: string): RangeId => {
  const today = todayDate.value
  if (end !== today) return 'custom'
  if (start === today) return 'today'
  if (start === addDays(today, -6)) return 'd7'
  if (start === addDays(today, -29)) return 'd30'
  return 'custom'
}
const rangeText = computed(() => {
  if (rangeId.value !== 'custom') return t(`admin.insight.range.${rangeId.value}`)
  return startDate.value === endDate.value ? shortDay(startDate.value) : `${shortDay(startDate.value)} – ${shortDay(endDate.value)}`
})
/** Dates the bar shows: a preset by name, or dates that are read back into one (today, 7, 30 days) or stay custom. */
function applyDates(span: DateSpan, range?: RangeId) {
  todayDate.value = localDate(new Date())
  startDate.value = span.start
  endDate.value = span.end
  rangeId.value = range ?? rangeOf(span.start, span.end)
  customSpan.value = rangeId.value === 'custom' ? span : null
  filters.value = { ...filters.value, start_date: span.start, end_date: span.end }
  granularity.value = defaultGran(rangeId.value, span)
}
/**
 * Past midnight "today", the last 7 and the last 30 days move to the new date (a span the user chose stays); the
 * granularity stays as chosen. True when the dates moved: the lists then go back to their first page.
 */
function followCalendar(): boolean {
  const today = localDate(new Date())
  if (today === todayDate.value) return false
  todayDate.value = today
  if (rangeId.value === 'custom') return false
  const span = spanOf(rangeId.value, new Date())
  startDate.value = span.start
  endDate.value = span.end
  filters.value = { ...filters.value, start_date: span.start, end_date: span.end }
  pagination.page = 1
  errorPage.value = 1
  return true
}
function setRange(r: RangeId) {
  if (r === rangeId.value) return
  insightMode.value = 'morph'
  applyDates(spanOf(r, new Date()), r)
  applyFilters()
}
function applyCustom(span: DateSpan) {
  insightMode.value = 'morph'
  applyDates(span)
  applyFilters()
}
function setGran(g: Gran) {
  // The last 24 hours read by the hour only (by day they would be two calendar days), as on the dashboard.
  if (g === granularity.value || rangeId.value === 'h24') return
  insightMode.value = 'morph'
  granularity.value = g
  void loadChartData()
  void loadYesterday()
}

/* ---------------- insight paper ---------------- */
const insightMetric = ref<InsightMetric>('tokens')
const insightMode = ref<MorphMode>('grow')
const insightRoll = ref(false)
function setInsightMetric(m: InsightMetric) {
  insightMode.value = 'morph'
  insightMetric.value = m
}
/** A model or a group row of the distribution filters the list (again: clears it). */
function filterFromInsight(f: { model?: string; group_id?: number }) {
  insightMode.value = 'morph'
  if ('model' in f) filters.value = { ...filters.value, model: f.model }
  if ('group_id' in f) filters.value = { ...filters.value, group_id: f.group_id }
  applyFilters()
}

const activeTab = ref<'usage' | 'errors'>('usage')
const errorViewEnabled = computed(() => appStore.cachedPublicSettings?.allow_user_view_error_requests ?? false)
const detailTabs = computed(() => [
  { value: 'usage', label: t('usage.tabs.usage') },
  { value: 'errors', label: t('usage.tabs.errors') },
])

const filters = ref<UsageQueryParams>({
  start_date: startDate.value,
  end_date: endDate.value,
  request_type: undefined,
  native_compaction_v2: null,
  billing_type: null,
  billing_mode: null,
})
// The link-settable filter (?model=, the dashboard's) keeps the URL in step (R18 fix: a cleared one came back on reload).
useQuerySync(() => ({ model: filters.value.model }))

const pagination = reactive({
  page: 1,
  page_size: getPersistedPageSize(),
  total: 0,
})
const sortState = reactive({
  sort_by: 'created_at',
  sort_order: 'desc' as 'asc' | 'desc',
})
/** The sort the list is requested with: the table's headers follow it (DataTable's page-owned sort). */
const tableSort = computed(() => ({ key: sortState.sort_by, order: sortState.sort_order }))

const requestTypeOptions = computed<SelectOption[]>(() => [
  { value: null, label: t('admin.usage.allTypes') },
  { value: 'ws_v2', label: t('usage.ws') },
  { value: 'live', label: t('usage.live') },
  { value: 'stream', label: t('usage.stream') },
  { value: 'sync', label: t('usage.sync') },
])
const compactionOptions = computed<SelectOption[]>(() => [
  { value: null, label: t('usage.allCompactionTypes') },
  { value: true, label: t('usage.compactionOnly') },
])
// 订阅功能关闭后只剩余额计费，「计费类型」筛选（余额/订阅）失去意义，整块隐藏。
const subscriptionFeatureEnabled = computed(() => resolveFeatureFlag(appStore.cachedPublicSettings, FeatureFlags.subscription))
const billingTypeOptions = computed<SelectOption[]>(() => [
  { value: null, label: t('admin.usage.allBillingTypes') },
  { value: 0, label: t('admin.usage.billingTypeBalance') },
  { value: 1, label: t('admin.usage.billingTypeSubscription') },
])
const billingModeOptions = computed<SelectOption[]>(() => [
  { value: null, label: t('admin.usage.allBillingModes') },
  { value: 'token', label: t('admin.usage.billingModeToken') },
  { value: 'per_request', label: t('admin.usage.billingModePerRequest') },
  { value: 'image', label: t('admin.usage.billingModeImage') },
  { value: 'video', label: t('admin.usage.billingModeVideo') },
])

const apiKeys = ref<ApiKey[]>([])
const groups = ref<Group[]>([])
const modelOptionValues = ref<string[]>([])

const apiKeyOptions = computed<SelectOption[]>(() => [
  { value: null, label: t('usage.allApiKeys') },
  ...apiKeys.value.map((key) => ({ value: key.id, label: key.name })),
])
const groupOptions = computed<SelectOption[]>(() => [
  { value: null, label: t('admin.usage.allGroups') },
  ...groups.value.map((group) => ({ value: group.id, label: group.name })),
])
const modelOptions = computed<SelectOption[]>(() => [
  { value: null, label: t('admin.usage.allModels') },
  ...modelOptionValues.value.map((model) => ({ value: model, label: model })),
])

const normalizedFilters = computed<UsageQueryParams>(() => {
  const requestType = filters.value.request_type
  const legacyStream = requestType ? requestTypeToLegacyStream(requestType) : filters.value.stream
  return {
    ...filters.value,
    start_date: startDate.value,
    end_date: endDate.value,
    stream: legacyStream === null ? undefined : legacyStream,
  }
})

const buildUsageListParams = (page: number, pageSize: number): UsageQueryParams => ranged({
  page,
  page_size: pageSize,
  ...normalizedFilters.value,
  sort_by: sortState.sort_by,
  sort_order: sortState.sort_order,
})

/*
 * Round 19: the records are a live table in log mode, as on the admin page (until round 19 the automatic refresh put a
 * whole new page in every 30 s). With auto refresh on, the current page is read again every 30 s and merged by id: on
 * page 1, newest first, with the list's top in view, new records come in at the top; anywhere else they are only
 * counted, and the pill takes them in. The insight and the error list are tasks on the same scheduler: one timer for
 * the page, nothing while the tab is hidden, one catch-up when it shows. Auto refresh off pauses the scheduler; a load
 * (a filter, a page, a sort, the manual refresh) still reads at once. Leaving the page aborts what is in flight.
 */
const usageTableRef = ref<InstanceType<typeof UsageTable> | null>(null)
/**
 * Round 20 (decision 2): the query the rows on screen answer (filters, range, page, size, order), set with the answer
 * that brings them. The table holds the reader's place through rows for the same query (a refresh) and starts from the
 * top for another one, also when a refresh leaves none of the old records.
 */
const usageListQuery = () => JSON.stringify([normalizedFilters.value, rangeId.value, pagination.page, pagination.page_size, sortState.sort_by, sortState.sort_order])
const usageAnswerQuery = ref<string | null>(null)
const liveLogs = useLiveTable<UsageLog>({
  getId: (row) => row.id,
  // Read-only records whose nested values are only replaced whole (round 11, G4): reactive by top-level field.
  shallowRows: true,
  fetchPage: async (signal) => {
    const query = usageListQuery()
    const res = await usageAPI.query(buildUsageListParams(pagination.page, pagination.page_size), { signal })
    // The engine aborts what a newer load replaces: an answer that comes back unaborted is the one it takes.
    if (!signal.aborted) usageAnswerQuery.value = query
    return { items: res.items, total: res.total }
  },
  membershipIntervalMs: REFRESH_MS,
  membershipActive: () => activeTab.value === 'usage',
  tail: {
    enabled: () => pagination.page === 1 && sortState.sort_by === 'created_at' && sortState.sort_order === 'desc'
      && (usageTableRef.value?.isAtTop?.() ?? true),
    pageSize: () => pagination.page_size
  },
  tasks: [
    { name: 'insight', intervalMs: REFRESH_MS, run: (signal, ctx) => runInsightBeat(signal, ctx) },
    { name: 'errors', intervalMs: REFRESH_MS, run: (signal, ctx) => runErrorsBeat(signal, ctx) }
  ]
})
const { rows: usageLogs, loading, total: usageTotal, pending, pendingMore, transitioning: usageTransitioning } = liveLogs
/**
 * Round 19 fix pass (A7): the records' last check or load failed; the list keeps the rows it shows, and its head says
 * in one quiet line that they are the last ones loaded.
 */
const recordsStale = computed(() => (liveLogs.loadFailed.value || liveLogs.checkFailed.value) && usageLogs.value.length > 0)
// Auto refresh starts off here: the beats wait for it (watch(auto) below).
liveLogs.pause()
watch(usageTotal, (total) => {
  pagination.total = total
})
const newRecordsText = (n: string) => t('admin.usage.newRecords', { n })
const showLogsError = (error: unknown) => {
  console.error('Failed to load usage logs:', error)
  appStore.showError(t('usage.failedToLoad'))
}
/** An active load: the rows stay on screen until the new page replaces them; a newer load aborts it. */
const loadLogs = () => liveLogs.reload().catch(showLogsError)
const applyPending = () => liveLogs.applyPending().catch(showLogsError)

/*
 * Round 19 (R8, R10): the insight's reads. The query a panel shows is the filters and the range (the last 24 hours'
 * exact times move with every read and are left out). A read with another query replaces the one on the wire, and
 * leaving the page aborts it; an equal answer keeps what is on screen (no re-render); a failed refresh of the query on
 * screen keeps its data and marks the panel, while a new query that fails shows no figures of another one.
 *
 * Round 19 fix pass: each slot is keyed by that query, so a read identical to the one on its way joins it (A5: two
 * refreshes ask once). An automatic read (`auto`, the scheduler's beat) waits for a scroll to stop before it writes
 * (≤ 1 s), writes nothing once its run was aborted, leaves a read already on its way for the same query to that read's
 * caller, and hands its failure back to the run (A3): readInsight then backs the beat off, and takes a read that failed
 * for good (a 4xx other than 408 / 429) off the automatic refresh until a manual read or a new query.
 */
type AutoRead = { signal: AbortSignal; settled: () => Promise<void> }
/** An automatic answer may be written: once the scroll stopped, and only while its run was not aborted. */
const mayWrite = async (auto?: AutoRead) => {
  if (!auto) return true
  await auto.settled()
  return !auto.signal.aborted
}
const queryKey = () => JSON.stringify([normalizedFilters.value, rangeId.value])
/** A slot key: the resource and the query its panel shows (no rolling window times). */
const readKey = (resource: string, extra: Record<string, unknown> = {}) =>
  resourceKey(resource, { filters: normalizedFilters.value, range: rangeId.value, ...extra })
/** The stats belong to the filters they were read for: a new filter's failed read clears the last figures and says so. */
const statsFailed = ref(false)
const statsSlot = useRequestSlot<UsageStatsResponse>()
let statsShownFor = ''
/** Resolves to the read's failure (the latest read's only), else undefined. */
const loadStats = async (auto?: AutoRead): Promise<unknown> => {
  const slotKey = readKey('usage/stats')
  if (auto && statsSlot.key === slotKey) return // the read on its way is this one
  const seq = ++statsReqSeq
  const key = queryKey()
  try {
    const ask = ranged(normalizedFilters.value)
    const answer = await statsSlot.run(slotKey, (signal) => usageAPI.getStats(ask, undefined, { signal }))
    if (!answer || seq !== statsReqSeq || !(await mayWrite(auto)) || seq !== statsReqSeq) return
    const stats = answer.value
    if (!sameValue(usageStats.value, stats)) usageStats.value = stats
    if (!sameValue(inboundEndpointStats.value, stats.endpoints || [])) inboundEndpointStats.value = stats.endpoints || []
    statsFailed.value = false
    statsShownFor = key
  } catch (error) {
    if (seq !== statsReqSeq || auto?.signal.aborted) return
    console.error('Failed to load usage stats:', error)
    if (statsShownFor !== key) {
      usageStats.value = null
      inboundEndpointStats.value = []
      statsShownFor = ''
    }
    statsFailed.value = true
    return error
  }
}

const modelSlot = useRequestSlot<Awaited<ReturnType<typeof usageAPI.getDashboardModels>>>()
let modelsShownFor = ''
/** The model distribution's last read failed (round 19 fix pass, A7: the panel says so while it keeps the rows). */
const modelsFailed = ref(false)
const loadModelStats = async (auto?: AutoRead): Promise<unknown> => {
  const slotKey = readKey('usage/models', { model_source: 'requested' })
  if (auto && modelSlot.key === slotKey) return
  const seq = ++modelStatsReqSeq
  const key = queryKey()
  modelStatsLoading.value = true
  try {
    const ask = ranged({
      ...normalizedFilters.value,
      model_source: 'requested' as const,
    })
    const answer = await modelSlot.run(slotKey, (signal) => usageAPI.getDashboardModels(ask, { signal }))
    if (!answer || seq !== modelStatsReqSeq || !(await mayWrite(auto)) || seq !== modelStatsReqSeq) return
    const response = answer.value
    if (!sameValue(requestedModelStats.value, response.models || [])) requestedModelStats.value = response.models || []
    modelsShownFor = key
    modelsFailed.value = false
    refreshModelOptions(response.models || [])
  } catch (error) {
    if (seq !== modelStatsReqSeq || auto?.signal.aborted) return
    console.error('Failed to load model stats:', error)
    if (modelsShownFor !== key) {
      requestedModelStats.value = []
      modelsShownFor = ''
    }
    modelsFailed.value = true
    return error
  } finally {
    if (seq === modelStatsReqSeq) modelStatsLoading.value = false
  }
}

/** The trend's and the groups' last read failed: each panel says so on its own (round 17 review). */
const trendFailed = ref(false)
const groupsFailed = ref(false)
type Snapshot = Awaited<ReturnType<typeof usageAPI.getDashboardSnapshotV2>>
const trendSlot = useRequestSlot<Snapshot>()
const groupSlot = useRequestSlot<Snapshot>()
let trendShownFor = ''
let groupsShownFor = ''
const loadChartData = async (auto?: AutoRead): Promise<unknown> => {
  /*
   * The last 24 hours: the trend keeps whole-hour buckets as the dashboard does (from the date of the oldest of the 24
   * hours to today by the hour, read now; the insight keeps the last 24), while the group distribution reads the rolling
   * window as the figures do. Two reads then, each committed as soon as it answers, in its own handler (round 17
   * review): a trend that has answered shows while the groups are still on their way, and one failing leaves the
   * other's answer in place and marks only its own panel. A calendar range reads both in one request: its failure is
   * both panels' failure, and both say so.
   */
  const rolling = rangeId.value === 'h24'
  const days = rolling ? spanOf('h24', new Date()) : { start: startDate.value, end: endDate.value }
  const trendKey = readKey('usage/trend', { start: days.start, end: days.end, gran: rolling ? 'hour' : granularity.value })
  const groupsKey = readKey('usage/groups')
  if (auto && (trendSlot.key === trendKey || (rolling && groupSlot.key === groupsKey))) return
  const seq = ++chartReqSeq
  const key = JSON.stringify([queryKey(), granularity.value])
  chartsLoading.value = true
  const live = () => seq === chartReqSeq
  const commitGroups = (groups: GroupStat[] | undefined) => {
    if (!sameValue(groupStats.value, groups || [])) groupStats.value = groups || []
    groupsFailed.value = false
    groupsShownFor = key
  }
  const failGroups = () => {
    if (groupsShownFor !== key) {
      groupStats.value = []
      groupsShownFor = ''
    }
    groupsFailed.value = true
  }
  const trendAsk = {
    ...normalizedFilters.value,
    start_date: days.start,
    end_date: days.end,
    granularity: rolling ? 'hour' as const : granularity.value,
    include_trend: true,
    include_model_stats: false,
    include_group_stats: !rolling,
  }
  const trendDone = trendSlot.run(trendKey, (signal) => usageAPI.getDashboardSnapshotV2(trendAsk, { signal })).then(
    async (result): Promise<unknown> => {
      if (!result || !live() || !(await mayWrite(auto)) || !live()) return
      const answer = result.value
      loadedAt.value = Date.now()
      if (!sameValue(trendData.value, answer.trend || [])) trendData.value = answer.trend || []
      generatedAt.value = answer.generated_at ?? generatedAt.value
      trendFailed.value = false
      trendShownFor = key
      if (!rolling) commitGroups(answer.groups)
    },
    (error): unknown => {
      if (!live() || auto?.signal.aborted) return
      console.error('Failed to load the usage trend:', error)
      if (trendShownFor !== key) {
        trendData.value = []
        trendShownFor = ''
      }
      trendFailed.value = true
      if (!rolling) failGroups()
      return error
    }
  )
  const groupsAsk = ranged({ ...normalizedFilters.value, include_trend: false, include_model_stats: false, include_group_stats: true })
  const readGroups = async (): Promise<unknown> => {
    try {
      const result = await groupSlot.run(groupsKey, (signal) => usageAPI.getDashboardSnapshotV2(groupsAsk, { signal }))
      if (result && live() && (await mayWrite(auto)) && live()) commitGroups(result.value.groups)
    } catch (error) {
      if (!live() || auto?.signal.aborted) return
      console.error('Failed to load the group distribution:', error)
      failGroups()
      return error
    }
  }
  const groupsDone = rolling ? readGroups() : Promise.resolve(undefined)
  const [trendError, groupsError] = await Promise.all([trendDone, groupsDone])
  if (live()) chartsLoading.value = false
  return trendError ?? groupsError
}

/** Today by hour: yesterday's same hours, with the same filters, as the trend's dashed line. */
const ydaySlot = useRequestSlot<Awaited<ReturnType<typeof usageAPI.getDashboardTrend>>>()
let ydayShownFor = ''
const loadYesterday = async (auto?: AutoRead): Promise<unknown> => {
  if (rangeId.value !== 'today' || granularity.value !== 'hour') {
    ++ydayReqSeq
    yesterdayTrend.value = null
    ydayShownFor = ''
    return
  }
  const y = addDays(todayDate.value, -1)
  const ask = { ...normalizedFilters.value, start_date: y, end_date: y, granularity: 'hour' as const }
  const key = JSON.stringify(ask)
  if (auto && ydaySlot.key === key) return
  const seq = ++ydayReqSeq
  try {
    const answer = await ydaySlot.run(key, (signal) => usageAPI.getDashboardTrend(ask, { signal }))
    if (!answer || seq !== ydayReqSeq || !(await mayWrite(auto)) || seq !== ydayReqSeq) return
    if (!sameValue(yesterdayTrend.value, answer.value.trend || [])) yesterdayTrend.value = answer.value.trend || []
    ydayShownFor = key
  } catch (error) {
    if (seq !== ydayReqSeq || auto?.signal.aborted) return
    if (ydayShownFor !== key) yesterdayTrend.value = null
    return error
  }
}

const refreshModelOptions = (models: ModelStat[]) => {
  const current = filters.value.model
  const set = new Set(modelOptionValues.value)
  models.forEach((item) => {
    if (item.model) set.add(item.model)
  })
  if (current) set.add(current)
  modelOptionValues.value = Array.from(set).sort()
}

/*
 * Round 17 (owner: the usage pages get an RPM / TPM cell, and accepted that it ignores the page's filters): the user's
 * own last five minutes from GET /usage/rates (just the two figures: the dashboard stats would add lifetime totals and a
 * platform breakdown every 30 s). It follows the insight's reads (entry, the automatic refresh, a filter change) but
 * asks at most every 20 s after the last attempt, a failed one included; the manual refresh always asks. A failed read
 * shows "unknown" rather than keep figures that no longer say "now".
 */
const myRates = ref<{ rpm: number | null; tpm: number | null } | null>(null)
const myRatesPhase = ref<'loading' | 'loaded' | 'failed'>('loading')
let myRatesAt = 0
let myRatesSeq = 0
const ratesSlot = useRequestSlot<{ rpm: number; tpm: number }>()
const RATES_KEY = 'usage/rates'
const loadMyRates = async (force = false, auto?: AutoRead): Promise<unknown> => {
  if (!force && Date.now() - myRatesAt < 20_000) return
  if (auto && ratesSlot.key === RATES_KEY) return
  myRatesAt = Date.now()
  const seq = ++myRatesSeq
  try {
    const answer = await ratesSlot.run(RATES_KEY, (signal) => usageAPI.getRates({ signal }))
    if (!answer || seq !== myRatesSeq || !(await mayWrite(auto)) || seq !== myRatesSeq) return
    const s = answer.value
    const next = { rpm: s.rpm ?? null, tpm: s.tpm ?? null }
    if (!sameValue(myRates.value, next)) myRates.value = next
    myRatesPhase.value = 'loaded'
  } catch (error) {
    if (seq !== myRatesSeq || auto?.signal.aborted) return
    // myRatesAt stays: the throttle holds after a failure too
    myRates.value = null
    myRatesPhase.value = 'failed'
    console.error('Failed to load my RPM / TPM:', error)
    return error
  }
}

/** When the insight was last asked for, and for which query (the beat after a load skips a read it would repeat). */
let insightReadFor = ''
let insightReadAt = Number.NEGATIVE_INFINITY
type InsightRead = 'stats' | 'models' | 'charts' | 'yday' | 'rates'
/** Reads a permanent failure took off the automatic refresh, until a manual read or a new query (round 19 fix, A3). */
const parkedReads = new Set<InsightRead>()
let parkedFor = ''
const readInsight = async (auto?: AutoRead) => {
  const readFor = JSON.stringify([queryKey(), granularity.value])
  insightReadFor = readFor
  insightReadAt = clock()
  if (!auto || parkedFor !== readFor) parkedReads.clear()
  parkedFor = readFor
  // An aborted automatic run writes nothing: the run after the load that aborted it reads again (it would skip a read
  // made within the beat), and the rates' throttle does not hold that read back either.
  auto?.signal.addEventListener('abort', () => {
    if (insightReadFor === readFor) insightReadFor = ''
    myRatesAt = 0
  }, { once: true })
  const reads: Record<InsightRead, () => Promise<unknown>> = {
    stats: () => loadStats(auto),
    models: () => loadModelStats(auto),
    charts: () => loadChartData(auto),
    yday: () => loadYesterday(auto),
    rates: () => loadMyRates(false, auto)
  }
  const names = (Object.keys(reads) as InsightRead[]).filter((name) => !(auto && parkedReads.has(name)))
  const errors = await Promise.all(names.map((name) => reads[name]()))
  if (!auto) return
  let retry: unknown
  names.forEach((name, i) => {
    const error = errors[i]
    if (error === undefined) return
    if (isDeterministicFailure(error)) parkedReads.add(name)
    else retry ??= error
  })
  // A failure worth retrying goes to the scheduler: the beat backs off (≥ Retry-After).
  if (retry !== undefined) throw retry
}
const loadInsight = () => {
  void readInsight()
}

const applyFilters = () => {
  pagination.page = 1
  openRow.value = null
  void loadLogs()
  loadInsight()
  resetErrorRows()
}

const refreshData = () => {
  insightMode.value = 'morph'
  followCalendar()
  // Round 19: the same query read again (stale while revalidate): the rows stay undimmed, only the progress bar runs
  void liveLogs.reload({ revalidate: true }).catch(showLogsError)
  void loadMyRates(true)
  loadInsight()
  if (activeTab.value === 'errors') void loadErrors()
}

const resetFilters = () => {
  // Back to the default range, the last 24 hours (round 17)
  applyDates(spanOf(DEFAULT_RANGE, new Date()), DEFAULT_RANGE)
  filters.value = {
    start_date: startDate.value,
    end_date: endDate.value,
    request_type: undefined,
    native_compaction_v2: null,
    billing_type: null,
    billing_mode: null,
  }
  applyFilters()
  if (activeTab.value === 'errors') {
    errorFilter.value = { model: '', category: '', api_key_id: null, status_code: null }
    applyErrorFilters()
  }
}

const handlePageChange = (page: number) => {
  pagination.page = page
  openRow.value = null
  void loadLogs()
}

const handlePageSizeChange = (pageSize: number) => {
  pagination.page_size = pageSize
  pagination.page = 1
  openRow.value = null
  void loadLogs()
}

const handleSort = (key: string, order: 'asc' | 'desc') => {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  void loadLogs()
}

const handleIpGeoBatchFailed = () => {
  appStore.showError(t('usage.ipGeo.batchFailed'))
}

const exportPanel = ref<InstanceType<typeof UsageExportTasks> | null>(null)
const exportToCSV = async () => {
  await exportPanel.value?.create({ ...buildUsageListParams(1, 100) })
}

/* ---------------- bar: stamp, auto refresh, filters popover, more ---------------- */
// The stamp holds its place from the first frame ("--:--"), so the bar is laid out once (pagePending.ts).
const stamp = computed(() => ({ time: generatedAt.value ? (hhmm(generatedAt.value) ?? '') : STAMP_PENDING, tip: t('admin.insight.stampTip') }))
const auto = ref(false)
/**
 * The error list the automatic refresh skipped while its tab was not shown reads again when the tab shows (the records
 * do so on their own: the live table runs its check at once when their tab is back).
 */
const staleLists = new Set<'errors'>()
/*
 * Round 19: the automatic refresh's runs on the page's scheduler (until round 19 a 30 s setInterval). The insight task
 * also runs after every load of the records: there it reads only when the query moved (a filter, the range) or its
 * last read is a beat old, not on a page turn or a sort.
 */
async function runInsightBeat(signal: AbortSignal, ctx: RunContext) {
  if (ctx.auto && followCalendar()) {
    // Past midnight a relative range moves to the new date: the lists go back to their first page, and that load's
    // own insight run reads the new range.
    void loadLogs()
    if (activeTab.value === 'errors') void loadErrors()
    return IDLE
  }
  if (JSON.stringify([queryKey(), granularity.value]) === insightReadFor && clock() - insightReadAt < REFRESH_MS - 1000) return IDLE
  if (ctx.auto) {
    insightMode.value = 'none'
    insightRoll.value = !isMotionReduced()
  }
  await readInsight(ctx.auto ? { signal, settled: ctx.settled } : undefined)
}
/**
 * The error list on the beat: read while its tab is shown, else only marked to read when it shows. Round 19 fix pass
 * (A3): its failure goes to the scheduler (the beat backs off); a permanent one takes it off the beat until a manual
 * read of the list (loadErrors parks it).
 */
async function runErrorsBeat(signal: AbortSignal, ctx: RunContext) {
  if (!ctx.auto) return IDLE // a load of the records leaves the error list as it is
  if (activeTab.value === 'errors') {
    if (errorsParked) return IDLE
    const error = await loadErrors({ signal, settled: ctx.settled })
    if (error !== undefined) throw error
    return
  }
  if (errorRows.value.length) staleLists.add('errors')
  return IDLE
}
/** The page showing again after midnight: a relative range reads the new date. */
function onVisible() {
  if (document.visibilityState !== 'visible' || !followCalendar()) return
  void loadLogs()
  loadInsight()
  if (activeTab.value === 'errors') void loadErrors()
  else if (errorRows.value.length) staleLists.add('errors')
}
watch(auto, (on) => {
  if (on) liveLogs.resume()
  else liveLogs.pause()
})
const filterBtn = ref<InstanceType<typeof UiButton> | null>(null)
const filterAnchor = computed(() => (filterBtn.value?.$el as HTMLElement | undefined) ?? null)
const filterOpen = ref(false)
const barMoreBtn = ref<InstanceType<typeof UiButton> | null>(null)
const barMoreAnchor = computed(() => (barMoreBtn.value?.$el as HTMLElement | undefined) ?? null)
const barMoreOpen = ref(false)
const barMoreItems = computed<MenuItem[]>(() => [
  { key: 'reset', label: t('common.reset'), icon: 'refresh' as const },
  ...(activeTab.value !== 'errors'
    ? [{ key: 'export', label: exporting.value ? t('usage.exporting') : t('usage.exportCsv'), icon: 'download' as const, disabled: exporting.value }]
    : []),
])
function onBarMore(item: MenuItem) {
  if (item.key === 'reset') resetFilters()
  else if (item.key === 'export') void exportToCSV()
}

/* ---------------- request drawer ---------------- */
const insightSpan = computed(() => ({ start: startDate.value, end: endDate.value }))
const insightFilters = computed(() => ({ model: filters.value.model, group_id: filters.value.group_id }))
/*
 * Round 20 (review 3, #7): the drawer steps through the rows the table shows, which a refresh joins once measured (and
 * a scroll has ended), not through an answer the table has not shown yet.
 */
const shownLogs = computed<UsageLog[]>(() => (usageTableRef.value?.shownRows as UsageLog[] | undefined) ?? usageLogs.value)
const openList = computed(() => shownLogs.value.map(row => row.id))
const openRow = ref<UsageLog | null>(null)
const openIndex = computed(() => (openRow.value ? shownLogs.value.findIndex((r) => r.id === openRow.value!.id) : -1))
function openRequest(row: UsageLog) {
  openRow.value = row
}
function stepRequest(dir: -1 | 1) {
  const next = shownLogs.value[openIndex.value + dir]
  if (next) openRow.value = next
}
const usageRowClass = (row: UsageLog) => (openRow.value && openRow.value.id === row.id ? 'is-active' : undefined)

// Below 768px the first column is frozen as the row's identity: the API key (and the errors tab's key name) cannot be
// hidden there; from 768px they follow the saved preference as before.
const phone = usePhoneViewport()
const ALWAYS_VISIBLE_WIDE: readonly string[] = USER_USAGE_ALWAYS_VISIBLE_WIDE
const alwaysVisible = computed(() => (phone.value ? ['api_key', ...ALWAYS_VISIBLE_WIDE] : ALWAYS_VISIBLE_WIDE))

// Round 18 (G1, D4): one field a column — API 密钥 | 模型 | 入站端点 | 分组 | 类型 | Token | 费用 | 延迟 | 时间 by default, the
// rest optional. A choice saved before round 18 moves to the new keys once (usageColumns.ts).
const allColumns = computed<Column[]>(() =>
  userUsageColumns(t, { tokenSpeed: appStore.cachedPublicSettings?.user_usage_token_speed_enabled === true })
)

const toggleableColumns = computed(() => allColumns.value.filter((col) => !alwaysVisible.value.includes(col.key)))
const usageColumns = useColumnVisibility({
  keys: computed(() => toggleableColumns.value.map((col) => col.key)),
  wide: {
    storageKey: USER_USAGE_STORAGE_KEY,
    defaultVisible: USER_USAGE_DEFAULT_VISIBLE,
    migrate: versionedColumnMigration(USER_USAGE_STORAGE_KEY, USER_USAGE_VERSION_KEY, USER_USAGE_VERSION, migrateUserUsageHidden),
  },
  narrow: {
    storageKey: USER_USAGE_NARROW_STORAGE_KEY,
    defaultVisible: USER_USAGE_NARROW_DEFAULT_VISIBLE,
    migrate: versionedColumnMigration(USER_USAGE_NARROW_STORAGE_KEY, USER_USAGE_NARROW_VERSION_KEY, USER_USAGE_VERSION, migrateUserUsageHidden),
  },
})
const visibleColumns = computed(() =>
  allColumns.value.filter((col) => alwaysVisible.value.includes(col.key) || usageColumns.isVisible(col.key))
)

// 错误请求 tab 独立列设置(机制同用量列设置,存储互不影响)
const ERR_ALWAYS_VISIBLE_WIDE = ['status', 'created_at']
const errAlwaysVisible = computed(() => (phone.value ? ['key_name', ...ERR_ALWAYS_VISIBLE_WIDE] : ERR_ALWAYS_VISIBLE_WIDE))
// Round 14 hid the platform (the group capsule carries its mark); round 18 the IP's region is a column of its own.
// key 与 UserErrorRequestsTable 的列一致（同一份定义，usageColumns.ts）
const errAllColumns = computed<Column[]>(() => userErrorColumns(t))

const errToggleableColumns = computed(() =>
  errAllColumns.value.filter((col) => !errAlwaysVisible.value.includes(col.key))
)
// The errors tab keeps its own two memories; phones start from their own defaults.
const errorColumns = useColumnVisibility({
  keys: computed(() => errToggleableColumns.value.map((col) => col.key)),
  wide: {
    storageKey: USER_ERROR_STORAGE_KEY,
    defaultHidden: USER_ERROR_DEFAULT_HIDDEN,
    migrate: versionedColumnMigration(USER_ERROR_STORAGE_KEY, USER_ERROR_VERSION_KEY, USER_ERROR_VERSION, migrateUserErrorHidden),
  },
  narrow: {
    storageKey: USER_ERROR_NARROW_STORAGE_KEY,
    defaultHidden: USER_ERROR_NARROW_DEFAULT_HIDDEN,
    migrate: versionedColumnMigration(USER_ERROR_NARROW_STORAGE_KEY, USER_ERROR_NARROW_VERSION_KEY, USER_ERROR_VERSION, migrateUserErrorHidden),
  },
})
const errVisibleColumnKeys = computed(() =>
  errAllColumns.value
    .filter((col) => errAlwaysVisible.value.includes(col.key) || errorColumns.isVisible(col.key))
    .map((col) => col.key)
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
  const errors = activeTab.value === 'errors'
  const key = errors ? (errorSortBy.value === 'status_code' ? 'status' : errorSortBy.value) : sortState.sort_by
  const columns: { key: string; label: string }[] = errors ? errAllColumns.value : allColumns.value
  const column = columns.find((col) => col.key === key)
  const shown = errors ? errVisibleColumnKeys.value.includes(key) : visibleColumns.value.some((col) => col.key === key)
  if (!column || shown) return null
  return { label: column.label, order: (errors ? errorSortOrder.value : sortState.sort_order) as 'asc' | 'desc' }
})

// ---- Filters: the bar's popover from 1024px, the list's bottom sheet below (mobile list plan) ----
const [DefineFields, ReuseFields] = createReusableTemplate()
const { desktop } = useTableViewport()
const toolbarSheet = computed(() => !desktop.value)
watch(toolbarSheet, (on) => { if (on) filterOpen.value = false })
const filtersRootRef = ref<HTMLElement | null>(null)
const filtersRowRef = ref<HTMLElement | null>(null)
useFilterFocusHandoff(toolbarSheet, filtersRootRef, filtersRowRef)

const chosen = (value: unknown) => value !== null && value !== undefined && value !== ''
const optionLabel = (options: SelectOption[], value: unknown) =>
  options.find((option) => option.value === value)?.label ?? String(value)

/** The current tab's filters that are not "all" ("Filters n" counts them); the date range sits above, outside. */
const filterTags = computed<UsageFilterTag[]>(() => {
  const out: UsageFilterTag[] = []
  const add = (key: string, label: string, text: string) => out.push({ key, label, text })
  if (activeTab.value === 'errors') {
    const f = errorFilter.value
    if (chosen(f.api_key_id)) add('api_key_id', t('usage.errors.keyName'), optionLabel(errorKeyOptions.value, f.api_key_id))
    if (chosen(f.model)) add('model', t('usage.errors.model'), String(f.model))
    if (chosen(f.category)) add('category', t('usage.errors.category'), optionLabel(errorCategoryOptions.value, f.category))
    if (chosen(f.status_code)) add('status_code', t('usage.errors.status'), optionLabel(errorStatusOptions.value, f.status_code))
    return out
  }
  const f = filters.value
  if (chosen(f.api_key_id)) add('api_key_id', t('usage.apiKeyFilter'), optionLabel(apiKeyOptions.value, f.api_key_id))
  if (chosen(f.model)) add('model', t('usage.model'), String(f.model))
  if (chosen(f.group_id)) add('group_id', t('admin.usage.group'), optionLabel(groupOptions.value, f.group_id))
  if (chosen(f.request_type)) add('request_type', t('usage.type'), optionLabel(requestTypeOptions.value, f.request_type))
  if (chosen(f.native_compaction_v2)) add('native_compaction_v2', t('usage.compactionFilter'), optionLabel(compactionOptions.value, f.native_compaction_v2))
  if (subscriptionFeatureEnabled.value && chosen(f.billing_type)) add('billing_type', t('admin.usage.billingType'), optionLabel(billingTypeOptions.value, f.billing_type))
  if (chosen(f.billing_mode)) add('billing_mode', t('admin.usage.billingMode'), optionLabel(billingModeOptions.value, f.billing_mode))
  return out
})

/** Each field's "all" value, as the page's reset sets it. */
const ERROR_FILTER_DEFAULTS = { api_key_id: null, model: '', category: '', status_code: null } as const
const USAGE_FILTER_DEFAULTS: Record<string, null | undefined> = {
  api_key_id: undefined, model: undefined, group_id: undefined, request_type: undefined, native_compaction_v2: null,
  billing_type: null, billing_mode: null,
}
const clearFilterTag = (key: string) => {
  if (activeTab.value === 'errors') {
    const field = key as keyof typeof ERROR_FILTER_DEFAULTS
    errorFilter.value = { ...errorFilter.value, [field]: ERROR_FILTER_DEFAULTS[field] }
  } else {
    filters.value = { ...filters.value, [key]: USAGE_FILTER_DEFAULTS[key] }
  }
}
const applyCurrentFilters = () => (activeTab.value === 'errors' ? applyErrorFilters() : applyFilters())
const removeFilterTag = (key: string) => {
  clearFilterTag(key)
  applyCurrentFilters()
}
/*
 * Round 19: at every width, each shown column whose filter exists carries a funnel in
 * its header; the 筛选 popover in the list's head keeps only the filters without a shown column (and the errors tab's);
 * the chips in the bar still show every filter set.
 */
const HEAD_FIELDS: Record<string, string> = {
  api_key: 'api_key_id',
  model: 'model',
  group: 'group_id',
  stream: 'request_type',
  native_compaction: 'native_compaction_v2',
  billing_mode: 'billing_mode',
}
const headFields = computed(() =>
  activeTab.value === 'usage' && !toolbarSheet.value
    ? visibleColumns.value.map((col) => HEAD_FIELDS[col.key]).filter((f): f is string => !!f)
    : []
)
/** A field shows in the sheet always, in the popover unless its column's header carries it. */
const showsField = (field: string) => toolbarSheet.value || !headFields.value.includes(field)
const popHasFields = computed(() => {
  if (activeTab.value !== 'usage') return true
  const fields = [...Object.values(HEAD_FIELDS), ...(subscriptionFeatureEnabled.value ? ['billing_type'] : [])]
  return fields.some((f) => !headFields.value.includes(f))
})
const HEAD_OPTIONS: Record<string, () => SelectOption[]> = {
  api_key_id: () => apiKeyOptions.value,
  model: () => modelOptions.value,
  group_id: () => groupOptions.value,
  request_type: () => requestTypeOptions.value,
  native_compaction_v2: () => compactionOptions.value,
  billing_mode: () => billingModeOptions.value,
}
const headFilters = computed<Record<string, HeadFilterSpec> | undefined>(() => {
  if (activeTab.value !== 'usage') return undefined
  const out: Record<string, HeadFilterSpec> = {}
  for (const col of visibleColumns.value) {
    const field = HEAD_FIELDS[col.key]
    if (!field) continue
    const value = (filters.value as Record<string, unknown>)[field]
    const options = HEAD_OPTIONS[field]()
    out[col.key] = {
      active: chosen(value),
      value,
      activeText: chosen(value) ? optionLabel(options, value) : undefined,
      options: options.filter((o) => chosen(o.value)).map((o) => ({ value: o.value as string | number | boolean, label: o.label })),
    }
  }
  return out
})
const setFilter = (field: string, value: unknown) => {
  filters.value = { ...filters.value, [field]: value }
  applyFilters()
}
const onHeadPick = (columnKey: string, option: HeadFilterOption) => {
  const field = HEAD_FIELDS[columnKey]
  if (field) setFilter(field, option.value)
}
const onHeadClear = (columnKey: string) => {
  const field = HEAD_FIELDS[columnKey]
  if (field) removeFilterTag(field)
}
/** Round 19: narrow windows with a mouse retain the cell action. Touch uses the request drawer. */
const hoverPicks = useMediaQuery(HOVER_PICK_QUERY)
const cellPicks = computed<CellPicks>(() => ({
  api_key: { value: filters.value.api_key_id },
  model: { value: filters.value.model },
  group: { value: filters.value.group_id },
}))
const PICK_FIELDS: Partial<Record<CellPickKind, { field: string; of: (row: UsageLog) => unknown }>> = {
  api_key: { field: 'api_key_id', of: (row) => row.api_key_id },
  model: { field: 'model', of: (row) => row.model },
  group: { field: 'group_id', of: (row) => row.group_id ?? row.group?.id },
}
const onCellPick = (kind: CellPickKind, row: UsageLog) => {
  const pick = PICK_FIELDS[kind]
  const value = pick?.of(row)
  if (!pick || !chosen(value)) return
  if ((filters.value as Record<string, unknown>)[pick.field] === value) removeFilterTag(pick.field)
  else setFilter(pick.field, value)
}

/** "Clear all" in the sheet: the tab's chosen filters, applied once; the date range stays. */
const clearAllFilters = () => {
  for (const tag of filterTags.value) clearFilterTag(tag.key)
  applyCurrentFilters()
}

const loadApiKeys = async () => {
  const firstPage = await keysAPI.list(1, 100)
  const keys = [...firstPage.items]
  for (let page = 2; page <= firstPage.pages && keys.length > 0; page++) {
    const response = await keysAPI.list(page, 100)
    if (response.items.length === 0) break
    keys.push(...response.items)
  }
  return keys
}

const loadFilterOptions = async () => {
  try {
    const [keys, availableGroups] = await Promise.all([
      loadApiKeys(),
      userGroupsAPI.getAvailable(),
    ])
    apiKeys.value = keys
    groups.value = availableGroups
  } catch (error) {
    console.error('Failed to load usage filter options:', error)
  }
}

let errorReqSeq = 0
const resetErrorRows = () => {
  errorPage.value = 1
  staleLists.delete('errors')
  if (activeTab.value === 'errors') {
    void loadErrors()
  } else {
    errorReqSeq++
    errorLoading.value = false
    errorRows.value = []
    errorTotal.value = 0
  }
}

/** Rows, total, the failure message and loading come only from the newest error request (as the usage list). */
// Round 19 (R8, R21): a read of another query replaces the one on the wire; leaving the page aborts it. Round 19 fix
// pass: the slot is keyed by the query, so a read identical to the one on its way joins it (A5).
const errorSlot = useRequestSlot<Awaited<ReturnType<typeof usageAPI.listMyErrorRequests>>>()
/**
 * Round 19 fix pass (A3): the automatic refresh's error list. A permanent failure (a 4xx other than 408 / 429) takes it
 * off the beat until a manual read (the tab, a filter, a page, the manual refresh); a run of automatic failures says
 * so once.
 */
let errorsParked = false
let errorsNoticed = false
/** An automatic read (`auto`) resolves to the failure its run should back off on; a manual one toasts its own. */
const loadErrors = async (auto?: AutoRead): Promise<unknown> => {
  const query = {
    page: errorPage.value,
    page_size: Math.min(errorPageSize.value, ERROR_PAGE_SIZE_MAX),
    model: (errorFilter.value.model ?? '').trim() || undefined,
    category: errorFilter.value.category || undefined,
    api_key_id: errorFilter.value.api_key_id ?? undefined,
    status_code: errorFilter.value.status_code ?? undefined,
    sort_by: errorSortBy.value,
    sort_order: errorSortOrder.value,
  }
  const key = resourceKey('usage/errors', { ...query, start_date: startDate.value, end_date: endDate.value, range: rangeId.value })
  if (auto && errorSlot.key === key) return // the read on its way is this one; its caller writes
  if (!auto) errorsParked = errorsNoticed = false
  const seq = ++errorReqSeq
  errorLoading.value = true
  // The run aborted while this read is still nobody else's: the request goes with it.
  const drop = () => {
    if (seq === errorReqSeq && errorSlot.key === key) errorSlot.abort()
  }
  auto?.signal.addEventListener('abort', drop, { once: true })
  try {
    const answer = await errorSlot.run(key, (signal) => usageAPI.listMyErrorRequests({
      ...query,
      ...ranged({ start_date: startDate.value, end_date: endDate.value }),
    }, { signal }))
    if (!answer || seq !== errorReqSeq || !(await mayWrite(auto)) || seq !== errorReqSeq) return
    const resp = answer.value
    errorRows.value = resp.items
    errorTotal.value = resp.total
    if (resp.page_size > 0) errorPageSize.value = resp.page_size
    errorsNoticed = false
  } catch (error) {
    if (seq !== errorReqSeq || auto?.signal.aborted) return
    console.error('[UsageView] loadErrors failed:', error)
    if (!auto || !errorsNoticed) appStore.showError(t('usage.errors.failedToLoad'))
    if (!auto) return
    errorsNoticed = true
    if (isDeterministicFailure(error)) errorsParked = true
    else return error
  } finally {
    auto?.signal.removeEventListener('abort', drop)
    if (seq === errorReqSeq) errorLoading.value = false
  }
}

const onErrorSort = (sortBy: string, sortOrder: 'asc' | 'desc') => {
  errorSortBy.value = sortBy
  errorSortOrder.value = sortOrder
  errorPage.value = 1
  void loadErrors()
}

const onErrorPage = (page: number) => {
  errorPage.value = page
  void loadErrors()
}

const onErrorPageSize = (pageSize: number) => {
  errorPageSize.value = pageSize
  errorPage.value = 1
  void loadErrors()
}

const switchToErrors = () => {
  const reentry = activeTab.value !== 'errors'
  activeTab.value = 'errors'
  const stale = staleLists.delete('errors')
  // The rolling 24 hours have moved on since the tab was last shown: coming back reads it again, auto refresh or not,
  // as on the admin page (round 17 review).
  const rolling = rangeId.value === 'h24'
  if (stale || errorRows.value.length === 0 || (rolling && reentry)) void loadErrors()
}
// Back on the records: a check the automatic refresh held while they were away runs at once (the live table's own).
const switchToUsage = () => {
  activeTab.value = 'usage'
}

/**
 * Links from the dashboard: its dates (start_date, end_date), read back into today / 7 / 30 days or a custom span (its
 * "last 24 hours" sends its two whole dates, as its record module shows them), and a model. Without dates the page
 * keeps its default, the last 24 hours.
 */
function applyRouteQuery() {
  const q = (k: string) => (typeof route.query[k] === 'string' && route.query[k] ? (route.query[k] as string) : undefined)
  const start = q('start_date')
  const end = q('end_date')
  if (start || end) {
    const span = { start: start ?? end!, end: end ?? start! }
    applyDates(span.start <= span.end ? span : { start: span.end, end: span.start })
  }
  const model = q('model')
  if (model) filters.value = { ...filters.value, model }
}

onMounted(() => {
  document.addEventListener('visibilitychange', onVisible)
  applyRouteQuery()
  void loadFilterOptions()
  void loadLogs()
  loadInsight()
  requestAnimationFrame(() => (insightMode.value = 'morph'))
})

// The live table, its tasks and the insight's reads stop and abort with the page (round 19, R21).
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisible)
})
</script>

<style scoped>
/* Round 19 fix pass (A7): muted, on the head's own row. Written whole (the project cuts no text with an ellipsis,
   review 4 #23): short of room it wraps to a second, balanced line, still lower than the head's controls, so the rows
   below never move. */
.uu-stale {
  flex: 1 1 0;
  min-width: 8em;
  text-wrap: balance;
  line-height: 1.2;
  font-size: var(--fs-micro);
  color: var(--ink-3);
}
</style>
