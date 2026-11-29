<template>
  <component :is="isFullscreen ? 'div' : AppLayout" :class="isFullscreen ? 'ops-full' : ''">
    <PageBar
      v-if="!isFullscreen"
      :stamp="phone ? null : stamp"
      :auto-refresh="phone ? undefined : autoRefreshEnabled"
      :refresh-interval="autoRefreshIntervalMs"
      :refreshing="loading"
      @update:auto-refresh="(v: boolean) => (autoRefreshEnabled = v)"
      @refresh="refreshNow"
    >
      <template v-if="!narrow" #scope>
        <UiSegmented
          ref="scopeSeg"
          :model-value="timeRange"
          :options="rangeOptions"
          size="sm"
          :aria-label="t('admin.ops.board.range')"
          data-od-id="ops-range"
          @update:model-value="onRange"
          @click="onRangeClick"
        />
      </template>
      <template v-if="!narrow" #filters>
        <UiChip
          v-for="c in chips"
          :key="c.key"
          tone="accent"
          :label="c.label"
          :value="c.value"
          :data-od-id="`ops-chip-${c.key}`"
          @remove="c.remove"
          @click="c.pick"
        />
      </template>
      <template v-if="!narrow" #actions>
        <UiButton
          v-if="!platform && groupId == null"
          variant="ghost"
          icon="filter"
          icon-only
          :label="t('admin.ops.board.filter.title')"
          data-od-id="ops-filter"
          @click="openFilter"
        />
        <UiButton class="btn--foldable" variant="secondary" icon="shield" :label="t('admin.ops.alertRules.manage')" data-od-id="ops-alert-rules" @click="showAlertRulesCard = true" />
        <UiButton class="btn--foldable" variant="secondary" icon="cog" :label="t('common.settings')" data-od-id="ops-settings" @click="showSettingsDialog = true" />
        <UiButton variant="ghost" icon="externalLink" icon-only :label="t('admin.ops.fullscreen.enter')" data-od-id="ops-fullscreen" @click="enterFullscreen" />
      </template>
    </PageBar>

    <div class="ops-page" :class="{ 'is-skeleton': !hasLoadedOnce }">
      <div v-if="isFullscreen" class="ops-full__bar">
        <h1 class="cell-head__title">{{ t('admin.ops.title') }}</h1>
        <span class="ops-stamp">{{ windowText }}</span>
        <span class="cell-head__spacer"></span>
        <UiButton variant="secondary" icon="x" :label="t('admin.ops.fullscreen.exit')" data-od-id="ops-fullscreen-exit" @click="exitFullscreen" />
      </div>

      <!-- Below 1280 the bar has room for the title and refresh only (a phone's for the title): the rest sits here -->
      <div v-if="narrow && !isFullscreen" class="ops-mbar" data-od-id="ops-mbar">
        <!-- A phone: the range is one pill opening a menu (prototype mobile bar), then updated-at, auto and refresh -->
        <button
          v-if="phone"
          ref="rangePill"
          type="button"
          class="ops-mbar__range"
          aria-haspopup="menu"
          :aria-expanded="rangeMenuOpen"
          :aria-label="t('admin.ops.board.range')"
          data-od-id="ops-range-pill"
          @click="rangeMenuOpen = true"
        >
          {{ rangeLabel }}<Icon name="chevronDown" size="xs" />
        </button>
        <UiSegmented
          v-else
          ref="scopeSeg"
          :model-value="timeRange"
          :options="rangeOptions"
          size="sm"
          :aria-label="t('admin.ops.board.range')"
          data-od-id="ops-range"
          @update:model-value="onRange"
          @click="onRangeClick"
        />
        <span class="cell-head__spacer"></span>
        <template v-if="phone">
          <span v-if="stamp" class="ops-mbar__stamp num" :title="stamp.tip">{{ stamp.time }}</span>
          <UiSwitch
            :model-value="autoRefreshEnabled"
            :label="t('nav.autoRefreshShort')"
            :aria-label="t('common.autoRefresh.title')"
            data-od-id="ops-auto-refresh"
            @update:model-value="(v: boolean) => (autoRefreshEnabled = v)"
          />
          <UiButton
            variant="ghost"
            icon="refresh"
            icon-only
            :label="t('common.refresh')"
            :class="{ 'is-spinning': loading }"
            data-od-id="ops-refresh"
            @click="refreshNow"
          />
        </template>
        <UiButton
          v-if="!platform && groupId == null"
          variant="ghost"
          icon="filter"
          icon-only
          :label="t('admin.ops.board.filter.title')"
          data-od-id="ops-filter"
          @click="openFilter"
        />
        <UiButton
          variant="ghost"
          icon="more"
          icon-only
          :label="t('admin.ops.board.more')"
          aria-haspopup="menu"
          data-od-id="ops-more"
          @click="openMore"
        />
        <div v-if="chips.length" class="ops-mbar__chips">
          <UiChip
            v-for="c in chips"
            :key="c.key"
            tone="accent"
            :label="c.label"
            :value="c.value"
            :data-od-id="`ops-chip-${c.key}`"
            @remove="c.remove"
            @click="c.pick"
          />
        </div>
      </div>
      <UiMenu v-if="narrow" v-model:open="moreOpen" :anchor="moreAnchor" :items="moreItems" :aria-label="t('admin.ops.board.more')" @select="onMore" />
      <UiMenu
        v-if="phone"
        v-model:open="rangeMenuOpen"
        :anchor="rangePill"
        :items="rangeItems"
        placement="bottom-start"
        :aria-label="t('admin.ops.board.range')"
        @select="(it) => onRange(it.key as TimeRange)"
      />

      <p v-if="errorMessage" class="ops-banner" role="alert">{{ errorMessage }}</p>

      <template v-if="!monitoringReady">
        <section class="paper ops ops-wait" aria-hidden="true" data-od-id="ops-paper-wait"><span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span></section>
      </template>
      <template v-else>
      <section class="paper ops" data-od-id="ops-paper-main">
        <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
        <OpsKpiBand
          :overview="overview"
          :rows="rows"
          :times="times"
          :bucket-ms="bms"
          :labels="labels"
          :thresholds="metricThresholds"
          :platform="platform"
          :group-id="groupId"
          :time-range="timeRange"
          :refresh-token="dashboardRefreshToken"
          :roll="roll"
          :mode="chartMode"
          @open-request-details="handleOpenRequestDetails"
          @open-error-details="openErrorDetails"
          @open-health="openHealth"
        />
        <div class="ops-row" data-row="thr">
          <OpsThroughputCell
            :rows="rows"
            :times="times"
            :bucket-ms="bms"
            :labels="labels"
            :unit="axis.unit"
            :max-ticks="axis.maxTicks"
            :markers="markers"
            :mode="chartMode"
            :height="heights.thr"
            :by-platform="throughputTrend?.by_platform ?? []"
            :top-groups="throughputTrend?.top_groups ?? []"
            :miss="missText"
            @open-details="handleOpenRequestDetails()"
            @marker="onMarker"
            @select-platform="(p: string) => setFilter({ platform: p, groupId: null })"
            @select-group="(id: number) => setFilter({ platform: groupPlatform(id), groupId: id })"
          />
          <div ref="latRef" class="ops-fit">
            <OpsLatencyCell
              :overview="overview"
              :histogram="latencyHistogram"
              :thresholds="metricThresholds"
              :query-mode="queryMode"
              :loading="loadingLatency"
              :hist-height="176"
              :miss="missText"
              @open-request-details="handleOpenRequestDetails"
            />
          </div>
        </div>
        <div class="ops-row" data-row="err">
          <OpsErrorRateCell
            :rows="rows"
            :times="times"
            :bucket-ms="bms"
            :labels="labels"
            :unit="axis.unit"
            :max-ticks="axis.maxTicks"
            :markers="markers"
            :thresholds="metricThresholds"
            :mode="chartMode"
            :height="heights.err"
            :miss="missText"
            @open-error-details="openErrorDetails"
            @marker="onMarker"
          />
          <div ref="codesRef" class="ops-fit">
            <OpsStatusCodesCell
              :data="errorDistribution"
              :loading="loadingErrorDistribution"
              :active="codeDrawer.open ? codeDrawer.code : null"
              :miss="missText"
              @pick="openCode"
            />
          </div>
        </div>
        <div class="ops-row" data-row="sw">
          <OpsSwitchRateCell :trend="switchTrend" :scoped="!!platform || groupId != null" :mode="chartMode === 'morph' ? 'none' : chartMode" :height="heights.sw" />
          <div ref="concRef" class="ops-fit">
            <OpsConcurrencyCard
              :platform-filter="platform"
              :group-id-filter="groupId"
              :refresh-token="dashboardRefreshToken"
              @select-platform="(p: string) => setFilter({ platform: p, groupId: null })"
              @select-group="(id: number) => setFilter({ platform: groupPlatform(id), groupId: id })"
            />
          </div>
        </div>
        <OpsSystemStrip :metrics="overview?.system_metrics" :scoped="!!platform || groupId != null" />
      </section>

      <section class="paper ops2" data-od-id="ops-paper-gateway">
        <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
        <div class="ops-row" data-row="res">
          <OpsResilienceCard :refresh-token="dashboardRefreshToken" :platform="platform" :group-id="groupId" :groups="groups" />
          <OpsAlertEventsCard
            v-if="showAlertEvents"
            ref="alertsCard"
            :window="apiWindow"
            :window-text="windowText"
            :scope-text="scopeText"
            :platform="platform"
            :group-id="groupId"
            :refresh-token="dashboardRefreshToken"
            @window-events="(list) => (windowAlerts = list)"
          />
        </div>
        <OpsOpenAITokenStatsCard v-if="showOpenAITokenStats" :platform-filter="platform" :group-id-filter="groupId" :refresh-token="dashboardRefreshToken" />
        <OpsUndeliveredTable :refresh-token="dashboardRefreshToken" :groups="groups" :scoped="!!platform || groupId != null" />
        <OpsSystemLogTable :platform-filter="platform" :refresh-token="dashboardRefreshToken" />
      </section>
      </template>
    </div>

    <OpsFilterPopover
      v-model:open="filterOpen"
      :anchor="filterAnchor"
      :platform="platform"
      :group-id="groupId"
      :groups="groups"
      @pick="setFilter"
    />
    <OpsCustomRangePopover
      v-model:open="customOpen"
      :anchor="customAnchor"
      :start="customStartTime"
      :end="customEndTime"
      @apply="onCustomApply"
    />
    <OpsHealthDrawer v-model:open="healthOpen" v-model:tab="healthTab" :overview="overview" />
    <OpsCodeErrorsDrawer
      v-model:open="codeDrawer.open"
      v-model:code="codeDrawer.code"
      :codes="(errorDistribution?.items ?? []).map((x) => x.status_code)"
      :distribution="errorDistribution"
      :window="apiWindow"
      :window-text="windowText"
      :scope-text="scopeText"
      :platform="platform"
      :group-id="groupId"
      @open-error="(id: number) => openError(id, 'request')"
    />

    <!-- Settings and rules are reached from the bar only, so they stay out of fullscreen; the read-only details open
         from the board itself and mount in both. -->
    <template v-if="!isFullscreen">
      <OpsSettingsDialog :show="showSettingsDialog" @close="showSettingsDialog = false" @saved="onSettingsSaved" />

      <BaseDialog :show="showAlertRulesCard" :title="t('admin.ops.alertRules.title')" width="extra-wide" @close="showAlertRulesCard = false">
        <OpsAlertRulesCard />
      </BaseDialog>
    </template>

    <OpsErrorDetailsModal
      :show="showErrorDetails"
      :time-range="timeRange"
      :custom-start-time="customStartTime"
      :custom-end-time="customEndTime"
      :platform="platform"
      :group-id="groupId"
      :error-type="errorDetailsType"
      :resume-state="resumeListState"
      @update:show="showErrorDetails = $event"
      @open-error-detail="(id: number) => openError(id)"
    />

    <OpsErrorDetailModal v-model:show="showErrorModal" :error-id="selectedErrorId" :error-type="errorDetailsType" :back-to-list="detailReturnTarget !== null" @back="handleBackToList" />

    <OpsRequestDetailsModal
      v-model="showRequestDetails"
      :time-range="timeRange"
      :custom-start-time="customStartTime"
      :custom-end-time="customEndTime"
      :preset="requestDetailsPreset"
      :platform="platform"
      :group-id="groupId"
      :resume-state="resumeListState"
      @open-error-detail="(id: number) => openError(id)"
    />
  </component>
</template>

<script setup lang="ts">
/*
 * Ops monitoring (round-8 prototype pages/ops.js), two papers:
 *  1. the band (SLA · error rate · QPS · TPS | health) → throughput 8 | total duration 4 → error rate 8 | status codes
 *     4 → switches per hundred requests 8 | concurrency and availability 4 → system snapshot;
 *  2. gateway resilience 8 | alerts of this window 4 → OpenAI token stats (by the display setting) → undelivered
 *     requests → system logs.
 * The three time charts share the 'ops' cursor by time; the band follows it. The floating bar carries the range, the
 * platform / group chip, "updated at", auto-refresh and the page's actions. Data, cancelling and the URL are the old
 * page's: the core snapshot (with the split endpoints as fallback), the fixed 5-hour switch trend, then the latency
 * histogram and the error distribution; every panel follows one refresh token.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useDebounceFn, useIntervalFn, useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import BaseDialog from '@/components/common/BaseDialog.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import Icon from '@/components/icons/Icon.vue'
import type { MenuItem } from '@/components/ui/types'
import { crosshairGroup, type ChartMarker, type MorphMode } from '@/components/viz'
import { releaseGroup } from '@/components/viz/core/crosshair'
import { adminAPI } from '@/api'
import {
  opsAPI,
  type AlertEvent,
  type OpsDashboardOverview,
  type OpsErrorDistributionResponse,
  type OpsErrorTrendResponse,
  type OpsLatencyHistogramResponse,
  type OpsThroughputTrendResponse,
  type OpsMetricThresholds
} from '@/api/admin/ops'
import { useAdminSettingsStore, useAppStore } from '@/stores'
import OpsKpiBand from './components/OpsKpiBand.vue'
import OpsThroughputCell from './components/OpsThroughputCell.vue'
import OpsLatencyCell from './components/OpsLatencyCell.vue'
import OpsErrorRateCell from './components/OpsErrorRateCell.vue'
import OpsStatusCodesCell from './components/OpsStatusCodesCell.vue'
import OpsSwitchRateCell from './components/OpsSwitchRateCell.vue'
import OpsConcurrencyCard from './components/OpsConcurrencyCard.vue'
import OpsSystemStrip from './components/OpsSystemStrip.vue'
import OpsResilienceCard from './components/OpsResilienceCard.vue'
import OpsAlertEventsCard from './components/OpsAlertEventsCard.vue'
import OpsOpenAITokenStatsCard from './components/OpsOpenAITokenStatsCard.vue'
import OpsUndeliveredTable from './components/OpsUndeliveredTable.vue'
import OpsSystemLogTable from './components/OpsSystemLogTable.vue'
import OpsFilterPopover, { type OpsGroupOption } from './components/OpsFilterPopover.vue'
import OpsCustomRangePopover from './components/OpsCustomRangePopover.vue'
import OpsHealthDrawer, { type HealthTab } from './components/OpsHealthDrawer.vue'
import OpsCodeErrorsDrawer from './components/OpsCodeErrorsDrawer.vue'
import OpsErrorDetailModal from './components/OpsErrorDetailModal.vue'
import OpsErrorDetailsModal from './components/OpsErrorDetailsModal.vue'
import OpsRequestDetailsModal, { type OpsRequestDetailsPreset } from './components/OpsRequestDetailsModal.vue'
import OpsSettingsDialog from './components/OpsSettingsDialog.vue'
import OpsAlertRulesCard from './components/OpsAlertRulesCard.vue'
import { axisFor, bucketMs, hhmm, joinBuckets, mdhm } from './utils/opsBoard'
import { platformName } from './utils/opsNames'
import './ops.css'

const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const adminSettingsStore = useAdminSettingsStore()
const { t } = useI18n()

const opsEnabled = computed(() => adminSettingsStore.opsMonitoringEnabled)

type TimeRange = '5m' | '30m' | '1h' | '6h' | '24h' | 'custom'
const allowedTimeRanges = new Set<TimeRange>(['5m', '30m', '1h', '6h', '24h', 'custom'])

type QueryMode = 'auto' | 'raw' | 'preagg'
const allowedQueryModes = new Set<QueryMode>(['auto', 'raw', 'preagg'])

const loading = ref(true)
const hasLoadedOnce = ref(false)
const errorMessage = ref('')
const lastUpdated = ref<Date | null>(null)

const timeRange = ref<TimeRange>('1h')
const platform = ref<string>('')
const groupId = ref<number | null>(null)
const queryMode = ref<QueryMode>('auto')
const customStartTime = ref<string | null>(null)
const customEndTime = ref<string | null>(null)
const switchTrendWindowMs = 5 * 60 * 60 * 1000

const QUERY_KEYS = {
  timeRange: 'tr',
  platform: 'platform',
  groupId: 'group_id',
  queryMode: 'mode',
  fullscreen: 'fullscreen',

  // Deep links
  openErrorDetails: 'open_error_details',
  errorType: 'error_type',
  alertRuleId: 'alert_rule_id',
  openAlertRules: 'open_alert_rules'
} as const

const isApplyingRouteQuery = ref(false)
const isSyncingRouteQuery = ref(false)

/* ---------- fullscreen ---------- */
const isFullscreen = computed(() => {
  const val = route.query[QUERY_KEYS.fullscreen]
  return val === '1' || val === 'true'
})

function exitFullscreen() {
  const nextQuery = { ...route.query }
  delete nextQuery[QUERY_KEYS.fullscreen]
  router.replace({ query: nextQuery })
}

function enterFullscreen() {
  router.replace({ query: { ...route.query, [QUERY_KEYS.fullscreen]: '1' } })
}

/**
 * Esc leaves fullscreen, unless it is closing a dialog or drawer opened on the board: the layers' own Esc runs first
 * (on the document) and marks the event handled, and a layer still open says so too.
 */
function handleKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !isFullscreen.value || e.defaultPrevented) return
  if (showErrorDetails.value || showRequestDetails.value || showErrorModal.value || codeDrawer.open || healthOpen.value || customOpen.value || filterOpen.value) return
  exitFullscreen()
}

