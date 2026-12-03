<template>
  <div class="mg">
    <div v-if="loading && items.length === 0" class="mp" aria-busy="true">
      <ul class="mp-rows" role="list">
        <li v-for="i in 4" :key="i" class="mr mr-skel"></li>
      </ul>
    </div>

    <div v-else-if="items.length === 0" class="paper">
      <EmptyState
        :title="t('channelStatus.empty.title')"
        :description="t('channelStatus.empty.description')"
      />
    </div>

    <!-- The channels by provider, in the order the list first names them: each a heading (the provider's name in
         capitals and how many in a small figure block) over one panel of rows (round 17, the owner's layout 「A」),
         the panel's footer naming the strips' two ends and the next refresh. -->
    <template v-else>
      <section v-for="g in groups" :key="g.provider" class="mg-sec" :aria-labelledby="`mg-${g.provider}`" data-testid="monitor-provider">
        <h2 :id="`mg-${g.provider}`" class="mg-head">
          <span class="mg-head__name">{{ providerLabel(g.provider) }}</span>
          <span class="mg-head__n"><span aria-hidden="true">{{ g.items.length }}</span><span class="sr-only">{{ t('channelStatus.providerCount', { n: g.items.length }, g.items.length) }}</span></span>
        </h2>
        <div class="mp" data-testid="monitor-panel">
          <ul class="mp-rows" role="list">
            <MonitorRow
              v-for="item in g.items"
              :key="item.id"
              :item="item"
              :availability-value="resolveAvailability(item)"
              :rate="item.group_name ? rates?.[item.group_name] ?? null : null"
              :countdown-seconds="countdownSeconds"
              @open="emit('open', item)"
            />
          </ul>
          <div class="mp-foot" data-testid="monitor-panel-foot">
            <span aria-hidden="true">{{ t('channelStatus.row.ago', { n: STRIP_LENGTH }) }}</span>
            <span class="mp-next">{{ t('monitorCommon.nextUpdateIn', { n: countdownSeconds }) }}</span>
            <span aria-hidden="true">{{ t('channelStatus.row.now') }}</span>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
/*
 * The V1 channel status (round 17, the owner's layout 「A」, after an OpenAI-style status page; it replaces round 11's
 * card grid): a panel of status rows per provider.
 */
import './monitorDesk.css'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UserMonitorView, UserMonitorDetail } from '@/api/channelMonitor'
import EmptyState from '@/components/common/EmptyState.vue'
import MonitorRow from './MonitorRow.vue'
import { STRIP_LENGTH } from './monitorStrip'
import { checkedAvailability } from '@/components/admin/monitor/monitorStatus'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'

const props = defineProps<{
  items: UserMonitorView[]
  window: '7d' | '15d' | '30d'
  countdownSeconds: number
  loading: boolean
  detailCache: Record<number, UserMonitorDetail>
  /** The user's rate per group name (null while unknown): a row shows its channel's group rate as a tag. */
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
</script>
