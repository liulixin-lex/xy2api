<template>
  <BaseDialog
    :show="show"
    :title="title"
    width="wide"
    @close="$emit('close')"
  >
    <!-- The primary model's last checks, with their count, the next refresh and the two ends: the row's strip. -->
    <MonitorTimeline v-if="timeline" class="md-hist" :buckets="timeline" :countdown-seconds="countdownSeconds ?? 0" />
    <!-- 配额模式：最新用量/余额快照（round 18: it leaves the status row, a line of a table, for the detail; 服务端已按系统开关剥离，
         此处 flag 为纵深防御） -->
    <MonitorQuotaView v-if="quotaVisible" :snapshot="quota" class="md-quota" />
    <div v-if="loading" class="md-state">
      {{ t('common.loading') }}
    </div>
    <div v-else-if="!detail" class="md-state">
      {{ t('channelStatus.detailLoadError') }}
    </div>
    <div v-else class="md-scroll overflow-x-auto">
      <table class="md-table">
        <thead>
          <tr>
            <th>{{ t('channelStatus.detailColumns.model') }}</th>
            <th>{{ t('channelStatus.detailColumns.latestStatus') }}</th>
            <th>{{ t('channelStatus.detailColumns.latestLatency') }}</th>
            <th>{{ t('channelStatus.detailColumns.availability7d') }}</th>
            <th>{{ t('channelStatus.detailColumns.availability15d') }}</th>
            <th>{{ t('channelStatus.detailColumns.availability30d') }}</th>
            <th>{{ t('channelStatus.detailColumns.avgLatency7d') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="m in detail.models"
            :key="m.model"
          >
            <td class="md-model"><template v-for="(part, i) in modelParts(m.model)" :key="i"><wbr v-if="i" /><span>{{ part }}</span></template></td>
            <td><MonitorStatePill :status="m.latest_status" /></td>
            <td class="md-num"><span :class="latencyInk(m.latest_latency_ms, 'response') || undefined">{{ formatLatency(m.latest_latency_ms) }}</span></td>
            <td v-for="days in WINDOWS" :key="days" class="md-num"><span :class="availability(m, days) == null ? 'is-none' : undefined">{{ formatPercent(availability(m, days)) }}</span></td>
            <td class="md-num"><span :class="latencyInk(m.avg_latency_7d_ms, 'response') || undefined">{{ formatLatency(m.avg_latency_7d_ms) }}</span></td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <div class="flex justify-end">
        <button @click="$emit('close')" class="btn btn-secondary">
          {{ t('channelStatus.closeDetail') }}
        </button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import MonitorStatePill from '@/components/user/monitor/MonitorStatePill.vue'
import MonitorTimeline from '@/components/user/monitor/MonitorTimeline.vue'
import MonitorQuotaView from '@/components/common/MonitorQuotaView.vue'
import { isChannelMonitorQuotaVisible } from '@/utils/featureFlags'
import type { MonitorQuotaSnapshot } from '@/api/admin/channelMonitor'
import { checkedAvailability, latencyInk } from '@/components/admin/monitor/monitorStatus'
import '@/components/desk/list/listDesk.css'
import '@/components/user/monitor/monitorDesk.css'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import {
  status as fetchChannelMonitorDetail,
  type UserMonitorDetail,
  type UserMonitorModelDetail,
  type MonitorTimelinePoint,
} from '@/api/channelMonitor'
import BaseDialog from '@/components/common/BaseDialog.vue'
import { breakOffsets } from '@/utils/breakText'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'

const props = defineProps<{
  show: boolean
  monitorId: number | null
  title: string
  /** The card's last checks (the list sends them; the detail API does not), shown here in full. */
  timeline?: MonitorTimelinePoint[] | null
  /** A quota monitor's latest usage or balance (the list sends it), between the checks and the models. */
  quota?: MonitorQuotaSnapshot | null
  countdownSeconds?: number
}>()

defineEmits<{
  (e: 'close'): void
}>()

const { t } = useI18n()
const appStore = useAppStore()
const { formatLatency, formatPercent, formatMonitorModel } = useChannelMonitorFormat()

// Keep the two halves of an identifier intact when the dialog needs to scroll.
function modelParts(model: string): string[] {
  const name = formatMonitorModel(model)
  const middle = name.length / 2
  const split = breakOffsets(name, 'slug').reduce((best, pos) =>
    Math.abs(pos - middle) < Math.abs(best - middle) ? pos : best, 0)
  return split ? [name.slice(0, split), name.slice(split)] : [name]
}

/**
 * Each reading coloured as a status row colours it (round 17, the owner's 「丙」): the latencies in their band's ink
 * (latencyInk: green under 10 s, amber to 30 s, red from 30 s), the 7 / 15 / 30 day availability plain; a model's
 * availability only once it has been checked (the empty mark in the quiet ink before).
 */
const WINDOWS = ['7d', '15d', '30d'] as const
function availability(m: UserMonitorModelDetail, days: (typeof WINDOWS)[number]) {
  return checkedAvailability(m.latest_status, m[`availability_${days}`])
}

const quotaVisible = computed(() => isChannelMonitorQuotaVisible() && !!props.quota)

const detail = ref<UserMonitorDetail | null>(null)
const loading = ref(false)
let requestVersion = 0

async function load(id: number) {
  const version = ++requestVersion
  detail.value = null
  loading.value = true
  try {
    const result = await fetchChannelMonitorDetail(id)
    if (version === requestVersion) detail.value = result
  } catch (err: unknown) {
    if (version !== requestVersion) return
    appStore.showError(extractApiErrorMessage(err, t('channelStatus.detailLoadError')))
  } finally {
    if (version === requestVersion) loading.value = false
  }
}

watch(
  () => [props.show, props.monitorId] as const,
  ([show, id], _, onCleanup) => {
    onCleanup(() => { requestVersion++ })
    if (!show) {
      detail.value = null
      return
    }
    if (id != null) void load(id)
  },
  { immediate: true },
)
</script>
