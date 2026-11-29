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

    <div v-else class="mg-grid">
      <MonitorCard
        v-for="item in items"
        :key="item.id"
        :item="item"
        :window="window"
        :availability-value="resolveAvailability(item)"
        :countdown-seconds="countdownSeconds"
        @click="emit('cardClick', item)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import './monitorDesk.css'
import { useI18n } from 'vue-i18n'
import type { UserMonitorView, UserMonitorDetail } from '@/api/channelMonitor'
import EmptyState from '@/components/common/EmptyState.vue'
import MonitorCard from './MonitorCard.vue'
import { checkedAvailability } from '@/components/admin/monitor/monitorStatus'

const props = defineProps<{
  items: UserMonitorView[]
  window: '7d' | '15d' | '30d'
  countdownSeconds: number
  loading: boolean
  detailCache: Record<number, UserMonitorDetail>
}>()

const emit = defineEmits<{
  (e: 'cardClick', item: UserMonitorView): void
}>()

const { t } = useI18n()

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