/* ---------- route query ---------- */
let dashboardFetchController: AbortController | null = null
let dashboardFetchSeq = 0

function isCanceledRequest(err: unknown): boolean {
  return !!err && typeof err === 'object' && 'code' in err && (err as Record<string, unknown>).code === 'ERR_CANCELED'
}

function abortDashboardFetch() {
  if (dashboardFetchController) {
    dashboardFetchController.abort()
    dashboardFetchController = null
  }
}

const readQueryString = (key: string): string => {
  const value = route.query[key]
  if (typeof value === 'string') return value
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
  return ''
}

const readQueryNumber = (key: string): number | null => {
  const raw = readQueryString(key)
  if (!raw) return null
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) ? n : null
}

const applyRouteQueryToState = () => {
  const nextTimeRange = readQueryString(QUERY_KEYS.timeRange)
  if (nextTimeRange && allowedTimeRanges.has(nextTimeRange as TimeRange)) timeRange.value = nextTimeRange as TimeRange
  // A custom window lives in the page, not the URL: without its start and end it is the last hour.
  if (timeRange.value === 'custom' && !(customStartTime.value && customEndTime.value)) timeRange.value = '1h'

  platform.value = readQueryString(QUERY_KEYS.platform) || ''

  const groupIdRaw = readQueryNumber(QUERY_KEYS.groupId)
  groupId.value = typeof groupIdRaw === 'number' && groupIdRaw > 0 ? groupIdRaw : null

  const nextMode = readQueryString(QUERY_KEYS.queryMode)
  if (nextMode && allowedQueryModes.has(nextMode as QueryMode)) {
    queryMode.value = nextMode as QueryMode
  } else {
    const fallback = adminSettingsStore.opsQueryModeDefault || 'auto'
    queryMode.value = allowedQueryModes.has(fallback as QueryMode) ? (fallback as QueryMode) : 'auto'
  }

  // Deep links
  const openRules = readQueryString(QUERY_KEYS.openAlertRules)
  if (openRules === '1' || openRules === 'true') showAlertRulesCard.value = true

  const ruleID = readQueryNumber(QUERY_KEYS.alertRuleId)
  if (typeof ruleID === 'number' && ruleID > 0) showAlertRulesCard.value = true

  const openErr = readQueryString(QUERY_KEYS.openErrorDetails)
  if (openErr === '1' || openErr === 'true') {
    const typ = readQueryString(QUERY_KEYS.errorType)
    errorDetailsType.value = typ === 'upstream' ? 'upstream' : 'request'
    showErrorDetails.value = true
  }
}

