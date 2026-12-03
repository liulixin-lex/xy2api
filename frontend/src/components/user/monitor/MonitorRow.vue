<template>
  <li class="mr" :data-status="band" data-testid="monitor-row">
    <!-- The row opens its detail: one button laid over the whole row (under the strip, which reads its own checks). -->
    <button type="button" class="mr-open" :aria-label="item.name" data-testid="monitor-row-open" @click="emit('open')"></button>

    <!-- The header line: the latest check's state as a filled circle with its mark, the channel's name, its primary
         model quiet in the code face (and how many more models), the three readings at the right end. On a phone the
         readings take a line of their own under the name. -->
    <div class="mr-head">
      <span class="mr-icon" :data-band="band" role="img" :aria-label="statusLabel(item.primary_status)" data-testid="monitor-state">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path v-if="band === 'ok'" d="M4.25 8.4l2.4 2.4 5.1-5.3" />
          <template v-else-if="band === 'warn'">
            <path d="M8 4.25v4.6" />
            <circle cx="8" cy="11.6" r="1.05" />
          </template>
          <path v-else-if="band === 'err'" d="M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2" />
          <path v-else d="M5.25 8h5.5" />
        </svg>
      </span>
      <span class="mr-id">
        <span class="mr-name">{{ item.name }}</span>
        <!-- 纯配额模式主模型是占位符 "quota"，展示层替换为本地化「配额」标签 -->
        <span class="mr-model">{{ formatMonitorModel(item.primary_model) }}</span>
        <span v-if="extraCount" class="mr-more" data-testid="monitor-more-models">{{ t('channelStatus.row.moreModels', { n: extraCount }) }}</span>
        <!-- The user's rate for the channel's group, when it is one of theirs (kept from the card; the owner's reference
             status page writes the rate after the name), and the group when it is not the channel's own name. -->
        <span v-if="rate != null" class="mr-rate" :data-tier="rateBand(rate) || undefined" data-testid="monitor-rate"><span class="mr-rate__k">{{ t('channelStatus.userRate') }}</span><span class="mr-rate__v">{{ formatRate(rate) }}</span></span>
        <span v-if="item.group_name && item.group_name !== item.name" class="mr-group" data-testid="monitor-group">{{ item.group_name }}</span>
      </span>
      <MonitorFigures
        class="mr-figs"
        layout="row"
        :availability-value="availabilityValue"
        :availability-label="t('channelStatus.row.availability')"
        :latency-ms="item.primary_latency_ms"
        :ping-ms="item.primary_ping_latency_ms"
      />
    </div>

    <!-- 配额模式：最新用量/余额快照，紧凑地夹在标题行和记录条之间（服务端已按系统开关剥离，此处 flag 为纵深防御） -->
    <MonitorQuotaView v-if="quotaVisible" :snapshot="item.latest_quota" class="mr-quota" />

    <MonitorTimeline bare class="mr-strip" :buckets="item.timeline" :countdown-seconds="countdownSeconds" :label="item.name" />
  </li>
</template>

<script setup lang="ts">
/*
 * A channel's status row (round 17, the owner's layout 「A」, after an OpenAI-style status page; it replaces round 11's
 * card): the header line (state, name, model, the three readings) over the primary model's last checks across the
 * full width. A press anywhere but the strip opens the detail.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UserMonitorView } from '@/api/channelMonitor'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { monitorBand } from '@/components/admin/monitor/monitorStatus'
import { isChannelMonitorQuotaVisible } from '@/utils/featureFlags'
import { rateBand } from '@/utils/rateTier'
import MonitorQuotaView from '@/components/common/MonitorQuotaView.vue'
import MonitorFigures from './MonitorFigures.vue'
import MonitorTimeline from './MonitorTimeline.vue'
import './monitorDesk.css'

const props = defineProps<{
  item: UserMonitorView
  /** The availability for the page's window (null before the first check, or while the window's figures load). */
  availabilityValue: number | null
  /** The user's rate for this channel's group, when the group is one of theirs. */
  rate?: number | null
  countdownSeconds: number
}>()

/** The rate as the plaza and the keys write it: up to three decimals, a times sign. */
function formatRate(rate: number): string {
  return `${Number(rate.toFixed(3))}×`
}

const emit = defineEmits<{
  (e: 'open'): void
}>()

const { t } = useI18n()
const { statusLabel, formatMonitorModel } = useChannelMonitorFormat()

const band = computed(() => monitorBand(props.item.primary_status))
const extraCount = computed(() => props.item.extra_models?.length ?? 0)
const quotaVisible = computed(() => isChannelMonitorQuotaVisible() && !!props.item.latest_quota)
</script>
