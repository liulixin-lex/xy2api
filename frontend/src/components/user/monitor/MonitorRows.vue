<template>
  <div ref="root" class="mg" :class="{ 'mg--group': cols.group, 'mg--rate': cols.rate }">
    <div v-if="loading && items.length === 0" class="mp" aria-busy="true">
      <ul class="mp-rows" role="list">
        <li v-for="i in 4" :key="i" class="mr mr-skel"></li>
      </ul>
    </div>

    <div v-else-if="items.length === 0" class="paper mg-empty">
      <EmptyState
        :title="t('channelStatus.empty.title')"
        :description="t('channelStatus.empty.description')"
      />
    </div>

    <!-- The channels by provider, in the order the list first names them: a panel per provider (round 18, the owner's
         layout 「B」), its header row naming the columns, then a row per channel. Round 22: the provider's name (capitals,
         how many in a small figure block) heads the header row's first column, over its channels' state icons, in place
         of a heading over the panel; the other column words are drawn for the eye (each cell carries its own word for
         assistive tech). 分组 and 倍率 show only when some row on the page fills them. The strips need no footer: the
         header says "近 60 次记录", the newest on the right, and the page bar's refresh ring counts down to the next
         refresh. -->
    <template v-else>
      <section v-for="g in groups" :key="g.provider" class="mg-sec" :aria-labelledby="`mg-${g.provider}`" data-testid="monitor-provider">
        <div class="mp" data-testid="monitor-panel">
          <div class="mp-head" data-testid="monitor-panel-head">
            <h2 :id="`mg-${g.provider}`" class="mp-h mp-h--name mg-head">
              <span class="mg-head__name">{{ providerLabel(g.provider) }}</span>
              <span class="mg-head__n"><span aria-hidden="true">{{ g.items.length }}</span><span class="sr-only">{{ t('channelStatus.providerCount', { n: g.items.length }, g.items.length) }}</span></span>
            </h2>
            <span class="mp-h mp-h--model" aria-hidden="true">{{ t('channelStatus.columns.model') }}</span>
            <span v-if="cols.group" class="mp-h mp-h--group" aria-hidden="true">{{ t('channelStatus.columns.group') }}</span>
            <span v-if="cols.rate" class="mp-h mp-h--rate" aria-hidden="true">{{ t('channelStatus.columns.rate') }}</span>
            <span class="mp-h mp-h--strip" aria-hidden="true">{{ t('monitorCommon.history60pts', { n: STRIP_LENGTH }) }}</span>
            <span class="mp-h mp-h--availability" aria-hidden="true">{{ t('channelStatus.columns.availability') }}</span>
            <span class="mp-h mp-h--response" aria-hidden="true">{{ t('channelStatus.columns.response') }}</span>
            <span class="mp-h mp-h--ping" aria-hidden="true">{{ t('channelStatus.columns.ping') }}</span>
          </div>
          <ul class="mp-rows" role="list">
            <MonitorRow
              v-for="item in g.items"
              :key="item.id"
              :item="item"
              :display-status="resolveDisplayStatus(item)"
              :response-latency-ms="resolveResponseLatency(item)"
              :availability-value="resolveAvailability(item)"
              :rate="rateOf(item)"
              @open="emit('open', item)"
            />
          </ul>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
/*
 * The V1 channel status (round 17 put the channels in a panel of status rows per provider; round 18, the owner's layout
 * 「B」, makes each panel a table: a header row and a row per channel, every panel's columns lined up with the others').
 */
import './monitorDesk.css'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UserMonitorView, UserMonitorDetail } from '@/api/channelMonitor'
import EmptyState from '@/components/common/EmptyState.vue'
import MonitorRow from './MonitorRow.vue'
import { STRIP_LENGTH } from './monitorStrip'
import { rowGroup } from './monitorFigures'
import { blurIn } from '@/utils/interactionSpring'
import { checkedAvailability } from '@/components/admin/monitor/monitorStatus'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'

const props = defineProps<{
  items: UserMonitorView[]
  window: '7d' | '15d' | '30d'
  loading: boolean
  detailCache: Record<number, UserMonitorDetail>
  /** The user's rate per group name (null while unknown): a row shows its channel's group rate in the 倍率 column. */
  rates?: Record<string, number> | null
}>()

const emit = defineEmits<{
  (e: 'open', item: UserMonitorView): void
}>()

const { t } = useI18n()
const { providerLabel } = useChannelMonitorFormat()

/** The channels by provider, providers in the order they first come, channels in the list's own order. */
const groups = computed(() => {
  const out: { provider: UserMonitorView['provider']; items: UserMonitorView[] }[] = []
  for (const item of props.items) {
    let g = out.find((x) => x.provider === item.provider)
    if (!g) out.push((g = { provider: item.provider, items: [] }))
    g.items.push(item)
  }
  return out
})

/** The user's rate for the row's channel group, when the group is one of theirs. */
function rateOf(item: UserMonitorView): number | null {
  return item.group_name ? props.rates?.[item.group_name] ?? null : null
}

/**
 * Which optional columns the page shows, judged on the whole list so every panel keeps the same columns (round 22):
 * 分组 when some row shows a group, 倍率 when some row has the user's rate. A column nobody fills leaves the grid.
 */
const cols = computed(() => ({
  group: props.items.some((item) => rowGroup(item) != null),
  rate: props.items.some((item) => rateOf(item) != null),
}))

/** The first list (or the empty line) replaces the skeleton in one blur-in (round 22, 模糊切换); a refresh does not. */
const root = ref<HTMLElement | null>(null)
const skeleton = computed(() => props.loading && props.items.length === 0)
watch(skeleton, (now, was) => {
  if (was && !now && root.value) blurIn(root.value)
}, { flush: 'post' })

/** The row's availability for the window, read through the primary model's latest state (none before its first check). */
function resolveAvailability(item: UserMonitorView): number | null {
  if (props.window === '7d') {
    return checkedAvailability(item.primary_status, item.availability_7d)
  }
  const detail = props.detailCache[item.id]
  if (!detail) return null
  const primary = detail.models.find(m => m.model === item.primary_model)
  if (!primary) return null
  return checkedAvailability(primary.latest_status, props.window === '15d' ? primary.availability_15d : primary.availability_30d)
}

function resolveDisplayStatus(item: UserMonitorView): UserMonitorView['primary_status'] {
  const recent = item.timeline.slice(0, 10)
  if (recent.length < 10) return 'operational'
  if (recent.every(point => point.status === 'degraded')) return 'degraded'
  if (recent.every(point => point.status === 'failed' || point.status === 'error')) return 'error'
  return 'operational'
}

function resolveResponseLatency(item: UserMonitorView): number | null {
  if (props.window === '7d') return item.avg_latency_7d_ms ?? null
  if (props.window === '15d') return item.avg_latency_15d_ms ?? null
  return item.avg_latency_30d_ms ?? null
}
</script>