const buildQueryFromState = () => {
  const next: Record<string, any> = { ...route.query }
  Object.values(QUERY_KEYS).forEach((k) => {
    if (k !== QUERY_KEYS.fullscreen) delete next[k]
  })
  if (timeRange.value !== '1h' && timeRange.value !== 'custom') next[QUERY_KEYS.timeRange] = timeRange.value
  if (platform.value) next[QUERY_KEYS.platform] = platform.value
  if (typeof groupId.value === 'number' && groupId.value > 0) next[QUERY_KEYS.groupId] = String(groupId.value)
  if (queryMode.value !== 'auto') next[QUERY_KEYS.queryMode] = queryMode.value
  return next
}

const syncQueryToRoute = useDebounceFn(async () => {
  if (isApplyingRouteQuery.value) return
  const nextQuery = buildQueryFromState()
  const curr = route.query as Record<string, any>
  const nextKeys = Object.keys(nextQuery)
  const sameValues = nextKeys.length === Object.keys(curr).length && nextKeys.every((k) => String(curr[k] ?? '') === String(nextQuery[k] ?? ''))
  if (sameValues) return
  try {
    isSyncingRouteQuery.value = true
    await router.replace({ query: nextQuery })
  } finally {
    isSyncingRouteQuery.value = false
  }
}, 250)

