<template>
  <AppLayout>
    <MonitorHero
      :overall-status="overallStatus"
      :interval-seconds="DEFAULT_INTERVAL_SECONDS"
      :window="currentWindow"
      :loading="loading"
      :synced-at="syncedAt"
      :auto-refresh="autoRefresh"
      @update:window="handleWindowChange"
      @refresh="manualReload"
    />

    <!-- The channels (round 18, the owner's layout 「B」): a table per provider. The next refresh counts down on the page
         bar's refresh ring (and in the detail's record head), not under every panel. -->
    <MonitorRows
      :items="items"
      :window="figuresWindow"
      :loading="loading"
      :detail-cache="detailCache"
      :rates="groupRates"
      @open="openDetail"
    />

    <MonitorDetailDialog
      :show="showDetail"
      :monitor-id="detailTarget?.id ?? null"
      :title="detailTitle"
      :timeline="detailTarget?.timeline ?? null"
      :quota="detailTarget?.latest_quota ?? null"
      :countdown-seconds="countdown"
      @close="closeDetail"
    />
  </AppLayout>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import {
  list as listChannelMonitorViews,
  status as fetchChannelMonitorDetail,
  type UserMonitorView,
  type UserMonitorDetail,
} from '@/api/channelMonitor'
import AppLayout from '@/components/layout/AppLayout.vue'
import MonitorHero, {
  type MonitorWindow,
  type OverallStatus,
} from '@/components/user/monitor/MonitorHero.vue'
import MonitorRows from '@/components/user/monitor/MonitorRows.vue'
import MonitorDetailDialog from '@/components/user/MonitorDetailDialog.vue'
import { DEFAULT_INTERVAL_SECONDS, STATUS_OPERATIONAL } from '@/constants/channelMonitor'
import { useAutoRefresh } from '@/composables/useAutoRefresh'
import { userGroupsAPI } from '@/api/groups'

const { t } = useI18n()
const appStore = useAppStore()

// ── State ──
const items = ref<UserMonitorView[]>([])
const loading = ref(false)
const currentWindow = ref<MonitorWindow>('7d')
/**
 * The window the rows' figures show: it follows the bar's choice once that window's figures are in, so each figure
 * changes once, from the old value straight to the new one in its blur swap (round 22, 模糊切换), never through the
 * empty mark while the details load.
 */
const figuresWindow = ref<MonitorWindow>('7d')
const detailCache = reactive<Record<number, UserMonitorDetail>>({})
const showDetail = ref(false)
/**
 * The channel the detail is open for, by id: the detail reads it from the current list, so a refresh's new checks show
 * in it as they do on its row (review 11, G1 #3); a channel gone from the list closes it.
 */
const detailId = ref<number | null>(null)
const detailTarget = computed(() => (detailId.value === null ? null : items.value.find((it) => it.id === detailId.value) ?? null))
const syncedAt = ref<Date | null>(null)

let abortController: AbortController | null = null

const autoRefresh = useAutoRefresh({
  storageKey: 'channel-status-auto-refresh',
  intervals: [30, 60, 120] as const,
  defaultInterval: DEFAULT_INTERVAL_SECONDS,
  defaultEnabled: true,
  onRefresh: () => reload(true),
  shouldPause: () => document.hidden || loading.value,
})
const countdown = autoRefresh.countdown

// ── Computed ──
/** Judged on the channels that have been checked; loading, an empty list or nothing checked yet reports no state. */
const overallStatus = computed<OverallStatus>(() => {
  const checked = items.value.filter((it) => it.primary_status)
  if (checked.length === 0) return 'none'
  return checked.every((it) => it.primary_status === STATUS_OPERATIONAL) ? 'operational' : 'degraded'
})

const detailTitle = computed(() => {
  return detailTarget.value?.name || t('channelStatus.detailTitle')
})

// ── Loaders ──
async function reload(silent = false) {
  if (abortController) abortController.abort()
  const ctrl = new AbortController()
  abortController = ctrl
  if (!silent) loading.value = true
  try {
    const res = await listChannelMonitorViews({ signal: ctrl.signal })
    if (ctrl.signal.aborted || abortController !== ctrl) return
    items.value = res.items || []
    syncedAt.value = new Date()
  } catch (err: unknown) {
    const e = err as { name?: string; code?: string }
    if (e?.name === 'AbortError' || e?.code === 'ERR_CANCELED') return
    appStore.showError(extractApiErrorMessage(err, t('channelStatus.loadError')))
  } finally {
    if (abortController === ctrl) {
      if (!silent) loading.value = false
      autoRefresh.resetCountdown()
      abortController = null
    }
  }
}

async function manualReload() {
  await reload(false)
  // After base reload, refresh any cached detail records so non-7d availability
  // values stay in sync without forcing the user to switch tabs again.
  if (currentWindow.value !== '7d') {
    await Promise.all(items.value.map(it => loadDetail(it.id, true)))
  }
}

async function loadDetail(id: number, force = false) {
  if (!force && detailCache[id]) return
  try {
    detailCache[id] = await fetchChannelMonitorDetail(id)
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('channelStatus.detailLoadError')))
  }
}

async function ensureDetailsForWindow() {
  if (currentWindow.value === '7d') return
  await Promise.all(items.value.map(it => loadDetail(it.id)))
}

// ── Handlers ──
async function handleWindowChange(value: MonitorWindow) {
  currentWindow.value = value
  await ensureDetailsForWindow()
  if (currentWindow.value === value) figuresWindow.value = value
}

function openDetail(row: UserMonitorView) {
  detailId.value = row.id
  showDetail.value = true
}

function closeDetail() {
  showDetail.value = false
  detailId.value = null
}

watch(detailTarget, (target) => {
  if (!target && showDetail.value) closeDetail()
})

watch(items, () => {
  void ensureDetailsForWindow()
})

watch(
  () => appStore.cachedPublicSettings?.channel_monitor_enabled,
  (enabled) => {
    if (enabled === false) autoRefresh.stop()
    else if (autoRefresh.enabled.value) autoRefresh.start()
  },
)

/**
 * The user's rate for each of their groups by name (their own rate where they have one): a row's 倍率 column, filled
 * when the channel names one of the user's groups (round 18: a plain figure in its own column, no longer a tag).
 */
const groupRates = ref<Record<string, number> | null>(null)
async function loadGroupRates() {
  try {
    const [groups, own] = await Promise.all([userGroupsAPI.getAvailable(), userGroupsAPI.getUserGroupRates()])
    const map: Record<string, number> = {}
    for (const g of groups ?? []) {
      const rate = own[g.id] ?? g.rate_multiplier
      if (typeof rate === 'number' && Number.isFinite(rate)) map[g.name] = rate
    }
    groupRates.value = map
  } catch {
    // The rate is extra: without it the rows leave the 倍率 column empty.
    groupRates.value = null
  }
}

onMounted(() => {
  void reload(false)
  void loadGroupRates()
  if (appStore.cachedPublicSettings?.channel_monitor_enabled !== false) {
    autoRefresh.setEnabled(autoRefresh.enabled.value)
  }
})

onBeforeUnmount(() => {
  if (abortController) abortController.abort()
})
</script>
