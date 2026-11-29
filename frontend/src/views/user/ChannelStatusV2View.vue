<template>
  <AppLayout>
    <!-- The floating bar: the range, how far the data reaches, refresh. -->
    <PageBar :title="t('channelMonitorV2.title')" :stamp="stamp" :refreshing="loading || refreshing">
      <template #scope>
        <UiSegmented :model-value="filter.range" size="sm" :options="ranges" :aria-label="t('channelMonitorV2.timeRange')" data-testid="v2-range" @update:model-value="setRange" />
      </template>
      <template v-if="snapshot && !snapshot.coverage.coverage_complete && !bootstrapActive" #filters>
        <span class="ld-state v2-partial"><StatusDot tone="back" />{{ t('channelMonitorV2.partialCoverage') }}</span>
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="loading" :label="t('common.refresh')" data-testid="v2-refresh" @click="reload(false)" />
      </template>
    </PageBar>

    <div class="v2">
      <!-- First-upgrade silent backfill: shown until the 30d window is covered -->
      <div v-if="bootstrapActive" class="paper v2-boot" role="status" aria-live="polite">
        <div class="v2-boot__row">
          <span class="v2-boot__t">{{ t('channelMonitorV2.bootstrap.title') }}<UiHint :text="t('channelMonitorV2.bootstrap.description')" /></span>
          <span class="num v2-boot__p">{{ t('channelMonitorV2.bootstrap.progress', { percent: bootstrapPercent }) }}</span>
        </div>
        <div class="v2-boot__track" role="progressbar" :aria-valuenow="bootstrapPercent" aria-valuemin="0" aria-valuemax="100" :aria-label="t('channelMonitorV2.bootstrap.working')">
          <i :style="{ transform: `scaleX(${bootstrapPercent / 100})` }"></i>
        </div>
      </div>

      <!-- The overview paper: the filters and view controls, the KPI band, then the pulse matrix or the trend. -->
      <section class="paper v2-main">
        <div class="v2-tools">
          <FilterMultiSelect
            v-model="filter.platforms"
            compact
            :label="t('channelMonitorV2.filters.platform')"
            :all-label="t('channelMonitorV2.filters.allPlatforms')"
            :options="platformOptions"
          />
          <FilterMultiSelect
            v-model="selectedGroupIds"
            compact
            :label="t('channelMonitorV2.filters.group')"
            :all-label="t('channelMonitorV2.filters.allGroups')"
            :options="groupOptions"
          />
          <FilterMultiSelect
            v-model="filter.models"
            compact
            :label="t('channelMonitorV2.filters.model')"
            :all-label="t('channelMonitorV2.filters.allModels')"
            :options="modelOptions"
          />
          <button v-if="hasDimensionFilter" type="button" class="btn btn-ghost btn-sm" @click="clearDimensions">
            {{ t('channelMonitorV2.clearFilters') }}
          </button>
          <span class="v2-tools__sp"></span>
          <Select
            v-model="matrixGroupBy"
            size="sm"
            :options="matrixGroupOptions"
            :placeholder="t('channelMonitorV2.groupBy.label')"
            :aria-label="t('channelMonitorV2.groupBy.label')"
            class="v2-groupby"
          />
          <UiSegmented v-model="trendView" size="sm" :options="trendOptions" :aria-label="t('channelMonitorV2.trendView.label')" />
          <UiSegmented v-if="trendView === 'pulse'" v-model="healthMode" size="sm" :options="healthModeOptions" :aria-label="t('channelMonitorV2.healthMode.label')" />
        </div>

        <!-- Overview KPI: success · TTFT · tokens/s (optional) · cache · (+ RPM when throughput is visible) -->
        <div
          v-if="snapshot || loading"
          class="v2-kpis"
          :class="showThroughput ? 'v2-kpis--5' : 'v2-kpis--4'"
          :aria-label="t('channelMonitorV2.summaryAria')"
          :aria-busy="!snapshot"
        >
          <template v-if="snapshot">
            <MetricCell
              :label="t('channelMonitorV2.metrics.successRate')"
              :value="formatPercent(1 - snapshot.metrics.error_rate)"
              :detail="t('channelMonitorV2.metrics.errorRateValue', { value: formatPercent(snapshot.metrics.error_rate) })"
              :state="snapshot.health.error_rate"
            />
            <MetricCell
              :label="t('channelMonitorV2.metrics.ttftP50')"
              :value="formatMs(snapshot.metrics.ttft.p50_ms)"
              :detail="latencyKpiSecondary(snapshot.metrics.ttft)"
              :title="latencyDetail(snapshot.metrics.ttft)"
              :state="ttftCellState(snapshot.health.ttft, snapshot.metrics.ttft)"
            />
            <MetricCell
              v-if="showThroughput"
              :label="t('channelMonitorV2.metrics.tps')"
              :value="formatTps(snapshot.metrics.tpm)"
              :detail="t('channelMonitorV2.metrics.tpsDetail')"
              :title="exactTps(snapshot.metrics.tpm)"
            />
            <MetricCell
              :label="t('channelMonitorV2.metrics.cacheRate')"
              :value="formatPercent(snapshot.metrics.cache_rate)"
              :detail="t('channelMonitorV2.metrics.cacheDetail')"
              :state="snapshot.health.cache || snapshot.health.overall"
            />
            <MetricCell
              v-if="showThroughput"
              :label="t('channelMonitorV2.metrics.rpm')"
              :value="formatRate(snapshot.metrics.rpm)"
              :detail="t('channelMonitorV2.metrics.rpmDetail')"
              :title="exactRate(snapshot.metrics.rpm)"
            />
          </template>
          <div v-for="i in (snapshot ? 0 : showThroughput ? 5 : 4)" v-else :key="i" class="v2-kpi-skel"></div>
        </div>

        <div class="v2-chart">
          <MonitorTrendChart
            v-if="trendView === 'line'"
            :trend="snapshot?.trend || []"
            :coverage="snapshot?.coverage || null"
            :loading="loading && !snapshot"
          />
          <RelayPulseMatrix
            v-else-if="matrix"
            :rows="matrixRows"
            :coverage="matrix.coverage"
            :health-mode="healthMode"
            :show-throughput="showThroughput"
          />
          <div v-else-if="loading" class="v2-state">{{ t('common.loading') }}</div>
        </div>
      </section>

      <!-- The breakdown paper: models, error categories, the user ranking. -->
      <section class="paper v2-tabs-paper">
        <div class="v2-tabbar">
          <UiSegmented v-model="activeTab" size="sm" :options="tabs" :aria-label="t('channelMonitorV2.tabs.aria')" data-testid="v2-tabs" />
        </div>
        <div class="v2-tabbody">
          <div v-if="activeTab === 'models'" class="v2-scroll">
            <table class="v2-table">
              <thead>
                <tr>
                  <th>{{ t('channelMonitorV2.table.platformModel') }}</th>
                  <th class="is-num">{{ t('channelMonitorV2.metrics.successRate') }}</th>
                  <th class="is-num">{{ t('channelMonitorV2.metrics.ttftP50') }}</th>
                  <th v-if="showThroughput" class="is-num">{{ t('channelMonitorV2.metrics.tps') }}</th>
                  <th class="is-num">{{ t('channelMonitorV2.metrics.cacheRate') }}</th>
                  <th v-if="showThroughput" class="is-num">{{ t('channelMonitorV2.metrics.rpm') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in modelRows" :key="`${row.platform}:${row.model}`" class="is-click" tabindex="0" @click="drillModel(row)" @keydown.enter="drillModel(row)">
                  <td>
                    <div class="v2-model">
                      <i class="v2-dot" :class="MONITOR_FILL[healthBand(row.health?.score, row.health?.overall)]" aria-hidden="true"></i>
                      <div class="ld-c">
                        <span class="ld-c__p ld-c__p--strong v2-mono">{{ row.model === '__other__' ? t('channelMonitorV2.otherModels') : row.model }}</span>
                        <span class="ld-c__s">{{ row.platform }}</span>
                      </div>
                    </div>
                  </td>
                  <td class="is-num">
                    <div class="ld-c ld-c--end">
                      <span class="ld-c__p ld-num"><span :class="MONITOR_INK[healthBand(row.health?.error_rate_score, row.health?.error_rate)]">{{ formatPercent(1 - row.metrics.error_rate) }}</span></span>
                      <span class="ld-c__s">{{ t('channelMonitorV2.metrics.errorRateValue', { value: formatPercent(row.metrics.error_rate) }) }}</span>
                    </div>
                  </td>
                  <td class="is-num">
                    <div class="ld-c ld-c--end">
                      <span class="ld-c__p ld-num"><span :class="MONITOR_INK[ttftBand(row)]">{{ formatMs(row.metrics.ttft.p50_ms) }}</span></span>
                      <span class="ld-c__s">{{ latencyDetail(row.metrics.ttft) }}</span>
                    </div>
                  </td>
                  <td v-if="showThroughput" class="is-num ld-num" :title="exactTps(row.metrics.tpm)">{{ formatTps(row.metrics.tpm) }}</td>
                  <td class="is-num ld-num">{{ formatPercent(row.metrics.cache_rate) }}</td>
                  <td v-if="showThroughput" class="is-num ld-num">{{ formatRate(row.metrics.rpm) }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <ul v-else-if="activeTab === 'errors'" class="v2-errs">
            <li v-for="row in errorRows" :key="row.category" class="v2-err" :class="{ 'is-ignored': row.ignored }">
              <button type="button" class="v2-err__row" :aria-expanded="expandedErrors.has(row.category) ? 'true' : 'false'" @click="toggleError(row.category)">
                <span class="v2-err__name">
                  {{ errorLabel(row.category) }}
                  <span v-if="row.ignored" class="v2-tag">{{ t('channelMonitorV2.ignored') }}</span>
                </span>
                <span class="v2-err__bar"><i :class="row.ignored ? 'bg-gray-400 dark:bg-dark-500' : 'bg-red-500'" :style="{ transform: `scaleX(${Math.max(0.02, row.rate)})` }"></i></span>
                <span class="v2-err__rate num">{{ formatPercent(row.rate) }}</span>
                <Icon name="chevronDown" size="sm" class="v2-err__chev" :class="{ 'is-open': expandedErrors.has(row.category) }" />
              </button>
              <div v-if="expandedErrors.has(row.category)" class="v2-err__more">
                <template v-if="isAdmin && (row.details || []).length">
                  <div v-for="(detail, index) in row.details || []" :key="`${row.category}:${index}:${detail.message}`" class="v2-err__detail">
                    <div class="v2-err__meta">
                      <span class="v2-tag">{{ detail.platform || '-' }}</span>
                      <span class="v2-mono">{{ detail.model || '-' }}</span>
                      <span v-if="detail.status_code">{{ t('channelMonitorV2.errorDetail.http', { code: detail.status_code }) }}</span>
                      <span v-if="detail.upstream_status_code">{{ t('channelMonitorV2.errorDetail.upstream', { code: detail.upstream_status_code }) }}</span>
                      <span class="v2-err__count num">×{{ detail.count }}</span>
                    </div>
                    <p class="v2-err__msg">{{ detail.message || detail.error_type || t('channelMonitorV2.errorDetail.noMessage') }}</p>
                  </div>
                </template>
                <p v-else class="v2-err__none">{{ t('channelMonitorV2.errorDetail.empty') }}</p>
              </div>
            </li>
          </ul>

          <div v-else class="v2-scroll">
            <table class="v2-table">
              <thead>
                <tr>
                  <th class="v2-rank">{{ t('channelMonitorV2.table.rank') }}</th>
                  <th>{{ t('channelMonitorV2.table.user') }}</th>
                  <th class="is-num">{{ t('channelMonitorV2.metrics.successRate') }}</th>
                  <th class="is-num">{{ t('channelMonitorV2.metrics.ttftP50') }}</th>
                  <th v-if="showThroughput" class="is-num">{{ t('channelMonitorV2.metrics.tps') }}</th>
                  <th class="is-num">{{ t('channelMonitorV2.metrics.cacheRate') }}</th>
                  <th v-if="showThroughput" class="is-num">{{ t('channelMonitorV2.metrics.rpm') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in userRows" :key="row.user_id || row.display_label" :class="{ 'is-self': row.is_self }">
                  <td class="v2-rank"><MonitorRankBadge :rank="row.rank" /></td>
                  <td>
                    <span class="v2-user">
                      {{ row.display_label }}
                      <span v-if="row.is_self" class="v2-tag v2-tag--self">{{ t('channelMonitorV2.currentUser') }}</span>
                    </span>
                  </td>
                  <td class="is-num">
                    <div class="ld-c ld-c--end">
                      <span class="ld-c__p ld-num">{{ formatPercent(1 - row.metrics.error_rate) }}</span>
                      <span class="ld-c__s">{{ t('channelMonitorV2.metrics.errorRateValue', { value: formatPercent(row.metrics.error_rate) }) }}</span>
                    </div>
                  </td>
                  <td class="is-num">
                    <div class="ld-c ld-c--end">
                      <span class="ld-c__p ld-num">{{ formatMs(row.metrics.ttft.p50_ms) }}</span>
                      <span class="ld-c__s">{{ latencyDetail(row.metrics.ttft) }}</span>
                    </div>
                  </td>
                  <td v-if="showThroughput" class="is-num ld-num" :title="exactTps(row.metrics.tpm)">{{ formatTps(row.metrics.tpm) }}</td>
                  <td class="is-num ld-num">{{ formatPercent(row.metrics.cache_rate) }}</td>
                  <td v-if="showThroughput" class="is-num ld-num">{{ formatRate(row.metrics.rpm) }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="tabLoading" class="v2-state">{{ t('common.loading') }}</div>
          <div v-else-if="activeRowsEmpty" class="v2-state">
            <p class="v2-state__t">{{ bootstrapActive ? t('channelMonitorV2.bootstrap.title') : t('channelMonitorV2.empty.title') }}</p>
            <p class="v2-state__d">{{ bootstrapActive ? t('channelMonitorV2.bootstrap.description') : t('channelMonitorV2.empty.description') }}</p>
          </div>
        </div>
      </section>
    </div>
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * 渠道状态 V2 (batch 4 · 4D): the floating bar holds the range, how far the data reaches and refresh; the overview
 * paper the filters and view switches, the KPI band and the pulse matrix or trend; the breakdown paper the models,
 * error categories and user ranking behind a segmented switch. Health is coloured in its band (round 9): a dot of the
 * band's fill, the success rate and first token in its ink.
 */
import { useI18n } from 'vue-i18n'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import Icon from '@/components/icons/Icon.vue'
import Select from '@/components/common/Select.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiHint from '@/components/ui/UiHint.vue'
import '@/components/desk/list/listDesk.css'
import '@/features/channel-monitor-v2/statusV2.css'
import FilterMultiSelect from '@/features/channel-monitor-v2/FilterMultiSelect.vue'
import MetricCell from '@/features/channel-monitor-v2/MetricCell.vue'
import MonitorRankBadge from '@/features/channel-monitor-v2/MonitorRankBadge.vue'
import MonitorTrendChart from '@/features/channel-monitor-v2/MonitorTrendChart.vue'
import RelayPulseMatrix from '@/features/channel-monitor-v2/RelayPulseMatrix.vue'
import { useAuthStore } from '@/stores/auth'
import { useAdminAccessStore } from '@/stores/adminAccess'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import { isChannelMonitorThroughputHidden, isChannelMonitorUserRankingHidden } from '@/utils/featureFlags'
import * as api from '@/api/channelMonitorV2'
import type {
  HealthState,
  MonitorDimensions,
  MonitorErrorRow,
  MonitorFilter,
  MonitorMatrixGroupBy,
  MonitorMatrixResponse,
  MonitorModelRow,
  MonitorRange,
  MonitorSnapshot,
  MonitorUserRow,
} from '@/api/channelMonitorV2'
import {
  formatLatencyKpiSecondary,
  formatLatencyPrivacy,
  formatMonitorMs,
  formatMonitorPercent,
  formatMonitorThroughput,
  formatMonitorTokensPerSecond,
  tokensPerSecondFromTpm,
  monitorErrorCategoryLabel,
  ttftDisplayState,
  healthBand,
  isTtftUnavailable,
} from '@/features/channel-monitor-v2/monitorFormat'
import { MONITOR_FILL, MONITOR_INK } from '@/components/admin/monitor/monitorStatus'

type Tab = 'models' | 'errors' | 'users'
type HealthMode = 'overall' | 'success' | 'ttft' | 'cache'
type TrendView = 'pulse' | 'line'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const appStore = useAppStore()
const { t, te, locale } = useI18n()
const access = useAdminAccessStore()
/** Super admins, and operators holding channels:view, use the admin monitor API. */
const isAdmin = computed(() => authStore.isAdmin || (authStore.canAccessAdmin && access.can('channels:view')))
/** Admins always see RPM/TPM; users honor the hide-throughput system setting. */
const showThroughput = computed(() => isAdmin.value || !isChannelMonitorThroughputHidden())
/** Admins always see ranking; users honor the hide-user-ranking system setting. */
const showUserRanking = computed(() => isAdmin.value || !isChannelMonitorUserRankingHidden())

const ranges = computed(() => [
  { value: '90m' as MonitorRange, label: t('channelMonitorV2.ranges.90m') },
  { value: '24h' as MonitorRange, label: t('channelMonitorV2.ranges.24h') },
  { value: '7d' as MonitorRange, label: t('channelMonitorV2.ranges.7d') },
  { value: '30d' as MonitorRange, label: t('channelMonitorV2.ranges.30d') },
])
const tabs = computed(() => {
  const items: Array<{ value: Tab; label: string }> = [
    { value: 'models', label: t('channelMonitorV2.tabs.models') },
    { value: 'errors', label: t('channelMonitorV2.tabs.errors') },
  ]
  if (showUserRanking.value) {
    items.push({ value: 'users', label: t('channelMonitorV2.tabs.users') })
  }
  return items
})
const matrixGroupOptions = computed(() => [
  { value: 'platform' as MonitorMatrixGroupBy, label: t('channelMonitorV2.groupBy.platform') },
  { value: 'platform_group' as MonitorMatrixGroupBy, label: t('channelMonitorV2.groupBy.platformGroup') },
  { value: 'platform_model' as MonitorMatrixGroupBy, label: t('channelMonitorV2.groupBy.platformModel') },
  { value: 'platform_group_model' as MonitorMatrixGroupBy, label: t('channelMonitorV2.groupBy.platformGroupModel') },
])
const trendOptions = computed(() => [
  { value: 'pulse' as TrendView, label: t('channelMonitorV2.trendView.pulse') },
  { value: 'line' as TrendView, label: t('channelMonitorV2.trendView.line') },
])
/** "Data through hh:mm" in the bar; while a refresh runs the bar's line shows it. */
const stamp = computed(() => {
  const through = snapshot.value?.coverage.data_through
  return through ? { time: formatTime(through), label: t('monitorDesk.dataThrough') } : null
})
const healthModeOptions = computed(() => [
  { value: 'overall' as HealthMode, label: t('channelMonitorV2.healthMode.overall') },
  { value: 'success' as HealthMode, label: t('channelMonitorV2.healthMode.success') },
  { value: 'ttft' as HealthMode, label: t('channelMonitorV2.healthMode.ttft') },
  { value: 'cache' as HealthMode, label: t('channelMonitorV2.healthMode.cache') },
])

const filter = ref<MonitorFilter>({
  range: parseRange(route.query.range),
  platforms: csv(route.query.platform),
  groupIds: csv(route.query.group).map(Number).filter(Boolean),
  models: csv(route.query.model),
})
const activeTab = ref<Tab>(parseTab(route.query.tab, showUserRanking.value))
const matrixGroupBy = ref<MonitorMatrixGroupBy>(parseMatrixGroupBy(route.query.group_by))
const healthMode = ref<HealthMode>(parseHealthMode(route.query.health_mode))
const trendView = ref<TrendView>(parseTrendView(route.query.trend_view))
const dimensions = ref<MonitorDimensions>({ platforms: [], groups: [], models: [] })
const snapshot = ref<MonitorSnapshot | null>(null)
const matrix = ref<MonitorMatrixResponse | null>(null)
const modelRows = ref<MonitorModelRow[]>([])
const errorRows = ref<MonitorErrorRow[]>([])
const userRows = ref<MonitorUserRow[]>([])
const loading = ref(false)
const tabLoading = ref(false)
const refreshing = ref(false)
const expandedErrors = ref(new Set<string>())
let controller: AbortController | null = null
let sequence = 0
let autoRefreshTimer: number | null = null

const hasDimensionFilter = computed(
  () => filter.value.platforms.length + filter.value.groupIds.length + filter.value.models.length > 0
)
// Full platform catalog (never pruned). Groups/models cascade by selected platforms
// so choosing a platform narrows the other pickers without collapsing platforms.
const platformOptions = computed(() =>
  (dimensions.value.platforms || []).map((item) => ({
    value: item.value,
    label: item.label,
  }))
)
const selectedPlatforms = computed(() => new Set(filter.value.platforms))
const groupOptions = computed(() =>
  (dimensions.value.groups || [])
    .filter(
      (item) =>
        selectedPlatforms.value.size === 0 ||
        !item.platform ||
        selectedPlatforms.value.has(item.platform),
    )
    .map((item) => ({
      value: String(item.id),
      label: item.platform ? `${item.platform} / ${item.name || `#${item.id}`}` : item.name || `#${item.id}`,
    }))
)
const modelOptions = computed(() =>
  (dimensions.value.models || [])
    .filter(
      (item) =>
        selectedPlatforms.value.size === 0 ||
        !item.platform ||
        selectedPlatforms.value.has(item.platform),
    )
    .map((item) => ({
      value: item.value,
      label:
        item.platform && !item.label.includes(item.platform)
          ? `${item.platform} / ${item.label}`
          : item.label,
    }))
)
const selectedGroupIds = computed({
  get: () => filter.value.groupIds.map(String),
  set: (value: string[]) => {
    filter.value.groupIds = value.map(Number).filter((id) => Number.isInteger(id) && id > 0)
  },
})
// Soft-prune group/model selections that fall outside the platform cascade.
// Do NOT wipe when options are temporarily empty (loading); only drop invalid ids.
watch(
  [groupOptions, modelOptions],
  () => {
    if (groupOptions.value.length > 0) {
      const allowed = new Set(groupOptions.value.map((item) => item.value))
      const next = filter.value.groupIds.filter((id) => allowed.has(String(id)))
      if (next.length !== filter.value.groupIds.length) {
        filter.value.groupIds = next
      }
    }
    if (modelOptions.value.length > 0) {
      const allowed = new Set(modelOptions.value.map((item) => item.value))
      const next = filter.value.models.filter((model) => allowed.has(model))
      if (next.length !== filter.value.models.length) {
        filter.value.models = next
      }
    }
  },
  { flush: 'post' },
)
const activeRowsEmpty = computed(() =>
  activeTab.value === 'models'
    ? modelRows.value.length === 0
    : activeTab.value === 'errors'
      ? errorRows.value.length === 0
      : userRows.value.length === 0
)
/** First-upgrade backfill toward 90m/24h/7d/30d; banner hides when backend omits bootstrap. */
const bootstrapActive = computed(() => Boolean(snapshot.value?.coverage?.bootstrap?.active))
const bootstrapPercent = computed(() => {
  const raw = snapshot.value?.coverage?.bootstrap?.progress_percent
  if (typeof raw !== 'number' || Number.isNaN(raw)) return 0
  return Math.min(100, Math.max(0, Math.round(raw)))
})
const matrixRows = computed(() => {
  const items = matrix.value?.items || []
  // platform_group views should only show real groups, never bare platform placeholders.
  if (matrixGroupBy.value === 'platform_group' || matrixGroupBy.value === 'platform_group_model') {
    return items.filter((row) => row.group_id != null && Number(row.group_id) > 0)
  }
  return items
})

function csv(value: unknown) {
  return typeof value === 'string' ? value.split(',').filter(Boolean) : []
}
function parseRange(value: unknown): MonitorRange {
  return ['90m', '24h', '7d', '30d'].includes(String(value)) ? (value as MonitorRange) : '90m'
}
function parseMatrixGroupBy(value: unknown): MonitorMatrixGroupBy {
  const allowed: MonitorMatrixGroupBy[] = [
    'platform',
    'platform_group',
    'platform_model',
    'platform_group_model',
  ]
  return allowed.includes(value as MonitorMatrixGroupBy)
    ? (value as MonitorMatrixGroupBy)
    : 'platform_group'
}
function parseTab(value: unknown, allowUsers: boolean): Tab {
  const allowed: Tab[] = allowUsers ? ['models', 'errors', 'users'] : ['models', 'errors']
  return allowed.includes(value as Tab) ? (value as Tab) : 'models'
}
function parseHealthMode(value: unknown): HealthMode {
  const allowed: HealthMode[] = ['overall', 'success', 'ttft', 'cache']
  return allowed.includes(value as HealthMode) ? (value as HealthMode) : 'overall'
}
function parseTrendView(value: unknown): TrendView {
  return value === 'line' ? 'line' : 'pulse'
}
function syncQuery() {
  void router.replace({
    query: {
      range: filter.value.range,
      platform: filter.value.platforms.join(',') || undefined,
      group: filter.value.groupIds.join(',') || undefined,
      model: filter.value.models.join(',') || undefined,
      group_by: matrixGroupBy.value,
      health_mode: healthMode.value,
      trend_view: trendView.value === 'line' ? 'line' : undefined,
      tab: activeTab.value,
    },
  })
}
/** Dimensions catalog: range only — never re-filtered by platform/group/model selection. */
async function loadDimensions(signal?: AbortSignal, id = sequence) {
  const rangeOnly: MonitorFilter = {
    range: filter.value.range,
    platforms: [],
    groupIds: [],
    models: [],
  }
  const next = await api.getDimensions(rangeOnly, isAdmin.value, signal)
  if (id !== sequence) return
  dimensions.value = next
}

async function loadMetrics(signal?: AbortSignal, id = sequence) {
  const [nextSnapshot, nextMatrix] = await Promise.all([
    api.getSnapshot(filter.value, isAdmin.value, signal),
    api.getMatrix(filter.value, matrixGroupBy.value, isAdmin.value, signal),
  ])
  if (id !== sequence) return
  snapshot.value = nextSnapshot
  matrix.value = nextMatrix
  scheduleAutoRefresh()
  await loadTab(signal, id)
}

async function reload(silent = true) {
  controller?.abort()
  const request = new AbortController()
  controller = request
  const id = ++sequence
  refreshing.value = true
  if (!silent) loading.value = true
  try {
    // Catalog + metrics in parallel; catalog ignores dimension filters so options never shrink.
    await Promise.all([
      loadDimensions(request.signal, id),
      loadMetrics(request.signal, id),
    ])
  } catch (error) {
    if ((error as { name?: string }).name !== 'CanceledError') {
      appStore.showError(extractApiErrorMessage(error, t('channelMonitorV2.loadFailed')))
    }
  } finally {
    if (id === sequence) {
      loading.value = false
      tabLoading.value = false
      refreshing.value = false
    }
  }
}

/** When only range changes, still refresh dimensions; dimension filters only re-load metrics. */
async function reloadMetricsOnly(silent = true) {
  controller?.abort()
  const request = new AbortController()
  controller = request
  const id = ++sequence
  refreshing.value = true
  if (!silent) loading.value = true
  try {
    await loadMetrics(request.signal, id)
  } catch (error) {
    if ((error as { name?: string }).name !== 'CanceledError') {
      appStore.showError(extractApiErrorMessage(error, t('channelMonitorV2.loadFailed')))
    }
  } finally {
    if (id === sequence) {
      loading.value = false
      tabLoading.value = false
      refreshing.value = false
    }
  }
}
async function loadTab(signal?: AbortSignal, id = sequence) {
  tabLoading.value = true
  try {
    if (activeTab.value === 'models') {
      modelRows.value = (await api.getModels(filter.value, isAdmin.value, signal)).items || []
    } else if (activeTab.value === 'errors') {
      errorRows.value = (await api.getErrors(filter.value, isAdmin.value, signal)).items || []
    } else if (showUserRanking.value) {
      userRows.value = (await api.getUsers(filter.value, isAdmin.value, signal)).items || []
    } else {
      userRows.value = []
    }
  } catch (error) {
    const e = error as { name?: string; code?: string }
    if (e?.name === 'AbortError' || e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED') return
    appStore.showError(extractApiErrorMessage(error, t('channelMonitorV2.detailLoadFailed')))
  } finally {
    if (id === sequence) tabLoading.value = false
  }
}
function setRange(value: MonitorRange) {
  filter.value.range = value
}
function clearDimensions() {
  // Replace arrays so deep watch always fires and metrics reload full window.
  filter.value = {
    ...filter.value,
    platforms: [],
    groupIds: [],
    models: [],
  }
}
function scheduleAutoRefresh() {
  if (autoRefreshTimer) {
    window.clearInterval(autoRefreshTimer)
    autoRefreshTimer = null
  }
  // Poll faster while first-upgrade bootstrap is filling 90m→30d so the progress bar moves.
  const seconds = bootstrapActive.value
    ? 10
    : snapshot.value?.config?.refresh_interval_seconds || 300
  autoRefreshTimer = window.setInterval(() => {
    if (document.hidden) return
    if (!loading.value && !refreshing.value) {
      void reload(true)
    }
  }, Math.max(bootstrapActive.value ? 10 : 60, seconds) * 1000)
}
function drillModel(row: MonitorModelRow) {
  filter.value.platforms = [row.platform]
  filter.value.models = [row.model]
}
function formatRate(value: number) {
  return formatMonitorThroughput(value)
}
function exactRate(value: number) {
  return Intl.NumberFormat(locale.value || undefined, { maximumFractionDigits: 2 }).format(value || 0)
}
function formatTps(tpm: number | null | undefined) {
  return formatMonitorTokensPerSecond(tpm)
}
function exactTps(tpm: number | null | undefined) {
  return Intl.NumberFormat(locale.value || undefined, { maximumFractionDigits: 3 }).format(
    tokensPerSecondFromTpm(tpm),
  )
}
function formatPercent(value: number) {
  return formatMonitorPercent(value)
}
function formatMs(value: number | null) {
  return formatMonitorMs(value)
}
function ttftCellState(state: HealthState | undefined, metric: { p50_ms: number | null; sample_count?: number }) {
  return ttftDisplayState(state, metric)
}
function latencyDetail(metric: {
  p50_ms: number | null
  p90_ms?: number | null
  p95_ms: number | null
  avg_ms?: number | null
}) {
  return formatLatencyPrivacy(metric.p50_ms, metric.p90_ms, metric.avg_ms, metric.p95_ms)
}
/** KPI secondary: AVG · P90 under the P50 primary value. */
function latencyKpiSecondary(metric: {
  p90_ms?: number | null
  p95_ms: number | null
  avg_ms?: number | null
}) {
  return formatLatencyKpiSecondary(metric.avg_ms, metric.p90_ms, metric.p95_ms)
}
function formatTime(value: string) {
  return new Intl.DateTimeFormat(locale.value || undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}
/** A model's first token in its band: none when the traffic has no first-token samples (never painted as slow). */
function ttftBand(row: MonitorModelRow) {
  if (isTtftUnavailable(row.metrics.ttft)) return 'none'
  return healthBand(row.health?.ttft_score, row.health?.ttft)
}
function errorLabel(value: string) {
  const key = `channelMonitorV2.errorCategories.${value}`
  return te(key) ? t(key) : monitorErrorCategoryLabel(value)
}
function toggleError(category: string) {
  const next = new Set(expandedErrors.value)
  if (next.has(category)) next.delete(category)
  else next.add(category)
  expandedErrors.value = next
}

let lastRange: MonitorRange = filter.value.range
watch(
  filter,
  () => {
    syncQuery()
    const rangeChanged = filter.value.range !== lastRange
    lastRange = filter.value.range
    if (rangeChanged) void reload(true)
    else void reloadMetricsOnly(true)
  },
  { deep: true }
)
watch(matrixGroupBy, () => {
  syncQuery()
  void reloadMetricsOnly(true)
})
watch(healthMode, syncQuery)
watch(trendView, syncQuery)
watch(activeTab, () => {
  syncQuery()
  void loadTab()
})
watch(showUserRanking, (allowed) => {
  if (!allowed && activeTab.value === 'users') {
    activeTab.value = 'models'
  }
})
onMounted(async () => {
  // Operators: know channels:view before the first fetch picks the admin or user API.
  if (authStore.canAccessAdmin) await access.ensureLoaded()
  void reload(false)
})
onBeforeUnmount(() => {
  controller?.abort()
  if (autoRefreshTimer) window.clearInterval(autoRefreshTimer)
})
</script>

<style scoped>
details > summary::-webkit-details-marker {
  display: none;
}
</style>
