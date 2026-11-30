<template>
  <article class="mc" :data-status="item.primary_status" data-testid="monitor-card">
    <!-- The card opens its detail: one button laid over the whole card (under the strip, which reads its checks). -->
    <button type="button" class="mc-open" :aria-label="item.name" data-testid="monitor-card-open" @click="emit('click')"></button>

    <span class="mc-head">
      <span class="mc-mark" :data-pf="item.provider">
        <ProviderIcon :provider="item.provider" :size="18" />
        <span class="sr-only">{{ providerLabel(item.provider) }}</span>
      </span>
      <span class="mc-id">
        <span class="mc-name">{{ item.name }}</span>
        <span class="mc-sub">
          <!-- 纯配额模式主模型是占位符 "quota"，展示层替换为本地化「配额」标签 -->
          <span class="mc-model">{{ formatMonitorModel(item.primary_model) }}</span>
          <template v-if="item.group_name && item.group_name !== item.name"><span class="ld-sep">·</span><span>{{ item.group_name }}</span></template>
        </span>
      </span>
      <span class="mc-tags">
        <span v-if="rate != null" class="mc-rate" :data-tier="rateBand(rate) || undefined" data-testid="monitor-rate">{{ formatRate(rate) }}</span>
        <MonitorStatePill :status="item.primary_status" />
      </span>
    </span>

    <!-- One line of readings (a quiet word, the figure in its band's ink) and the window's availability large on the
         right, in its band's colour; the window is the bar's tab, so the figure needs no word of its own. -->
    <span class="mc-figs">
      <span class="mc-fig">
        <span class="mc-fig__k">{{ t('monitorCommon.dialogLatency') }}</span>
        <span class="mc-fig__v" :class="response.tone">{{ response.value }}<span v-if="response.unit" class="mc-fig__u">{{ response.unit }}</span></span>
      </span>
      <span class="mc-fig">
        <span class="mc-fig__k">{{ t('monitorCommon.endpointPing') }}</span>
        <span class="mc-fig__v" :class="ping.tone">{{ ping.value }}<span v-if="ping.unit" class="mc-fig__u">{{ ping.unit }}</span></span>
      </span>
      <span class="mc-avail" :class="availabilityTone" data-testid="monitor-availability"><span class="sr-only">{{ availabilityLabel }} </span>{{ availabilityNumber }}<span v-if="availabilityNumber !== empty" class="mc-avail__u">%</span></span>
    </span>

    <!-- 配额模式：最新用量/余额快照（服务端已按系统开关剥离，此处 flag 为纵深防御） -->
    <MonitorQuotaView v-if="quotaVisible" :snapshot="item.latest_quota" class="mc-quota" />

    <MonitorTimeline
      :buckets="item.timeline"
      :countdown-seconds="countdownSeconds"
      :note="extraModelsCountLabel"
    />
  </article>
</template>

<script setup lang="ts">
/*
 * A channel's card (round 11, after the owner's reference): the provider's mark in a pale block of its colour, the
 * name over the model (and the group when it is not the name), the group's rate as a small capsule in its band and
 * the state capsule; one line of readings with the availability large on the right; the last checks at the foot.
 * A press anywhere but the strip opens the detail.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UserMonitorView } from '@/api/channelMonitor'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { availabilityBand, latencyBand, readingInk } from '@/components/admin/monitor/monitorStatus'
import { rateBand } from '@/utils/rateTier'
import MonitorStatePill from './MonitorStatePill.vue'
import '@/components/desk/list/listDesk.css'
import './monitorDesk.css'
import { isChannelMonitorQuotaVisible } from '@/utils/featureFlags'
import ProviderIcon from './ProviderIcon.vue'
import MonitorTimeline from './MonitorTimeline.vue'
import MonitorQuotaView from '@/components/common/MonitorQuotaView.vue'

const props = defineProps<{
  item: UserMonitorView
  window: '7d' | '15d' | '30d'
  availabilityValue: number | null
  countdownSeconds: number
  /** The rate of the channel's group for this user, when the group is one of theirs. */
  rate?: number | null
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
  return { value: formatLatency(ms), unit: band === 'none' ? '' : 'ms', tone: readingInk(band) }
}
const response = computed(() => latencyFigure(props.item.primary_latency_ms, 'response'))
const ping = computed(() => latencyFigure(props.item.primary_ping_latency_ms, 'ping'))

const availabilityLabel = computed(() => `${t('monitorCommon.availabilityPrefix')} ${t(`channelStatus.windowTab.${props.window}`)}`)
const empty = t('monitorCommon.latencyEmpty')
const availabilityNumber = computed(() => {
  const v = props.availabilityValue
  return v == null || Number.isNaN(v) ? empty : v.toFixed(2)
})
/** Green from 99%, amber from 95%, red below; the quiet ink when there is none. */
const availabilityTone = computed(() => readingInk(availabilityBand(props.availabilityValue)))

/** The rate as the plaza and the keys write it: up to three decimals, a times sign. */
function formatRate(rate: number): string {
  return `${Number(rate.toFixed(3))}×`
}

const extraModelsCountLabel = computed(() => {
  const count = props.item.extra_models?.length ?? 0
  if (count === 0) return ''
  return t('monitorCommon.extraModelsCount', { n: count })
})
</script>