/* ---------- data ---------- */
const overview = ref<OpsDashboardOverview | null>(null)
const metricThresholds = ref<OpsMetricThresholds | null>(null)
const throughputTrend = ref<OpsThroughputTrendResponse | null>(null)
const loadingTrend = ref(false)
const switchTrend = ref<OpsThroughputTrendResponse | null>(null)
const loadingSwitchTrend = ref(false)
const latencyHistogram = ref<OpsLatencyHistogramResponse | null>(null)
const loadingLatency = ref(false)
const errorTrend = ref<OpsErrorTrendResponse | null>(null)
const loadingErrorTrend = ref(false)
const errorDistribution = ref<OpsErrorDistributionResponse | null>(null)
const loadingErrorDistribution = ref(false)

const selectedErrorId = ref<number | null>(null)
const showErrorModal = ref(false)
const showErrorDetails = ref(false)
const errorDetailsType = ref<'request' | 'upstream'>('request')
const showRequestDetails = ref(false)
const requestDetailsPreset = ref<OpsRequestDetailsPreset>({ title: '', kind: 'all', sort: 'created_at_desc' })

// The list a single error detail came from, so "back to list" reopens it with its state.
type DetailReturnTarget = 'errorList' | 'requestList' | null
const detailReturnTarget = ref<DetailReturnTarget>(null)
const resumeListState = ref(false)

const showSettingsDialog = ref(false)
const showAlertRulesCard = ref(false)

applyRouteQueryToState()

