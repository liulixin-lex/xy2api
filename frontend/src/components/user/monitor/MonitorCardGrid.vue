<template>
  <div class="mg">
    <div v-if="loading && items.length === 0" class="mg-grid" aria-busy="true">
      <div v-for="i in 6" :key="i" class="mc mg-skel"></div>
    </div>

    <div v-else-if="items.length === 0" class="paper">
      <EmptyState
        :title="t('channelStatus.empty.title')"
        :description="t('channelStatus.empty.description')"
      />
    </div>

    <!-- The channels by provider, in the order the list first names them: each a heading (the provider's mark in a
         pale block of its colour, its name, how many) over its cards. -->
    <template v-else>
      <section v-for="g in groups" :key="g.provider" class="mg-sec" :aria-labelledby="`mg-${g.provider}`" data-testid="monitor-provider">
        <h2 :id="`mg-${g.provider}`" class="mg-head">
          <span class="mg-head__mark mc-mark" :data-pf="g.provider" aria-hidden="true"><ProviderIcon :provider="g.provider" :size="16" /></span>
          <span class="mg-head__name">{{ providerLabel(g.provider) }}</span>
          <span class="mg-head__n num">{{ t('channelStatus.providerCount', { n: g.items.length }, g.items.length) }}</span>
        </h2>
        <div class="mg-grid">
          <MonitorCard
            v-for="item in g.items"
            :key="item.id"
            :item="item"
            :window="window"
            :availability-value="resolveAvailability(item)"
            :countdown-seconds="countdownSeconds"
            :rate="rates?.[item.group_name] ?? null"
            @click="emit('cardClick', item)"
          />
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import './monitorDesk.css'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UserMonitorView, UserMonitorDetail } from '@/api/channelMonitor'
import EmptyState from '@/components/common/EmptyState.vue'
import MonitorCard from './MonitorCard.vue'
import ProviderIcon from './ProviderIcon.vue'
import { checkedAvailability } from '@/components/admin/monitor/monitorStatus'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'

const props = defineProps<{
  items: UserMonitorView[]
  window: '7d' | '15d' | '30d'
  countdownSeconds: number
  loading: boolean
  detailCache: Record<number, UserMonitorDetail>
  /** The user's rate for each of their groups, by group name (a channel's group not among them shows no rate). */
  rates?: Record<string, number> | null
}>()

const emit = defineEmits<{
  (e: 'cardClick', item: UserMonitorView): void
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

/** The card's availability for the window, read through the primary model's latest state (none before its first check). */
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
