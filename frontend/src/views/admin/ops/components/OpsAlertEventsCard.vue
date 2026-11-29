<template>
  <section class="ops-cell ops-alerts" :aria-label="t('admin.ops.alertEvents.title')" data-od-id="ops-alerts">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ timeRange === 'window' ? t('admin.ops.board.alert.title') : t('admin.ops.alertEvents.title') }}</h2>
      <span class="cell-head__spacer"></span>
      <span v-if="events.length" class="ops-stamp"><b class="num">{{ events.length }}{{ hasMore ? '+' : '' }}</b> {{ t('admin.ops.board.alert.items') }}</span>
      <button
        type="button"
        class="icon-btn"
        :class="{ 'is-on': activeFilters.length }"
        :aria-label="t('admin.ops.board.alert.filter')"
        :title="t('admin.ops.board.alert.filter')"
        data-od-id="ops-alerts-filter"
        @click="openFilter"
      >
        <Icon name="filter" size="sm" />
      </button>
    </header>
    <div class="ops-alerts__scope">
      <template v-if="timeRange === 'window'">
        <span>{{ scopeText }}</span><span class="num">{{ windowText }}</span>
      </template>
      <span v-for="f in activeFilters" :key="f" class="chip chip--accent"><span class="chip__v">{{ f }}</span></span>
      <button v-if="activeFilters.length" type="button" class="ops-link" @click="clearFilters">{{ t('common.reset') }}</button>
    </div>

    <div class="ops-alerts__body">
      <p v-if="loading && !events.length" class="ops-empty">{{ t('admin.ops.alertEvents.loading') }}</p>
      <p v-else-if="empty" class="ops-empty">{{ timeRange === 'window' ? t('admin.ops.board.alert.none') : t('admin.ops.alertEvents.empty') }}</p>
      <template v-else>
        <button
          v-for="row in events"
          :key="row.id"
          type="button"
          class="ops-al"
          :class="{ 'is-open': showDetail && selected?.id === row.id }"
          :data-od-id="`ops-alert-${row.id}`"
          @click="openDetail(row)"
        >
          <span class="ops-al__sev num" :data-tone="sevTone(String(row.severity || ''))">{{ row.severity || NO }}</span>
          <span class="ops-al__t">{{ row.title || NO }}</span>
          <span class="ops-al__v num">{{ metricText(row.metric_value) }}<small> / {{ metricText(row.threshold_value) }}</small></span>
          <span class="ops-al__time num">
            <i class="ops-al__dot" data-tone="err"></i>{{ when(row.fired_at || row.created_at) }} {{ t('admin.ops.board.alert.fired') }}
            <template v-if="recovery(row).kind === 'in'">
              <span class="ops-al__arrow">→</span><i class="ops-al__dot" data-tone="ok"></i>{{ recovery(row).at }} {{ t('admin.ops.board.alert.resolved') }}<small>{{ recovery(row).dur }}</small>
            </template>
            <span v-else-if="recovery(row).kind === 'out'" class="ops-al__out">{{ t('admin.ops.board.alert.resolvedLater', { t: recovery(row).at }) }}</span>
            <span v-else class="ops-al__open">{{ t('admin.ops.board.alert.openAt', { t: recovery(row).at }) }}</span>
          </span>
        </button>
        <button v-if="hasMore" type="button" class="ops-conc__more" :disabled="loadingMore" data-od-id="ops-alerts-more" @click="loadMore">
          {{ loadingMore ? t('admin.ops.alertEvents.loading') : t('admin.ops.board.loadMore') }}
        </button>
      </template>
    </div>

    <UiPopover v-model:open="filterOpen" :anchor="filterAnchor" placement="bottom-end" padded :aria-label="t('admin.ops.board.alert.filter')">
      <div class="ops-fpop" data-od-id="ops-alerts-filter-popover">
        <div v-for="g in filterGroups" :key="g.key" class="ops-fpop__sec">
          <span class="t-label">{{ t(`admin.ops.board.alert.f.${g.key}`) }}</span>
          <div class="ops-fpop__opts">
            <button v-for="o in g.options" :key="o.value" type="button" class="ops-fpop__opt" :aria-pressed="g.model === o.value" @click="g.model = o.value">{{ o.label }}</button>
          </div>
        </div>
      </div>
    </UiPopover>

    <UiDrawer
      :open="showDetail"
      :title="selected?.title || t('admin.ops.alertEvents.detail.title')"
      :sub="selected ? `${selected.severity || ''} · ${formatStatusLabel(selected.status)} · ${t('admin.ops.alertEvents.detail.ruleId')} #${selected.rule_id}` : ''"
      :width="560"
      navigable
      :has-prev="pos > 0"
      :has-next="pos >= 0 && pos < events.length - 1"
      :position-text="pos >= 0 ? `${pos + 1} / ${events.length}` : undefined"
      @update:open="(v: boolean) => { if (!v) closeDetail() }"
      @prev="step(-1)"
      @next="step(1)"
    >
      <template v-if="selected" #header>
        <dl class="dkv ops-dkv4" style="--dkv-cols: 4">
          <div><dt>{{ t('admin.ops.board.alert.fired') }}</dt><dd class="num">{{ hhmm(selected.fired_at || selected.created_at) }}</dd></div>
          <div><dt>{{ t('admin.ops.board.alert.resolved') }}</dt><dd class="num">{{ selected.resolved_at ? hhmm(selected.resolved_at) : NO }}</dd></div>
          <div><dt>{{ t('admin.ops.alertEvents.table.duration') }}</dt><dd class="num">{{ selected.resolved_at ? fmtDur(Date.parse(selected.resolved_at) - Date.parse(selected.fired_at || selected.created_at)) : NO }}</dd></div>
          <div><dt>{{ t('admin.ops.alertEvents.table.metric') }}</dt><dd class="num">{{ metricText(selected.metric_value) }} / {{ metricText(selected.threshold_value) }}</dd></div>
        </dl>
      </template>

      <p v-if="detailLoading" class="ops-empty">{{ t('admin.ops.alertEvents.detail.loading') }}</p>
      <p v-else-if="!selected" class="ops-empty">{{ t('admin.ops.alertEvents.detail.empty') }}</p>
      <template v-else>
        <div class="dsec">
          <div class="ops-al-acts">
            <UiSegmented v-model="silenceDuration" :options="silenceDurationOptions" size="sm" :aria-label="t('admin.ops.alertEvents.detail.silence')" />
            <UiButton variant="secondary" size="sm" icon="ban" :label="t('admin.ops.alertEvents.detail.silence')" :disabled="detailActionLoading" data-od-id="ops-alert-silence" @click="silenceAlert" />
            <UiButton variant="secondary" size="sm" icon="checkCircle" :label="t('admin.ops.alertEvents.detail.manualResolve')" :disabled="detailActionLoading" data-od-id="ops-alert-resolve" @click="manualResolve" />
          </div>
          <dl class="ops-kv">
            <div><dt>{{ t('admin.ops.board.alert.description') }}</dt><dd class="ops-pre">{{ selected.description || NO }}</dd></div>
            <div><dt>{{ t('admin.ops.alertEvents.table.status') }}</dt><dd><span class="status" :data-tone="statusTone(selected.status)"><i class="status__dot"></i><span>{{ formatStatusLabel(selected.status) }}</span></span></dd></div>
            <div><dt>{{ t('admin.ops.alertEvents.detail.dimensions') }}</dt><dd class="ops-mono">{{ formatDimensionsSummary(selected) }}</dd></div>
            <div><dt>{{ t('admin.ops.alertEvents.detail.firedAt') }}</dt><dd class="num">{{ formatDateTime(selected.fired_at || selected.created_at) }}</dd></div>
            <div><dt>{{ t('admin.ops.alertEvents.detail.resolvedAt') }}</dt><dd class="num">{{ selected.resolved_at ? formatDateTime(selected.resolved_at) : NO }}</dd></div>
            <div><dt>{{ t('admin.ops.alertEvents.table.email') }}</dt><dd>{{ selected.email_sent ? t('admin.ops.alertEvents.table.emailSent') : t('admin.ops.alertEvents.table.emailIgnored') }}</dd></div>
            <div>
              <dt>{{ t('admin.ops.alertEvents.detail.ruleId') }}</dt>
              <dd class="ops-id">
                <span class="num">#{{ selected.rule_id }}</span>
                <a class="ops-link" :href="`/admin/ops?open_alert_rules=1&alert_rule_id=${selected.rule_id}`">{{ t('admin.ops.alertEvents.detail.viewRule') }}</a>
                <a class="ops-link" :href="`/admin/ops?platform=${encodeURIComponent(getDimensionString(selected, 'platform') || '')}&group_id=${selected.dimensions?.group_id || ''}&error_type=request&open_error_details=1`">{{ t('admin.ops.alertEvents.detail.viewLogs') }}</a>
              </dd>
            </div>
          </dl>
        </div>
        <div class="dsec">
          <div class="dsec__head">
            <span class="dsec__title">{{ t('admin.ops.alertEvents.detail.historyTitle') }}</span>
            <span class="dsec__read"><UiSegmented v-model="historyRange" :options="historyRangeOptions" size="sm" :aria-label="t('admin.ops.alertEvents.detail.historyTitle')" /></span>
          </div>
          <p v-if="historyLoading" class="ops-empty">{{ t('admin.ops.alertEvents.detail.historyLoading') }}</p>
          <p v-else-if="history.length === 0" class="ops-empty">{{ t('admin.ops.alertEvents.detail.historyEmpty') }}</p>
          <table v-else class="ops-dtable">
            <thead>
              <tr>
                <th scope="col">{{ t('admin.ops.alertEvents.table.time') }}</th>
                <th scope="col">{{ t('admin.ops.alertEvents.table.status') }}</th>
                <th scope="col" class="is-num">{{ t('admin.ops.alertEvents.table.metric') }}</th>
                <th scope="col" class="is-num">{{ t('admin.ops.alertEvents.table.duration') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="it in history" :key="it.id">
                <td class="num">{{ formatDateTime(it.fired_at || it.created_at) }}</td>
                <td><span class="status" :data-tone="statusTone(it.status)"><i class="status__dot"></i><span>{{ formatStatusLabel(it.status) }}</span></span></td>
                <td class="num is-num">{{ metricText(it.metric_value) }} / {{ metricText(it.threshold_value) }}</td>
                <td class="num is-num">{{ formatDurationLabel(it) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </UiDrawer>
  </section>
</template>

<script setup lang="ts">
/*
 * Alerts (prototype pages/ops.js §alerts + the old alert events card): by default the alerts fired in the board's
 * window, for its platform and group, with their recoveries (a recovery after the window says so; an open one says
 * "not recovered by hh:mm"). The filter popover keeps the old card's longer ranges, severity, status and e-mail
 * filters. Pages follow the fired_at + id cursor ("load more"). A row opens the drawer: description, rule, dimensions,
 * times, e-mail, the same rule's recent history, silence and manual resolve, as before.
 */
import { computed, onMounted, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiButton from '@/components/ui/UiButton.vue'
import Icon from '@/components/icons/Icon.vue'
import { opsAPI, type AlertEventsQuery } from '@/api/admin/ops'
import type { AlertEvent } from '../types'
import { formatDateTime } from '../utils/opsFormatters'
import { NO, fmtDur, hhmm, mdhm } from '../utils/opsBoard'

const props = withDefaults(
  defineProps<{
    /** The board's window: absolute start and end (or a time_range before the first load) */
    window?: { time_range?: string; start_time?: string; end_time?: string }
    windowText?: string
    scopeText?: string
    platform?: string
    groupId?: number | null
    refreshToken?: number
  }>(),
  { window: () => ({ time_range: '1h' }), windowText: '', scopeText: '', platform: '', groupId: null, refreshToken: 0 }
)

const emit = defineEmits<{
  /** The alerts of the board's window (for the time charts' marks); empty on a longer range */
  (e: 'windowEvents', list: AlertEvent[]): void
}>()

const { t } = useI18n()
const appStore = useAppStore()


const PAGE_SIZE = 10
/** The time charts' marks follow the same cursor past the list's first page, up to this many pages, one every
 *  READ_AHEAD_GAP_MS (the reads stay sparse; a newer load or unmount stops them) */
const MARKER_PAGES = 5
const READ_AHEAD_GAP_MS = 400

const loading = ref(false)
const loadingMore = ref(false)
const events = ref<AlertEvent[]>([])
const hasMore = ref(true)
let listRequestId = 0
onBeforeUnmount(() => { listRequestId++ })

/* The window's alerts for the marks: the loaded list plus the pages read ahead for the marks only (not listed) */
let markerExtra: AlertEvent[] = []
function emitWindow() {
  if (timeRange.value !== 'window') return emit('windowEvents', [])
  const seen = new Set(events.value.map((e) => e.id))
  emit('windowEvents', [...events.value, ...markerExtra.filter((e) => !seen.has(e.id))])
}
async function readAheadForMarks(requestId: number, first: AlertEvent[]) {
  let page = first
  for (let i = 1; i < MARKER_PAGES && page.length === PAGE_SIZE; i++) {
    await new Promise((resolve) => setTimeout(resolve, READ_AHEAD_GAP_MS))
    if (requestId !== listRequestId) return
    const last = page[page.length - 1]
    try {
      page = await opsAPI.listAlertEvents(buildQuery({ before_fired_at: last.fired_at || last.created_at, before_id: last.id }))
    } catch {
      return
    }
    if (requestId !== listRequestId || !Array.isArray(page)) return
    markerExtra = [...markerExtra, ...page]
    emitWindow()
  }
}

// Detail modal
const showDetail = ref(false)
const selected = ref<AlertEvent | null>(null)
const detailLoading = ref(false)
const detailActionLoading = ref(false)
const historyLoading = ref(false)
const history = ref<AlertEvent[]>([])
const historyRange = ref('7d')
const historyRangeOptions = computed(() => [
  { value: '7d', label: t('admin.ops.timeRange.7d') },
  { value: '30d', label: t('admin.ops.timeRange.30d') }
])

const silenceDuration = ref('1h')
const silenceDurationOptions = computed(() => [
  { value: '1h', label: t('admin.ops.timeRange.1h') },
  { value: '24h', label: t('admin.ops.timeRange.24h') },
  { value: '7d', label: t('admin.ops.timeRange.7d') }
])

// Filters: 'window' follows the board; the longer ranges are the old card's.
const timeRange = ref('window')
const timeRangeOptions = computed(() => [
  { value: 'window', label: t('admin.ops.board.alert.thisWindow') },
  { value: '24h', label: t('admin.ops.timeRange.24h') },
  { value: '7d', label: t('admin.ops.timeRange.7d') },
  { value: '30d', label: t('admin.ops.timeRange.30d') }
])

const severity = ref<string>('')
const severityOptions = computed(() => [
  { value: '', label: t('common.all') },
  { value: 'P0', label: 'P0' },
  { value: 'P1', label: 'P1' },
  { value: 'P2', label: 'P2' },
  { value: 'P3', label: 'P3' }
])

const status = ref<string>('')
const statusOptions = computed(() => [
  { value: '', label: t('common.all') },
  { value: 'firing', label: t('admin.ops.alertEvents.status.firing') },
  { value: 'resolved', label: t('admin.ops.alertEvents.status.resolved') },
  { value: 'manual_resolved', label: t('admin.ops.alertEvents.status.manualResolved') }
])

const emailSent = ref<string>('')
const emailSentOptions = computed(() => [
  { value: '', label: t('common.all') },
  { value: 'true', label: t('admin.ops.alertEvents.table.emailSent') },
  { value: 'false', label: t('admin.ops.alertEvents.table.emailIgnored') }
])

function buildQuery(overrides: Partial<AlertEventsQuery> = {}): AlertEventsQuery {
  const q: AlertEventsQuery = { limit: PAGE_SIZE }
  if (timeRange.value === 'window') {
    if (props.window.start_time && props.window.end_time) {
      q.start_time = props.window.start_time
      q.end_time = props.window.end_time
    } else {
      q.time_range = props.window.time_range || '1h'
    }
    if (props.platform) q.platform = props.platform
    if (props.groupId != null) q.group_id = props.groupId
  } else {
    q.time_range = timeRange.value
  }
  if (severity.value) q.severity = severity.value
  if (status.value) q.status = status.value
  if (emailSent.value === 'true') q.email_sent = true
  if (emailSent.value === 'false') q.email_sent = false
  return { ...q, ...overrides }
}

async function loadFirstPage() {
  const requestId = ++listRequestId
  loadingMore.value = false
  loading.value = true
  try {
    const data = await opsAPI.listAlertEvents(buildQuery())
    if (requestId !== listRequestId) return
    events.value = data
    hasMore.value = data.length === PAGE_SIZE
    markerExtra = []
    emitWindow()
    if (timeRange.value === 'window' && hasMore.value) void readAheadForMarks(requestId, data)
  } catch (err: any) {
    if (requestId !== listRequestId) return
    console.error('[OpsAlertEventsCard] Failed to load alert events', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.alertEvents.loadFailed'))
    events.value = []
    hasMore.value = false
  } finally {
    if (requestId === listRequestId) loading.value = false
  }
}

async function loadMore() {
  if (loadingMore.value || loading.value) return
  if (!hasMore.value) return
  const last = events.value[events.value.length - 1]
  if (!last) return

  const requestId = listRequestId
  loadingMore.value = true
  try {
    const data = await opsAPI.listAlertEvents(
      buildQuery({ before_fired_at: last.fired_at || last.created_at, before_id: last.id })
    )
    if (requestId !== listRequestId) return
    if (!data.length) {
      hasMore.value = false
      return
    }
    events.value = [...events.value, ...data]
    if (data.length < PAGE_SIZE) hasMore.value = false
    emitWindow()
  } catch (err: any) {
    if (requestId !== listRequestId) return
    console.error('[OpsAlertEventsCard] Failed to load more alert events', err)
    hasMore.value = false
  } finally {
    if (requestId === listRequestId) loadingMore.value = false
  }
}


function getDimensionString(event: AlertEvent | null | undefined, key: string): string {
  const v = event?.dimensions?.[key]
  if (v == null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return ''
}

function formatDurationMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms))
  const sec = Math.floor(safe / 1000)
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h`
  const day = Math.floor(hr / 24)
  return `${day}d`
}

function formatDurationLabel(event: AlertEvent): string {
  const firedAt = new Date(event.fired_at || event.created_at)
  if (Number.isNaN(firedAt.getTime())) return '-'
  const resolvedAtStr = event.resolved_at || null
  const status = String(event.status || '').trim().toLowerCase()

  if (resolvedAtStr) {
    const resolvedAt = new Date(resolvedAtStr)
    if (!Number.isNaN(resolvedAt.getTime())) {
      const ms = resolvedAt.getTime() - firedAt.getTime()
      const prefix = status === 'manual_resolved'
        ? t('admin.ops.alertEvents.status.manualResolved')
        : t('admin.ops.alertEvents.status.resolved')
      return `${prefix} ${formatDurationMs(ms)}`
    }
  }

  const now = Date.now()
  const ms = now - firedAt.getTime()
  return `${t('admin.ops.alertEvents.status.firing')} ${formatDurationMs(ms)}`
}

function formatDimensionsSummary(event: AlertEvent): string {
  const parts: string[] = []
  const platform = getDimensionString(event, 'platform')
  if (platform) parts.push(`platform=${platform}`)
  const groupId = event.dimensions?.group_id
  if (groupId != null && groupId !== '') parts.push(`group_id=${String(groupId)}`)
  const region = getDimensionString(event, 'region')
  if (region) parts.push(`region=${region}`)
  return parts.length ? parts.join(' ') : '-'
}

/*
 * The drawer walks events quickly (next / previous, J / K), so every read for it is claimed by a ticket: a detail or
 * history answer lands only if it is still the newest one asked for and its event is still the one open. Closing or
 * moving on voids the tickets; the actions capture their event when pressed.
 */
let detailTicket = 0
let historyTicket = 0

function closeDetail() {
  detailTicket++
  historyTicket++
  showDetail.value = false
  selected.value = null
  history.value = []
  detailLoading.value = false
  historyLoading.value = false
}

async function openDetail(row: AlertEvent) {
  const ticket = ++detailTicket
  showDetail.value = true
  selected.value = row
  history.value = []
  detailLoading.value = true

  const history$ = loadHistory()
  try {
    const detail = await opsAPI.getAlertEvent(row.id)
    if (ticket !== detailTicket || selected.value?.id !== row.id) return
    selected.value = detail
  } catch (err: any) {
    if (ticket !== detailTicket) return
    console.error('[OpsAlertEventsCard] Failed to load alert detail', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.alertEvents.detail.loadFailed'))
  } finally {
    if (ticket === detailTicket) detailLoading.value = false
  }
  await history$
}

async function loadHistory() {
  const ev = selected.value
  const ticket = ++historyTicket
  if (!ev) {
    history.value = []
    historyLoading.value = false
    return
  }

  historyLoading.value = true
  try {
    const platform = getDimensionString(ev, 'platform')
    const groupIdRaw = ev.dimensions?.group_id
    const groupId = typeof groupIdRaw === 'number' ? groupIdRaw : undefined

    const items = await opsAPI.listAlertEvents({
      limit: 20,
      time_range: historyRange.value,
      platform: platform || undefined,
      group_id: groupId,
      status: ''
    })
    if (ticket !== historyTicket || selected.value?.id !== ev.id) return

    // Best-effort: narrow to same rule_id + dimensions
    history.value = items.filter((it) => {
      if (it.rule_id !== ev.rule_id) return false
      const p1 = getDimensionString(it, 'platform')
      const p2 = getDimensionString(ev, 'platform')
      if ((p1 || '') !== (p2 || '')) return false
      const g1 = it.dimensions?.group_id
      const g2 = ev.dimensions?.group_id
      return (g1 ?? null) === (g2 ?? null)
    })
  } catch (err: any) {
    if (ticket !== historyTicket) return
    console.error('[OpsAlertEventsCard] Failed to load alert history', err)
    history.value = []
  } finally {
    if (ticket === historyTicket) historyLoading.value = false
  }
}

function durationToUntilRFC3339(duration: string): string {
  const now = Date.now()
  if (duration === '1h') return new Date(now + 60 * 60 * 1000).toISOString()
  if (duration === '24h') return new Date(now + 24 * 60 * 60 * 1000).toISOString()
  if (duration === '7d') return new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString()
  return new Date(now + 60 * 60 * 1000).toISOString()
}

async function silenceAlert() {
  const ev = selected.value
  if (!ev) return
  if (detailActionLoading.value) return
  detailActionLoading.value = true
  try {
    const platform = getDimensionString(ev, 'platform')
    const groupIdRaw = ev.dimensions?.group_id
    const groupId = typeof groupIdRaw === 'number' ? groupIdRaw : null
    const region = getDimensionString(ev, 'region') || null

    await opsAPI.createAlertSilence({
      rule_id: ev.rule_id,
      platform: platform || '',
      group_id: groupId ?? undefined,
      region: region ?? undefined,
      until: durationToUntilRFC3339(silenceDuration.value),
      reason: `silence from UI (${silenceDuration.value})`
    })

    appStore.showSuccess(t('admin.ops.alertEvents.detail.silenceSuccess'))
  } catch (err: any) {
    console.error('[OpsAlertEventsCard] Failed to silence alert', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.alertEvents.detail.silenceFailed'))
  } finally {
    detailActionLoading.value = false
  }
}

async function manualResolve() {
  const ev = selected.value
  if (!ev) return
  if (detailActionLoading.value) return
  detailActionLoading.value = true
  try {
    await opsAPI.updateAlertEventStatus(ev.id, 'manual_resolved')
    appStore.showSuccess(t('admin.ops.alertEvents.detail.manualResolvedSuccess'))

    // Refresh the list, and the detail and history if the drawer still shows this event
    await loadFirstPage()
    if (selected.value?.id !== ev.id) return
    const ticket = ++detailTicket
    const detail = await opsAPI.getAlertEvent(ev.id)
    if (ticket !== detailTicket || selected.value?.id !== ev.id) return
    selected.value = detail
    await loadHistory()
  } catch (err: any) {
    console.error('[OpsAlertEventsCard] Failed to resolve alert', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.alertEvents.detail.manualResolvedFailed'))
  } finally {
    detailActionLoading.value = false
  }
}

onMounted(() => {
  loadFirstPage()
})

watch([timeRange, severity, status, emailSent], () => {
  events.value = []
  hasMore.value = true
  loadFirstPage()
})

// The board's window, platform, group or a refresh: reload while following the board.
watch(
  () => [props.window.start_time, props.window.end_time, props.window.time_range, props.platform, props.groupId, props.refreshToken] as const,
  () => {
    if (timeRange.value === 'window') loadFirstPage()
  }
)

watch(historyRange, () => {
  if (showDetail.value) loadHistory()
})

function formatStatusLabel(status: string | undefined): string {
  const s = String(status || '').trim().toLowerCase()
  if (!s) return '-'
  if (s === 'firing') return t('admin.ops.alertEvents.status.firing')
  if (s === 'resolved') return t('admin.ops.alertEvents.status.resolved')
  if (s === 'manual_resolved') return t('admin.ops.alertEvents.status.manualResolved')
  return s.toUpperCase()
}

const empty = computed(() => events.value.length === 0 && !loading.value)

/* ---------- the redesign's rows ---------- */

function sevTone(sev: string | undefined): 'err' | 'warn' | 'neutral' {
  const s = String(sev || '').trim().toLowerCase()
  if (s === 'p0' || s === 'p1' || s === 'critical') return 'err'
  if (s === 'p2' || s === 'warning') return 'warn'
  return 'neutral'
}
function statusTone(st: string | undefined): 'err' | 'ok' | 'neutral' {
  const s = String(st || '').trim().toLowerCase()
  return s === 'firing' ? 'err' : s === 'resolved' ? 'ok' : 'neutral'
}
const winEnd = computed(() => (props.window.end_time ? Date.parse(props.window.end_time) : Date.now()))
/** When it recovered, relative to the board's window (or the list's now on a longer range) */
function recovery(ev: AlertEvent): { kind: 'in' | 'out' | 'open'; at: string; dur: string } {
  const f = Date.parse(ev.fired_at || ev.created_at)
  const end = timeRange.value === 'window' ? winEnd.value : Date.now()
  if (ev.resolved_at) {
    const r = Date.parse(ev.resolved_at)
    return { kind: r < end ? 'in' : 'out', at: when(r), dur: fmtDur(r - f) }
  }
  return { kind: 'open', at: when(end), dur: '' }
}
/** hh:mm in the board's window; with the date on the longer ranges, where events span days */
function when(ts: number | string): string {
  return timeRange.value === 'window' ? hhmm(ts) : mdhm(ts)
}
function metricText(v: number | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? String(+v.toFixed(2)) : NO
}

const filterOpen = ref(false)
const filterAnchor = ref<HTMLElement | null>(null)
function openFilter(e: MouseEvent) {
  filterAnchor.value = e.currentTarget as HTMLElement
  filterOpen.value = true
}
const activeFilters = computed(() =>
  [
    timeRange.value !== 'window' ? timeRangeOptions.value.find((o) => o.value === timeRange.value)?.label : '',
    severity.value,
    status.value ? statusOptions.value.find((o) => o.value === status.value)?.label : '',
    emailSent.value ? emailSentOptions.value.find((o) => o.value === emailSent.value)?.label : ''
  ].filter(Boolean) as string[]
)
function clearFilters() {
  timeRange.value = 'window'
  severity.value = ''
  status.value = ''
  emailSent.value = ''
}

/* ---------- drawer navigation ---------- */
const pos = computed(() => (selected.value ? events.value.findIndex((e) => e.id === selected.value?.id) : -1))
function step(d: number) {
  const next = events.value[pos.value + d]
  if (next) void openDetail(next)
}
const filterGroups = reactive([
  { key: 'range', model: timeRange, options: timeRangeOptions },
  { key: 'severity', model: severity, options: severityOptions },
  { key: 'status', model: status, options: statusOptions },
  { key: 'email', model: emailSent, options: emailSentOptions }
])

defineExpose({ openDetail, loadMore, events, loading, loadingMore, hasMore })
</script>