/* ---------- auto refresh ---------- */
const showAlertEvents = ref(true)
const showOpenAITokenStats = ref(false)
const autoRefreshEnabled = ref(false)
const autoRefreshIntervalMs = ref(30000)
const autoRefreshCountdown = ref(0)
// Child panels refresh on one shared cadence.
const dashboardRefreshToken = ref(0)
/** Why the next load runs: the curves grow on entry, morph on a change, stay put on an automatic refresh. */
const reason = ref<'initial' | 'auto' | 'manual' | 'change'>('initial')

const { pause: pauseCountdown, resume: resumeCountdown } = useIntervalFn(
  () => {
    if (!autoRefreshEnabled.value || !opsEnabled.value || loading.value) return
    // A hidden tab freezes the countdown.
    if (document.hidden) return
    if (autoRefreshCountdown.value <= 0) {
      reason.value = 'auto'
      void fetchData()
      return
    }
    autoRefreshCountdown.value -= 1
  },
  1000,
  { immediate: false }
)

async function loadDashboardAdvancedSettings() {
  try {
    const settings = await opsAPI.getAdvancedSettings()
    showAlertEvents.value = settings.display_alert_events
    showOpenAITokenStats.value = settings.display_openai_token_stats
    autoRefreshEnabled.value = settings.auto_refresh_enabled
    autoRefreshIntervalMs.value = settings.auto_refresh_interval_seconds * 1000
    autoRefreshCountdown.value = settings.auto_refresh_interval_seconds
  } catch (err) {
    console.error('[OpsDashboard] Failed to load dashboard advanced settings', err)
    showAlertEvents.value = true
    showOpenAITokenStats.value = false
    autoRefreshEnabled.value = false
    autoRefreshIntervalMs.value = 30000
    autoRefreshCountdown.value = 0
  }
}

function refreshNow() {
  reason.value = 'manual'
  void fetchData()
}

/* ---------- groups, filters, range ---------- */
const groups = ref<OpsGroupOption[]>([])
async function loadGroups() {
  try {
    const list = await adminAPI.groups.getAll()
    groups.value = list.map((g) => ({ id: g.id, name: g.name, platform: g.platform }))
  } catch (e) {
    console.error('[OpsDashboard] Failed to load groups', e)
    groups.value = []
  }
}
const groupName = (id: number) => groups.value.find((g) => g.id === id)?.name ?? `#${id}`
const groupPlatform = (id: number) => groups.value.find((g) => g.id === id)?.platform ?? platform.value

function setFilter(v: { platform: string; groupId: number | null }) {
  reason.value = 'change'
  platform.value = v.platform || ''
  groupId.value = v.groupId
}

// A platform that does not own the chosen group drops the group.
watch(platform, (p) => {
  if (!p || groupId.value == null) return
  const g = groups.value.find((x) => x.id === groupId.value)
  if (g && g.platform !== p) groupId.value = null
})

const filterOpen = ref(false)
const filterAnchor = ref<HTMLElement | null>(null)
function openFilter(e: MouseEvent) {
  filterAnchor.value = (e.currentTarget as HTMLElement) ?? null
  filterOpen.value = true
}

/** The custom window and the group or platform filter, as removable chips (in the bar, or the phone's tool row) */
const chips = computed(() => {
  const out: Array<{ key: string; label?: string; value: string; remove: () => void; pick?: (e: MouseEvent) => void }> = []
  if (timeRange.value === 'custom' && customStartTime.value && customEndTime.value) {
    out.push({ key: 'custom', value: `${mdhm(customStartTime.value)}–${mdhm(customEndTime.value)}`, remove: () => onRange('1h') })
  }
  if (groupId.value != null) {
    out.push({ key: 'group', label: t('admin.ops.board.filter.group'), value: groupName(groupId.value), remove: () => (groupId.value = null), pick: openFilter })
  } else if (platform.value) {
    out.push({ key: 'platform', label: t('admin.ops.board.filter.platform'), value: platformName(platform.value), remove: () => setFilter({ platform: '', groupId: null }), pick: openFilter })
  }
  return out
})

/* ---------- below 1280 the bar keeps the title and refresh, below 768 the title only; the rest is in the page's tool
   row and its "more" menu (the bar measured: the range, filter and actions fit beside the shell's tools from 1280) ---------- */
const narrow = useMediaQuery('(max-width: 1279.98px)')
const phone = useMediaQuery('(max-width: 767.98px)')
const moreOpen = ref(false)
const moreAnchor = ref<HTMLElement | null>(null)
const moreItems = computed<MenuItem[]>(() => [
  { key: 'rules', label: t('admin.ops.alertRules.manage'), icon: 'shield' },
  { key: 'settings', label: t('common.settings'), icon: 'cog' },
  { key: 'fullscreen', label: t('admin.ops.fullscreen.enter'), icon: 'externalLink' }
])
const rangePill = ref<HTMLElement | null>(null)
const rangeMenuOpen = ref(false)
const rangeLabel = computed(() => rangeOptions.value.find((o) => o.value === timeRange.value)?.label ?? timeRange.value)
const rangeItems = computed<MenuItem[]>(() => rangeOptions.value.map((o) => ({ key: o.value, label: o.label, checked: o.value === timeRange.value })))
function openMore(e: MouseEvent) {
  moreAnchor.value = e.currentTarget as HTMLElement
  moreOpen.value = true
}
function onMore(item: MenuItem) {
  if (item.key === 'rules') showAlertRulesCard.value = true
  else if (item.key === 'settings') showSettingsDialog.value = true
  else enterFullscreen()
}

const rangeOptions = computed(() => [
  { value: '5m' as TimeRange, label: '5m' },
  { value: '30m' as TimeRange, label: '30m' },
  { value: '1h' as TimeRange, label: '1h' },
  { value: '6h' as TimeRange, label: '6h' },
  { value: '24h' as TimeRange, label: '24h' },
  { value: 'custom' as TimeRange, label: t('admin.ops.timeRange.custom') }
])
const scopeSeg = ref<{ $el: HTMLElement } | null>(null)
const customOpen = ref(false)
const customAnchor = ref<HTMLElement | null>(null)

