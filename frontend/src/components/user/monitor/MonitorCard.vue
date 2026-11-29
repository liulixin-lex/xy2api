<template>
  <button type="button" class="paper mc" :data-status="item.primary_status" @click="emit('click')">
    <span class="mc-head">
      <span class="mc-name">{{ item.name }}</span>
      <span class="ld-state mc-state" :class="{ 'is-quiet': item.primary_status === 'operational' }">
        <StatusDot :tone="monitorStatusTone(item.primary_status)" />{{ statusLabel(item.primary_status) }}
      </span>
    </span>
    <span class="mc-sub">
      <ProviderIcon :provider="item.provider" :size="14" class="mc-prov" />
      <span>{{ providerLabel(item.provider) }}</span>
      <span class="ld-sep">·</span>
      <!-- 纯配额模式主模型是占位符 "quota"，展示层替换为本地化「配额」标签 -->
      <span class="mc-model">{{ formatMonitorModel(item.primary_model) }}</span>
      <template v-if="item.group_name"><span class="ld-sep">·</span><span>{{ item.group_name }}</span></template>
    </span>

    <MonitorMetricPair
      :primary-label="t('monitorCommon.dialogLatency')"
      :primary-value="formatLatency(item.primary_latency_ms)"
      primary-unit="ms"
      :secondary-label="t('monitorCommon.endpointPing')"
      :secondary-value="formatLatency(item.primary_ping_latency_ms)"
      secondary-unit="ms"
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
import StatusDot from '@/components/common/StatusDot.vue'
import { monitorStatusTone } from '@/components/admin/monitor/monitorStatus'
import '@/components/admin/listDesk/listDesk.css'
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
  statusLabel,
  providerLabel,
  formatLatency,
  formatMonitorModel,
} = useChannelMonitorFormat()

const quotaVisible = computed(
  () => isChannelMonitorQuotaVisible() && !!props.item.latest_quota
)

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
