<template>
  <BaseDialog
    :show="show"
    :title="title"
    width="wide"
    @close="$emit('close')"
  >
    <div v-if="loading" class="md-state">
      {{ t('common.loading') }}
    </div>
    <div v-else-if="!detail" class="md-state">
      {{ t('channelStatus.detailLoadError') }}
    </div>
    <div v-else class="md-scroll overflow-x-auto">
      <table class="md-table">
        <thead>
          <tr>
            <th>{{ t('channelStatus.detailColumns.model') }}</th>
            <th>{{ t('channelStatus.detailColumns.latestStatus') }}</th>
            <th>{{ t('channelStatus.detailColumns.latestLatency') }}</th>
            <th>{{ t('channelStatus.detailColumns.availability7d') }}</th>
            <th>{{ t('channelStatus.detailColumns.availability15d') }}</th>
            <th>{{ t('channelStatus.detailColumns.availability30d') }}</th>
            <th>{{ t('channelStatus.detailColumns.avgLatency7d') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="m in detail.models"
            :key="m.model"
          >
            <td class="md-model">{{ formatMonitorModel(m.model) }}</td>
            <td class="py-2 pr-3">
              <span class="ld-state" :class="{ 'is-quiet': m.latest_status === 'operational' }">
                <StatusDot :tone="monitorStatusTone(m.latest_status)" />{{ statusLabel(m.latest_status) }}
              </span>
            </td>
            <td class="md-num">{{ formatLatency(m.latest_latency_ms) }}</td>
            <td class="md-num">{{ formatPercent(m.availability_7d) }}</td>
            <td class="md-num">{{ formatPercent(m.availability_15d) }}</td>
            <td class="md-num">{{ formatPercent(m.availability_30d) }}</td>
            <td class="md-num">{{ formatLatency(m.avg_latency_7d_ms) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <div class="flex justify-end">
        <button @click="$emit('close')" class="btn btn-secondary">
          {{ t('channelStatus.closeDetail') }}
        </button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import StatusDot from '@/components/common/StatusDot.vue'
import { monitorStatusTone } from '@/components/admin/monitor/monitorStatus'
import '@/components/admin/listDesk/listDesk.css'
import '@/components/user/monitor/monitorDesk.css'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import {
  status as fetchChannelMonitorDetail,
  type UserMonitorDetail,
} from '@/api/channelMonitor'
import BaseDialog from '@/components/common/BaseDialog.vue'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'

const props = defineProps<{
  show: boolean
  monitorId: number | null
  title: string
}>()

defineEmits<{
  (e: 'close'): void
}>()

const { t } = useI18n()
const appStore = useAppStore()
const { statusLabel, formatLatency, formatPercent, formatMonitorModel } = useChannelMonitorFormat()

const detail = ref<UserMonitorDetail | null>(null)
const loading = ref(false)
let requestVersion = 0

async function load(id: number) {
  const version = ++requestVersion
  detail.value = null
  loading.value = true
  try {
    const result = await fetchChannelMonitorDetail(id)
    if (version === requestVersion) detail.value = result
  } catch (err: unknown) {
    if (version !== requestVersion) return
    appStore.showError(extractApiErrorMessage(err, t('channelStatus.detailLoadError')))
  } finally {
    if (version === requestVersion) loading.value = false
  }
}

watch(
  () => [props.show, props.monitorId] as const,
  ([show, id], _, onCleanup) => {
    onCleanup(() => { requestVersion++ })
    if (!show) {
      detail.value = null
      return
    }
    if (id != null) void load(id)
  },
  { immediate: true },
)
</script>