function onRange(v: TimeRange) {
  if (v === 'custom') {
    const root = scopeSeg.value?.$el as HTMLElement | undefined
    customAnchor.value = root?.querySelector<HTMLElement>('.seg__opt[data-value="custom"]') ?? root ?? rangePill.value
    customOpen.value = true
    return
  }
  reason.value = 'change'
  customStartTime.value = null
  customEndTime.value = null
  timeRange.value = v
}

/** Pressing the chosen "custom" again (mouse, Enter or Space) reopens its window to edit it. */
function onRangeClick(e: MouseEvent) {
  const opt = (e.target as Element | null)?.closest<HTMLElement>('.seg__opt[data-value="custom"]')
  if (!opt || timeRange.value !== 'custom') return
  customAnchor.value = opt
  customOpen.value = true
}

function onCustomApply(start: string, end: string) {
  reason.value = 'change'
  // Start and end first, so the load that the range change starts already has them.
  customStartTime.value = start
  customEndTime.value = end
  timeRange.value = 'custom'
}

/* ---------- details ---------- */
function handleOpenRequestDetails(preset?: OpsRequestDetailsPreset) {
  const basePreset: OpsRequestDetailsPreset = { title: t('admin.ops.requestDetails.title'), kind: 'all', sort: 'created_at_desc' }
  requestDetailsPreset.value = { ...basePreset, ...(preset ?? {}) }
  if (!requestDetailsPreset.value.title) requestDetailsPreset.value.title = basePreset.title
  showErrorDetails.value = false
  showErrorModal.value = false
  showRequestDetails.value = true
}

function openErrorDetails(kind: 'request' | 'upstream') {
  errorDetailsType.value = kind
  showRequestDetails.value = false
  showErrorModal.value = false
  showErrorDetails.value = true
}

function openError(id: number, kind?: 'request' | 'upstream') {
  if (kind) errorDetailsType.value = kind
  selectedErrorId.value = id
  detailReturnTarget.value = showRequestDetails.value ? 'requestList' : showErrorDetails.value ? 'errorList' : null
  showErrorDetails.value = false
  showRequestDetails.value = false
  showErrorModal.value = true
}

// Back from a single error to the list it came from, its filters and page kept.
function handleBackToList() {
  const target = detailReturnTarget.value
  resumeListState.value = true
  if (target === 'requestList') {
    showErrorModal.value = false
    showErrorDetails.value = false
    showRequestDetails.value = true
  } else if (target === 'errorList') {
    showErrorModal.value = false
    showRequestDetails.value = false
    showErrorDetails.value = true
  }
  detailReturnTarget.value = null
  // The lists read resumeState on this show change; reset it so a later manual open starts fresh.
  window.setTimeout(() => {
    resumeListState.value = false
  }, 0)
}

const healthOpen = ref(false)
const healthTab = ref<HealthTab>('diagnosis')
function openHealth(tab: HealthTab) {
  healthTab.value = tab
  healthOpen.value = true
}

const codeDrawer = reactive<{ open: boolean; code: number | null }>({ open: false, code: null })
function openCode(code: number) {
  codeDrawer.code = code
  codeDrawer.open = true
}

/* ---------- alerts on the time axis ---------- */
const alertsCard = ref<{ openDetail: (e: AlertEvent) => void } | null>(null)
const windowAlerts = ref<AlertEvent[]>([])
const markers = computed<ChartMarker[]>(() => {
  const ov = overview.value
  if (!ov) return []
  const a = Date.parse(ov.start_time)
  const b = Date.parse(ov.end_time)
  const out: ChartMarker[] = []
  for (const ev of windowAlerts.value) {
    const f = Date.parse(ev.fired_at)
    if (f >= a && f < b) out.push({ ts: f, tone: 'err', id: ev.id, kind: 'fired', label: `${t('admin.ops.board.alert.fired')} · ${ev.title ?? ''}`, ev })
    if (ev.resolved_at) {
      const r = Date.parse(ev.resolved_at)
      if (r >= a && r < b) out.push({ ts: r, tone: 'ok', id: ev.id, kind: 'resolved', label: `${t('admin.ops.board.alert.resolved')} · ${ev.title ?? ''}`, ev })
    }
  }
  return out
})
function onMarker(m: ChartMarker) {
  const ev = m.ev as AlertEvent | undefined
  if (ev) alertsCard.value?.openDetail(ev)
}

/* ---------- the board's series ---------- */
const rows = computed(() => joinBuckets(throughputTrend.value?.points, errorTrend.value?.points))
const times = computed(() => rows.value.map((r) => r.t))
const labels = computed(() => times.value.map((x) => hhmm(x)))
const bms = computed(() => bucketMs(throughputTrend.value?.bucket))
const axis = computed(() => {
  const ov = overview.value
  const span = ov ? Date.parse(ov.end_time) - Date.parse(ov.start_time) : 3600e3
  return axisFor(span)
})
const chartMode = computed<MorphMode>(() => (reason.value === 'auto' ? 'none' : reason.value === 'initial' ? 'grow' : 'morph'))
const roll = computed(() => reason.value === 'auto')
const missText = computed(() => (hasLoadedOnce.value && !loading.value && !overview.value ? t('admin.ops.board.windowMissing') : null))

const apiWindow = computed(() => {
  const ov = overview.value
  if (ov) return { start_time: ov.start_time, end_time: ov.end_time }
  const p = buildApiParams()
  return { time_range: p.time_range, start_time: p.start_time, end_time: p.end_time }
})
const windowText = computed(() => {
  const ov = overview.value
  const name = timeRange.value === 'custom' ? t('admin.ops.timeRange.custom') : t(`admin.ops.board.win.${timeRange.value}`)
  if (!ov) return name
  const a = new Date(ov.start_time)
  const b = new Date(Date.parse(ov.end_time) - 1)
  const multiDay = a.toDateString() !== b.toDateString()
  const f = (d: Date) => (multiDay ? mdhm(d.getTime()) : hhmm(d.getTime()))
  return `${name} · ${f(a)}–${f(new Date(ov.end_time))}`
})
const scopeText = computed(() => {
  if (groupId.value != null) return `${groupName(groupId.value)} · ${platformName(groupPlatform(groupId.value))}`
  return platform.value ? platformName(platform.value) : t('admin.ops.board.allSites')
})
const stamp = computed(() =>
  lastUpdated.value ? { time: stampTime(lastUpdated.value), tip: lastUpdated.value.toLocaleString() } : null
)

