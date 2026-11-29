<template>
  <button type="button" class="mc" :data-status="item.primary_status" @click="emit('click')">
    <span class="mc-head">
      <span class="mc-name">{{ item.name }}</span>
      <MonitorStatePill :status="item.primary_status" class="mc-state" />
    </span>
    <span class="mc-sub">
      <span class="mprov" :class="providerTagClass(item.provider)">
        <ProviderIcon :provider="item.provider" :size="12" />{{ providerLabel(item.provider) }}
      </span>
      <!-- 纯配额模式主模型是占位符 "quota"，展示层替换为本地化「配额」标签 -->
      <span class="mc-model">{{ formatMonitorModel(item.primary_model) }}</span>
      <template v-if="item.group_name"><span class="ld-sep">·</span><span>{{ item.group_name }}</span></template>
    </span>

    <MonitorMetricPair
      :primary-label="t('monitorCommon.dialogLatency')"
      :primary-value="response.value"
      :primary-unit="response.unit"
      :primary-tone="response.tone"
      :secondary-label="t('monitorCommon.endpointPing')"
      :secondary-value="ping.value"
      :secondary-unit="ping.unit"
      :secondary-tone="ping.tone"
    >
      <MonitorAvailabilityRow
        :window-label="availabilityLabel"
        :value="availabilityValue"
        :samples-label="extraModelsCountLabel"
      />
    </MonitorMetricPair>

    <!-- 配额模式：最新用量/余额快照（服务端已按系统开关剥离，此处 flag 为纵深防御） -->
    <MonitorQuotaView v-if="quotaVisible" :snapshot="item.latest_quota" class="mc-quota" />

    <MonitorTimeline
      :buckets="item.timeline"
      :countdown-seconds="countdownSeconds"
    />
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UserMonitorView } from '@/api/channelMonitor'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { MONITOR_INK, latencyBand, providerTagClass } from '@/components/admin/monitor/monitorStatus'
import MonitorStatePill from './MonitorStatePill.vue'
import '@/components/desk/list/listDesk.css'
import './monitorDesk.css'
import { isChannelMonitorQuotaVisible } from '@/utils/featureFlags'
import ProviderIcon from './ProviderIcon.vue'
import MonitorMetricPair from './MonitorMetricPair.vue'
import MonitorAvailabilityRow from './MonitorAvailabilityRow.vue'
import MonitorTimeline from './MonitorTimeline.vue'
import MonitorQuotaView from '@/components/common/MonitorQuotaView.vue'

const props = defineProps<{
  item: UserMonitorView
  window: '7d' | '15d' | '30d'
  availabilityValue: number | null
  countdownSeconds: number
}>()

const emit = defineEmits<{
  (e: 'click'): void
}>()

const { t } = useI18n()
const {
  providerLabel,
  formatLatency,
  formatMonitorModel,
} = useChannelMonitorFormat()

const quotaVisible = computed(
  () => isChannelMonitorQuotaVisible() && !!props.item.latest_quota
)

/** A latency in its band's ink with its unit; with no check yet the empty mark alone, in the quiet ink. */
function latencyFigure(ms: number | null | undefined, kind: 'response' | 'ping') {
  const band = latencyBand(ms, kind)
  if (band === 'none') return { value: formatLatency(ms), unit: '', tone: 'is-none' }
  return { value: formatLatency(ms), unit: 'ms', tone: MONITOR_INK[band] }
}
const response = computed(() => latencyFigure(props.item.primary_latency_ms, 'response'))
const ping = computed(() => latencyFigure(props.item.primary_ping_latency_ms, 'ping'))

const availabilityLabel = computed(() => {
  const win = t(`channelStatus.windowTab.${props.window}`)
  return `${t('monitorCommon.availabilityPrefix')} ${win}`
})

const extraModelsCountLabel = computed(() => {
  const count = props.item.extra_models?.length ?? 0
  if (count === 0) return undefined
  return t('monitorCommon.extraModelsCount', { n: count })
})
</script>
