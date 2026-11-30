<template>
  <UiDrawer
    :open="open"
    :title="monitor?.name ?? ''"
    :width="560"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="monitor">{{ providerLabel(monitor.provider) }} · {{ checkModeLabel(monitor.check_mode) }}<template v-if="monitor.group_name"> · {{ monitor.group_name }}</template></span>
    </template>
    <!-- The status, as on the user's channel card (one shared piece each, round 11 after the owner's third reference):
         the three readings, then under a fine rule the primary model's last checks, all sixty here (the drawer is the
         detail; the blocks narrow to fit). The slots are there from the start, empty until the history comes, so
         nothing in the drawer moves. -->
    <template v-if="monitor" #header>
      <div class="md-status" data-test="monitor-drawer-head">
        <MonitorFigures
          :availability-value="checkedAvailability(monitor.primary_status, monitor.availability_7d)"
          :availability-label="t('admin.channelMonitor.columns.availability7d')"
          :latency-ms="monitor.primary_latency_ms"
          :ping-ms="latestPing"
        />
        <MonitorTimeline class="md-tl" fit="all" :buckets="history" :countdown-seconds="countdown" :length="HISTORY_LENGTH" data-test="monitor-drawer-history" />
      </div>
      <p v-if="monitor.api_key_decrypt_failed" class="ld-dnote ld-err">{{ t('admin.channelMonitor.apiKeyDecryptFailed') }}</p>
    </template>
    <template v-if="monitor">
      <section class="dsec" data-test="monitor-drawer-models">
        <div class="dsec__head"><span class="dsec__title">{{ t('admin.monitorDesk.models') }}</span></div>
        <ul class="ld-list">
          <li class="ld-list__row">
            <span class="ld-c">
              <span class="ld-c__p ld-c__p--strong ld-code">{{ formatMonitorModel(monitor.primary_model) }}</span>
              <span class="ld-c__s">{{ t('admin.monitorDesk.primary') }}</span>
            </span>
            <span class="md-read">
              <MonitorStatePill :status="monitor.primary_status" />
              <span class="ld-num ld-muted"><span :class="readingInk(latencyBand(monitor.primary_latency_ms, 'response'))">{{ formatLatency(monitor.primary_latency_ms) }}</span></span>
            </span>
          </li>
          <li v-for="model in extraModels" :key="model.model" class="ld-list__row">
            <span class="ld-code">{{ model.model }}</span>
            <span class="md-read">
              <MonitorStatePill :status="model.status" />
              <span class="ld-num ld-muted"><span :class="readingInk(latencyBand(model.latency_ms, 'response'))">{{ formatLatency(model.latency_ms) }}</span></span>
            </span>
          </li>
        </ul>
        <MonitorQuotaView :snapshot="monitor.latest_quota" />
      </section>
      <section class="dsec">
        <dl class="ld-kv">
          <template v-if="canSeeEndpoint && monitor.endpoint">
            <dt>{{ t('admin.channelMonitor.form.endpoint') }}</dt>
            <dd class="ld-code">{{ monitor.endpoint }}</dd>
          </template>
          <dt>{{ t('admin.channelMonitor.form.apiKey') }}</dt>
          <dd class="ld-code">{{ monitor.api_key_masked || '—' }}</dd>
          <dt>{{ t('admin.channelMonitor.columns.enabled') }}</dt>
          <dd>{{ monitor.enabled ? t('common.enabled') : t('common.disabled') }}</dd>
          <dt>{{ t('admin.channelMonitor.form.intervalSeconds') }}</dt>
          <dd class="ld-num">{{ monitor.interval_seconds }} s<template v-if="monitor.jitter_seconds"> ± {{ monitor.jitter_seconds }} s</template></dd>
          <dt>{{ t('admin.monitorDesk.lastChecked') }}</dt>
          <dd class="ld-num">{{ monitor.last_checked_at ? formatListDateTime(monitor.last_checked_at) : '—' }}</dd>
          <dt>{{ t('admin.monitorDesk.createdAt') }}</dt>
          <dd class="ld-num">{{ formatListDateTime(monitor.created_at, { seconds: false }) || '—' }}</dd>
        </dl>
      </section>
      <div v-if="canManage" class="ld-dacts">
        <button type="button" class="btn btn--secondary btn--sm" :disabled="running" data-test="drawer-run" @click="emit('run', monitor)">
          <Icon name="refresh" size="sm" :class="{ 'animate-spin': running }" />{{ t('admin.channelMonitor.runNow') }}
        </button>
        <button type="button" class="btn btn--ghost btn--sm" data-test="drawer-edit" @click="emit('edit', monitor)">
          <Icon name="edit" size="sm" />{{ t('common.edit') }}
        </button>
        <button type="button" class="btn btn--ghost btn--sm" :disabled="duplicating || Boolean(monitor.api_key_decrypt_failed)" data-test="drawer-duplicate" @click="emit('duplicate', monitor)">
          <Icon name="copy" size="sm" />{{ t('admin.channelMonitor.duplicate') }}
        </button>
        <button type="button" class="btn btn--ghost btn--sm ld-bulk__danger" data-test="drawer-delete" @click="emit('delete', monitor)">
          <Icon name="trash" size="sm" />{{ t('common.delete') }}
        </button>
      </div>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * A channel monitor's drawer (batch 3 page guide §1): the row opens it, previous / next (K / J) walk the page's rows.
 * The head is the channel's status as the user's card shows it (MonitorFigures, MonitorTimeline): the 7-day
 * availability, the latency and the endpoint ping of the latest check, and the primary model's last sixty checks;
 * then each model with its last state and latency (a quota monitor's snapshot under them), the check's settings
 * (whether it runs among them), and the row's actions.
 * The endpoint shows only with the upstream-address permission, as in the editor.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import MonitorStatePill from '@/components/user/monitor/MonitorStatePill.vue'
import MonitorTimeline from '@/components/user/monitor/MonitorTimeline.vue'
import MonitorFigures from '@/components/user/monitor/MonitorFigures.vue'
import MonitorQuotaView from '@/components/common/MonitorQuotaView.vue'
import Icon from '@/components/icons/Icon.vue'
import { formatListDateTime } from '@/utils/format'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { checkedAvailability, latencyBand, readingInk } from '../monitorStatus'
import { listHistory, type ChannelMonitor, type HistoryItem } from '@/api/admin/channelMonitor'

const props = defineProps<{
  open: boolean
  monitor: ChannelMonitor | null
  ids: number[]
  canManage: boolean
  canSeeEndpoint: boolean
  running: boolean
  duplicating: boolean
}>()
const emit = defineEmits<{
  'update:open': [value: boolean]
  navigate: [id: number]
  run: [monitor: ChannelMonitor]
  edit: [monitor: ChannelMonitor]
  duplicate: [monitor: ChannelMonitor]
  delete: [monitor: ChannelMonitor]
}>()
const { t } = useI18n()
const { providerLabel, checkModeLabel, formatMonitorModel, formatLatency } = useChannelMonitorFormat()

const index = computed(() => (props.monitor ? props.ids.indexOf(props.monitor.id) : -1))
const go = (step: number) => {
  const id = props.ids[index.value + step]
  if (id !== undefined) emit('navigate', id)
}
const extraModels = computed(() => props.monitor?.extra_models_status ?? [])

/* The primary model's last checks (the admin history API, newest first, as the strip wants them). A newer monitor or a
   new check asks again; an older answer never overwrites a newer one. */
const HISTORY_LENGTH = 60
const history = ref<HistoryItem[]>([])
/** The endpoint's ping at the latest check (the list does not carry it; the history's newest does). */
const latestPing = computed(() => history.value[0]?.ping_latency_ms ?? null)
let historySeq = 0
watch(
  () => [props.open, props.monitor?.id, props.monitor?.primary_model, props.monitor?.last_checked_at] as const,
  async ([open, id, model], before) => {
    const seq = ++historySeq
    if (!open || id == null) return
    if (before && before[1] !== id) history.value = []
    try {
      const answer = await listHistory(id, { model: model || undefined, limit: HISTORY_LENGTH })
      if (seq === historySeq) history.value = answer.items ?? []
    } catch {
      if (seq === historySeq) history.value = []
    }
  },
  { immediate: true }
)
/* The strip's "next check in n s": the last check plus the interval, ticking while the drawer is open */
const now = ref(Date.now())
let tick: ReturnType<typeof setInterval> | undefined
watch(
  () => props.open,
  (open) => {
    clearInterval(tick)
    tick = undefined
    if (open) {
      now.value = Date.now()
      tick = setInterval(() => (now.value = Date.now()), 1000)
    }
  },
  { immediate: true }
)
onBeforeUnmount(() => clearInterval(tick))
const countdown = computed(() => {
  const monitor = props.monitor
  if (!monitor) return 0
  const last = monitor.last_checked_at ? Date.parse(monitor.last_checked_at) : NaN
  if (!Number.isFinite(last)) return monitor.interval_seconds ?? 0
  return Math.max(0, Math.round((last + (monitor.interval_seconds ?? 0) * 1000 - now.value) / 1000))
})
</script>

<style scoped>
.md-status {
  display: grid;
  padding: 16px var(--cell-pad-x) 14px;
}
.md-tl {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--sp-div, var(--line));
}
.md-read {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 12px;
}
</style>
