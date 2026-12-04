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
         capitals and how many in a small figure block) over one panel (round 18, the owner's layout 「B」): a header row
         naming the columns, then a row per channel. The header is drawn for the eye; each cell carries its own word for
         assistive tech. The strips need no footer: the header says "近 60 次记录", the newest on the right, and the page
         bar's refresh ring counts down to the next refresh. -->
    <template v-else>
      <section v-for="g in groups" :key="g.provider" class="mg-sec" :aria-labelledby="`mg-${g.provider}`" data-testid="monitor-provider">
        <h2 :id="`mg-${g.provider}`" class="mg-head">
          <span class="mg-head__name">{{ providerLabel(g.provider) }}</span>
          <span class="mg-head__n"><span aria-hidden="true">{{ g.items.length }}</span><span class="sr-only">{{ t('channelStatus.providerCount', { n: g.items.length }, g.items.length) }}</span></span>
        </h2>
        <div class="mp" data-testid="monitor-panel">
          <div class="mp-head" aria-hidden="true" data-testid="monitor-panel-head">
            <span class="mp-h mp-h--name">{{ t('channelStatus.columns.channel') }}<span class="mp-h__also">{{ t('channelStatus.columns.alsoModel') }}</span></span>
            <span class="mp-h mp-h--model">{{ t('channelStatus.columns.model') }}</span>
            <span class="mp-h mp-h--group">{{ t('channelStatus.columns.group') }}</span>
            <span class="mp-h mp-h--rate">{{ t('channelStatus.columns.rate') }}</span>
            <span class="mp-h mp-h--strip">{{ t('monitorCommon.history60pts', { n: STRIP_LENGTH }) }}</span>
            <span class="mp-h mp-h--availability">{{ t('channelStatus.columns.availability') }}</span>
            <span class="mp-h mp-h--response">{{ t('channelStatus.columns.response') }}</span>
            <span class="mp-h mp-h--ping">{{ t('channelStatus.columns.ping') }}</span>
          </div>
          <ul class="mp-rows" role="list">
            <MonitorRow
              v-for="item in g.items"
              :key="item.id"
              :item="item"
              :availability-value="resolveAvailability(item)"
              :rate="item.group_name ? rates?.[item.group_name] ?? null : null"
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
