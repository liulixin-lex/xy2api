<template>
  <li class="mr" :class="{ 'mr--more': group || rate != null }" :data-status="band" data-testid="monitor-row">
    <!-- One channel as a row of its panel's table (round 18, the owner's layout 「B」): one cell per column of the
         panel's header (渠道 | 模型 | 分组 | 倍率 | 近 60 次记录 | 可用率 | 响应时间 | PING), each laid in that column of
         the page's shared grid (monitorDesk.css; 分组 and 倍率 only when some row on the page fills them). Where the
         columns do not fit, the model goes under the name in the first column; on a phone the cells stack in lines
         (name and availability; model, response time and ping; group and rate when shown, mr--more; the strip). -->
    <!-- 渠道: the latest check's state as a filled circle with its mark, then the channel's name. The row opens its
         detail: one button laid over the whole row (under the strip, which reads its own checks). -->
    <span class="mr-c mr-c--name">
      <button type="button" class="mr-open" :aria-label="item.name" data-testid="monitor-row-open" @click="emit('open')"></button>
      <span class="mr-icon" :data-band="band" role="img" :aria-label="statusLabel(displayStatus)" data-testid="monitor-state">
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
      <span class="mr-name"><BreakText :text="item.name" kind="name" /></span>
    </span>

    <!-- 模型: the primary model in the code face, breaking only after its - _ . / when it must (BreakText; 纯配额模式主模型是
         占位符 "quota"，展示层替换为本地化「配额」标签). How many more models the channel checks is the detail's (its table
         lists every one): beside the model it would not fit the column on one line. -->
    <span class="mr-c mr-c--model mr-model" data-testid="monitor-model"><BreakText :text="formatMonitorModel(item.primary_model)" kind="slug" /></span>

    <!-- 分组: the group when it is not the channel's own name, plain (a name: never broken inside a word or bracket). -->
    <span v-if="group" class="mr-c mr-c--group mr-group" data-testid="monitor-group"><BreakText :text="group" kind="name" /></span>

    <!-- 倍率: the user's rate for the channel's group, when it is one of theirs: a figure in its band's colour, as the
         other rate columns write it (round 18: it leaves round 17's tag; owner decision 10: only the accounts list's
         账号倍率 is uncoloured). -->
    <span v-if="rate != null" class="mr-c mr-c--rate mr-num">
      <span class="mr-k">{{ t('channelStatus.userRate') }}</span>
      <span class="mr-v" :class="rateBandClass(rate)" data-testid="monitor-rate">{{ formatRate(rate) }}</span>
    </span>

    <MonitorTimeline bare class="mr-c mr-c--strip mr-strip" :buckets="item.timeline" :label="item.name" />

    <!-- 可用率 · 响应时间 · PING (monitorFigures' colours, round 17 「丙」): each figure right-aligned under its header; its
         word is for assistive tech (the header is drawn, not read), shown before the figure on a phone. A figure whose
         value changes (another window, a refresh) comes into focus once (v-blur-swap, round 22). -->
    <span v-for="f in figures" :key="f.key" class="mr-c mr-num" :class="`mr-c--${f.key}`">
      <span class="mr-k">{{ f.label }}</span>
      <span v-blur-swap="f.value + f.unit" class="mr-v" :class="f.tone || undefined" :data-testid="f.testid">{{ f.value }}<span v-if="f.unit" class="mr-u">{{ f.unit }}</span></span>
    </span>
  </li>
</template>

<script setup lang="ts">
/*
 * A channel's status row (round 17 replaced round 11's card with a row; round 18, the owner's layout 「B」, makes the
 * row a line of a table): state and name, model, group, the user's rate, the primary model's last checks, the three
 * readings. A press anywhere but the strip opens the detail (the quota snapshot is there, with every model).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UserMonitorView } from '@/api/channelMonitor'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { monitorBand } from '@/components/admin/monitor/monitorStatus'
import { rateBandClass } from '@/utils/rateTier'
import BreakText from '@/components/common/BreakText.vue'
import MonitorTimeline from './MonitorTimeline.vue'
import { monitorFigures, rowGroup } from './monitorFigures'
import { vBlurSwap } from '@/utils/swapIn'
import './monitorDesk.css'

const props = defineProps<{
  item: UserMonitorView
  displayStatus: UserMonitorView['primary_status']
  responseLatencyMs: number | null
  /** The availability for the page's window (null before the first check, or while the window's figures load). */
  availabilityValue: number | null
  /** The user's rate for this channel's group, when the group is one of theirs. */
  rate?: number | null
}>()

const emit = defineEmits<{
  (e: 'open'): void
}>()

const { t } = useI18n()
const { statusLabel, formatMonitorModel, formatLatency } = useChannelMonitorFormat()

/** The rate as the plaza and the keys write it: up to three decimals, a times sign. */
function formatRate(rate: number): string {
  return `${Number(rate.toFixed(3))}×`
}

const band = computed(() => monitorBand(props.displayStatus))
const group = computed(() => rowGroup(props.item))
const pingLatencyMs = computed(() => {
  if (props.item.primary_status === 'failed' || props.item.primary_status === 'error') return null
  if (props.item.primary_ping_latency_ms != null) return props.item.primary_ping_latency_ms
  return props.item.timeline.find(point => point.ping_latency_ms != null)?.ping_latency_ms ?? null
})

const figures = computed(() =>
  monitorFigures({
    availabilityValue: props.availabilityValue,
    latencyMs: props.responseLatencyMs,
    pingMs: pingLatencyMs.value,
    labels: { availability: t('channelStatus.columns.availability'), response: t('channelStatus.columns.response'), ping: t('channelStatus.columns.ping') },
    empty: t('monitorCommon.latencyEmpty'),
    formatLatency,
  })
)
</script>