/* ---------- row heights: a left chart fills its row up to its right cell's natural height ---------- */
const latRef = ref<HTMLElement | null>(null)
const codesRef = ref<HTMLElement | null>(null)
const concRef = ref<HTMLElement | null>(null)
const heights = reactive({ thr: 236, err: 220, sw: 200 })
const HEAD = 56
function natural(el: HTMLElement | null): number {
  const cell = el?.firstElementChild as HTMLElement | null
  if (!cell) return 0
  let h = 0
  for (const c of Array.from(cell.children) as HTMLElement[]) {
    if (getComputedStyle(c).position !== 'absolute') h += c.offsetHeight
  }
  return h
}
function fit() {
  if (window.matchMedia('(max-width: 1023.98px)').matches) {
    heights.thr = 232
    heights.err = 220
    heights.sw = 200
    return
  }
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)))
  heights.thr = clamp(natural(latRef.value) - HEAD, 236, 340)
  heights.err = clamp(natural(codesRef.value) - HEAD, 200, 300)
  heights.sw = clamp(natural(concRef.value) - HEAD, 180, 300)
}
let ro: ResizeObserver | null = null
let fitFrame = 0

/* ---------- loading ---------- */
function buildApiParams() {
  const params: any = {
    platform: platform.value || undefined,
    group_id: groupId.value ?? undefined,
    mode: queryMode.value
  }
  if (timeRange.value === 'custom') {
    if (customStartTime.value && customEndTime.value) {
      params.start_time = customStartTime.value
      params.end_time = customEndTime.value
    } else {
      // Never send time_range=custom.
      params.time_range = '1h'
    }
  } else {
    params.time_range = timeRange.value
  }
  return params
}

function buildSwitchTrendParams() {
  const endTime = new Date()
  return {
    platform: platform.value || undefined,
    group_id: groupId.value ?? undefined,
    mode: queryMode.value,
    start_time: new Date(endTime.getTime() - switchTrendWindowMs).toISOString(),
    end_time: endTime.toISOString()
  }
}

async function refreshOverviewWithCancel(fetchSeq: number, signal: AbortSignal) {
  try {
    const data = await opsAPI.getDashboardOverview(buildApiParams(), { signal })
    if (fetchSeq !== dashboardFetchSeq) return
    overview.value = data
  } catch (err: any) {
    if (fetchSeq !== dashboardFetchSeq || isCanceledRequest(err)) return
    overview.value = null
    appStore.showError(err?.message || t('admin.ops.failedToLoadOverview'))
  }
}

async function refreshSwitchTrendWithCancel(fetchSeq: number, signal: AbortSignal) {
  loadingSwitchTrend.value = true
  try {
    const data = await opsAPI.getThroughputTrend(buildSwitchTrendParams(), { signal })
    if (fetchSeq !== dashboardFetchSeq) return
    switchTrend.value = data
  } catch (err: any) {
    if (fetchSeq !== dashboardFetchSeq || isCanceledRequest(err)) return
    switchTrend.value = null
    appStore.showError(err?.message || t('admin.ops.failedToLoadSwitchTrend'))
  } finally {
    if (fetchSeq === dashboardFetchSeq) loadingSwitchTrend.value = false
  }
}

async function refreshThroughputTrendWithCancel(fetchSeq: number, signal: AbortSignal) {
  loadingTrend.value = true
  try {
    const data = await opsAPI.getThroughputTrend(buildApiParams(), { signal })
    if (fetchSeq !== dashboardFetchSeq) return
    throughputTrend.value = data
  } catch (err: any) {
    if (fetchSeq !== dashboardFetchSeq || isCanceledRequest(err)) return
    throughputTrend.value = null
    appStore.showError(err?.message || t('admin.ops.failedToLoadThroughputTrend'))
  } finally {
    if (fetchSeq === dashboardFetchSeq) loadingTrend.value = false
  }
}

async function refreshErrorTrendWithCancel(fetchSeq: number, signal: AbortSignal) {
  loadingErrorTrend.value = true
  try {
    const data = await opsAPI.getErrorTrend(buildApiParams(), { signal })
    if (fetchSeq !== dashboardFetchSeq) return
    errorTrend.value = data
  } catch (err: any) {
    if (fetchSeq !== dashboardFetchSeq || isCanceledRequest(err)) return
    errorTrend.value = null
    appStore.showError(err?.message || t('admin.ops.failedToLoadErrorTrend'))
  } finally {
    if (fetchSeq === dashboardFetchSeq) loadingErrorTrend.value = false
  }
}

async function refreshCoreSnapshotWithCancel(fetchSeq: number, signal: AbortSignal) {
  loadingTrend.value = true
  loadingErrorTrend.value = true
  try {
    const data = await opsAPI.getDashboardSnapshotV2(buildApiParams(), { signal })
    if (fetchSeq !== dashboardFetchSeq) return
    overview.value = data.overview
    throughputTrend.value = data.throughput_trend
    errorTrend.value = data.error_trend
  } catch (err: any) {
    if (fetchSeq !== dashboardFetchSeq || isCanceledRequest(err)) return
    // The snapshot endpoint is unavailable: fall back to the split endpoints.
    await Promise.all([
      refreshOverviewWithCancel(fetchSeq, signal),
      refreshThroughputTrendWithCancel(fetchSeq, signal),
      refreshErrorTrendWithCancel(fetchSeq, signal)
    ])
  } finally {
    if (fetchSeq === dashboardFetchSeq) {
      loadingTrend.value = false
      loadingErrorTrend.value = false
    }
  }
}

async function refreshLatencyHistogramWithCancel(fetchSeq: number, signal: AbortSignal) {
  loadingLatency.value = true
  try {
    const data = await opsAPI.getLatencyHistogram(buildApiParams(), { signal })
    if (fetchSeq !== dashboardFetchSeq) return
    latencyHistogram.value = data
  } catch (err: any) {
    if (fetchSeq !== dashboardFetchSeq || isCanceledRequest(err)) return
    latencyHistogram.value = null
    appStore.showError(err?.message || t('admin.ops.failedToLoadLatencyHistogram'))
  } finally {
    if (fetchSeq === dashboardFetchSeq) loadingLatency.value = false
  }
}

