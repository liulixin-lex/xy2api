<template>
  <BaseDialog
    :show="show"
    :title="t('admin.channelMonitor.runResultTitle')"
    width="normal"
    @close="$emit('close')"
  >
    <div class="space-y-2">
      <div
        v-for="r in results"
        :key="r.model"
        class="ld-frame flex items-center justify-between gap-3 px-3 py-2 text-sm"
      >
        <div class="flex flex-col">
          <span class="font-medium text-gray-900 dark:text-fg-primary">{{ formatMonitorModel(r.model) }}</span>
          <span v-if="r.message" class="text-xs text-gray-500 dark:text-gray-400">{{ r.message }}</span>
          <MonitorQuotaView :snapshot="r.quota" class="mt-1" />
        </div>
        <div class="flex items-center gap-2">
          <MonitorStatePill :status="r.status" />
          <span class="text-xs tabular-nums" :class="MONITOR_INK[latencyBand(r.latency_ms, 'response')] || 'text-gray-500 dark:text-gray-400'">{{ formatLatency(r.latency_ms) }} ms</span>
        </div>
      </div>
    </div>
    <template #footer>
      <div class="flex justify-end">
        <button @click="$emit('close')" class="btn btn--primary">
          {{ t('common.close') }}
        </button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import '@/components/desk/list/listDesk.css'
import { useI18n } from 'vue-i18n'
import type { CheckResult } from '@/api/admin/channelMonitor'
import BaseDialog from '@/components/common/BaseDialog.vue'
import MonitorQuotaView from '@/components/common/MonitorQuotaView.vue'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import MonitorStatePill from '@/components/user/monitor/MonitorStatePill.vue'
import { MONITOR_INK, latencyBand } from './monitorStatus'

defineProps<{
  show: boolean
  results: CheckResult[]
}>()

defineEmits<{
  (e: 'close'): void
}>()

const { t } = useI18n()
const { formatLatency, formatMonitorModel } = useChannelMonitorFormat()
</script>
