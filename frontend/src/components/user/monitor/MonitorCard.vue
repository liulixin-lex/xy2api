<template>
  <article class="mc" :data-status="item.primary_status" data-hover-float data-testid="monitor-card">
    <!-- The card opens its detail: one button laid over the whole card (under the strip, which reads its checks). -->
    <button type="button" class="mc-open" :aria-label="item.name" data-testid="monitor-card-open" @click="emit('click')"></button>

    <!-- The head (the owner's third reference): the provider's mark in a pale block of its colour; the name in bold
         over the provider's tag and the user's rate as a figure tag; the model (and the group when it is not the name,
         and how many more models) quiet under them; the state capsule at the end. -->
    <span class="mc-head">
      <span class="mc-mark" :data-pf="item.provider" aria-hidden="true">
        <ProviderIcon :provider="item.provider" :size="20" />
      </span>
      <span class="mc-id">
        <span class="mc-name">{{ item.name }}</span>
        <span class="mc-tags">
          <span class="mprov" :data-pf="item.provider" data-testid="monitor-provider-tag">{{ providerLabel(item.provider) }}</span>
          <span v-if="rate != null" class="mc-rate" :data-tier="rateBand(rate) || undefined" data-testid="monitor-rate"><span class="mc-rate__k">{{ t('channelStatus.userRate') }}</span><span class="mc-rate__v">{{ formatRate(rate) }}</span></span>
        </span>
        <span class="mc-sub">
          <!-- 纯配额模式主模型是占位符 "quota"，展示层替换为本地化「配额」标签 -->
          <span class="mc-model">{{ formatMonitorModel(item.primary_model) }}</span>
          <template v-if="item.group_name && item.group_name !== item.name"><span class="ld-sep">·</span><span>{{ item.group_name }}</span></template>
          <template v-if="extraModelsCountLabel"><span class="ld-sep">·</span><span>{{ extraModelsCountLabel }}</span></template>
        </span>
      </span>
      <MonitorStatePill class="mc-state" :status="item.primary_status" />
    </span>

    <!-- The readings (and a quota monitor's snapshot), then the last checks: each band under a fine rule; the middle
         one takes the spare height so the checks line up at the foot of a row of cards. -->
    <div class="mc-sec mc-mid">
      <MonitorFigures
        :availability-value="availabilityValue"
        :availability-label="t('monitorCommon.availability')"
        :latency-ms="item.primary_latency_ms"
        :ping-ms="item.primary_ping_latency_ms"
      />
      <!-- 配额模式：最新用量/余额快照（服务端已按系统开关剥离，此处 flag 为纵深防御） -->
      <MonitorQuotaView v-if="quotaVisible" :snapshot="item.latest_quota" class="mc-quota" />
    </div>

    <MonitorTimeline class="mc-sec mc-rec" :buckets="item.timeline" :countdown-seconds="countdownSeconds" />
  </article>
</template>

<script setup lang="ts">
/*
 * A channel's card (round 11, the owner's third reference): three bands under fine rules. The head (mark, name,
 * provider and rate tags, the model, the state); the three readings (MonitorFigures, shared with the admin drawer);
 * the last checks (MonitorTimeline, shared too). A press anywhere but the strip opens the detail.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UserMonitorView } from '@/api/channelMonitor'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { rateBand } from '@/utils/rateTier'
import MonitorStatePill from './MonitorStatePill.vue'
import '@/components/desk/list/listDesk.css'
import './monitorDesk.css'
import { isChannelMonitorQuotaVisible } from '@/utils/featureFlags'
import ProviderIcon from './ProviderIcon.vue'
import MonitorTimeline from './MonitorTimeline.vue'
import MonitorFigures from './MonitorFigures.vue'
import MonitorQuotaView from '@/components/common/MonitorQuotaView.vue'

const props = defineProps<{
  item: UserMonitorView
  /** The page's window (the availability is read for it). */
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
const { providerLabel, formatMonitorModel } = useChannelMonitorFormat()

const quotaVisible = computed(
  () => isChannelMonitorQuotaVisible() && !!props.item.latest_quota
)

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