async function refreshErrorDistributionWithCancel(fetchSeq: number, signal: AbortSignal) {
  loadingErrorDistribution.value = true
  try {
    const data = await opsAPI.getErrorDistribution(buildApiParams(), { signal })
    if (fetchSeq !== dashboardFetchSeq) return
    errorDistribution.value = data
  } catch (err: any) {
    if (fetchSeq !== dashboardFetchSeq || isCanceledRequest(err)) return
    errorDistribution.value = null
    appStore.showError(err?.message || t('admin.ops.failedToLoadErrorDistribution'))
  } finally {
    if (fetchSeq === dashboardFetchSeq) loadingErrorDistribution.value = false
  }
}

async function refreshDeferredPanels(fetchSeq: number, signal: AbortSignal) {
  await Promise.all([refreshLatencyHistogramWithCancel(fetchSeq, signal), refreshErrorDistributionWithCancel(fetchSeq, signal)])
}

function isOpsDisabledError(err: unknown): boolean {
  return !!err && typeof err === 'object' && 'code' in err && (err as Record<string, unknown>).code === 'OPS_DISABLED'
}

async function fetchData() {
  if (!opsEnabled.value) return

  abortDashboardFetch()
  dashboardFetchSeq += 1
  const fetchSeq = dashboardFetchSeq
  dashboardFetchController = new AbortController()

  loading.value = true
  errorMessage.value = ''
  try {
    await Promise.all([
      refreshCoreSnapshotWithCancel(fetchSeq, dashboardFetchController.signal),
      refreshSwitchTrendWithCancel(fetchSeq, dashboardFetchController.signal)
    ])
    if (fetchSeq !== dashboardFetchSeq) return

    lastUpdated.value = new Date()
    dashboardRefreshToken.value += 1
    if (autoRefreshEnabled.value) autoRefreshCountdown.value = Math.floor(autoRefreshIntervalMs.value / 1000)

    // The latency histogram and the error distribution come after the core, so it is not held up.
    void refreshDeferredPanels(fetchSeq, dashboardFetchController.signal)
  } catch (err) {
    if (!isOpsDisabledError(err)) {
      console.error('[ops] failed to fetch dashboard data', err)
      errorMessage.value = t('admin.ops.failedToLoadData')
    }
  } finally {
    if (fetchSeq === dashboardFetchSeq) {
      loading.value = false
      hasLoadedOnce.value = true
      void nextTick(fit)
    }
  }
}

// The custom window too: picking another past window while already on custom loads it.
watch(
  () => [timeRange.value, customStartTime.value, customEndTime.value, platform.value, groupId.value, queryMode.value] as const,
  () => {
    if (isApplyingRouteQuery.value) return
    if (reason.value !== 'change') reason.value = 'change'
    if (opsEnabled.value) void fetchData()
    syncQueryToRoute()
  }
)

watch(
  () => route.query,
  () => {
    if (isSyncingRouteQuery.value) return
    const prev = [timeRange.value, platform.value, groupId.value]
    isApplyingRouteQuery.value = true
    applyRouteQueryToState()
    isApplyingRouteQuery.value = false
    if (prev[0] !== timeRange.value || prev[1] !== platform.value || prev[2] !== groupId.value) {
      reason.value = 'change'
      if (opsEnabled.value) void fetchData()
    }
  }
)

/*
 * The cards that read on their own (realtime band, concurrency, resilience, alerts, token stats, undelivered, logs)
 * mount only once the settings say monitoring is on; until then the papers are a still placeholder, so a disabled
 * board sends nothing before it redirects.
 */
const monitoringReady = ref(false)

onMounted(async () => {
  window.addEventListener('keydown', handleKeydown)

  await adminSettingsStore.fetch()
  if (!adminSettingsStore.opsMonitoringEnabled) {
    // Operators cannot open /admin/settings; /admin resolves to their first permitted page.
    await router.replace(localStorage.getItem('admin_access_is_super_cached') === 'false' ? '/admin' : '/admin/settings')
    return
  }
  monitoringReady.value = true
  await nextTick()
  if (typeof ResizeObserver !== 'undefined') {
    // Measured a frame later: the charts' new heights resize the rows, which must not re-enter this observer's turn.
    ro = new ResizeObserver(() => {
      cancelAnimationFrame(fitFrame)
      fitFrame = requestAnimationFrame(fit)
    })
    for (const el of [latRef.value, codesRef.value, concRef.value]) if (el?.firstElementChild) ro.observe(el.firstElementChild)
  }

  void loadGroups()
  void loadThresholds()
  await loadDashboardAdvancedSettings()
  reason.value = 'initial'
  if (opsEnabled.value) await fetchData()
  if (autoRefreshEnabled.value) resumeCountdown()
})

async function loadThresholds() {
  try {
    metricThresholds.value = (await opsAPI.getMetricThresholds()) || null
  } catch (err) {
    console.warn('[OpsDashboard] Failed to load thresholds', err)
    metricThresholds.value = null
  }
}

async function onSettingsSaved() {
  await loadDashboardAdvancedSettings()
  void loadThresholds()
  reason.value = 'manual'
  void fetchData()
}

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
  abortDashboardFetch()
  pauseCountdown()
  ro?.disconnect()
  cancelAnimationFrame(fitFrame)
  crosshairGroup('ops').clear()
  releaseGroup('ops')
})

watch(autoRefreshEnabled, (enabled) => {
  if (enabled) {
    autoRefreshCountdown.value = Math.floor(autoRefreshIntervalMs.value / 1000)
    resumeCountdown()
  } else {
    pauseCountdown()
    autoRefreshCountdown.value = 0
  }
})

// Reload the auto-refresh settings once the settings dialog closes.
watch(showSettingsDialog, async (show) => {
  if (!show) await loadDashboardAdvancedSettings()
})
</script>
