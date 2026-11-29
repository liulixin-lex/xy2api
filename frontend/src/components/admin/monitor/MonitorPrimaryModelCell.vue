<template>
  <div class="ld-c">
    <!-- The model and its last state; the extra models' states in the tip (a hover, focus or tap). A pure-quota monitor's
         "quota" placeholder reads as the mode's name. -->
    <span class="mpm">
      <span class="ld-c__p ld-code mpm__model">{{ formatMonitorModel(row.primary_model) }}</span>
      <HelpTooltip>
        <template #trigger>
          <span class="ld-state mpm__state" :class="{ 'is-quiet': row.primary_status === 'operational' }">
            <StatusDot :tone="monitorStatusTone(row.primary_status)" />{{ statusLabel(row.primary_status) }}
          </span>
        </template>
        <div class="mpm-tip">
          <div class="mpm-tip__head">
            <span>{{ formatMonitorModel(row.primary_model) }}</span>
            <span>{{ statusLabel(row.primary_status) }}</span>
          </div>
          <div v-if="(row.extra_models?.length ?? 0) === 0" class="mpm-tip__note">
            {{ t('monitorCommon.extraModelsEmpty') }}
          </div>
          <template v-else>
            <div class="mpm-tip__k">{{ t('monitorCommon.extraModelsHeader') }}</div>
            <table class="mpm-tip__table">
              <tbody>
                <tr v-for="m in (row.extra_models_status || [])" :key="m.model">
                  <td>{{ m.model }}</td>
                  <td>{{ statusLabel(m.status) }}</td>
                  <td class="mpm-tip__num">{{ formatLatency(m.latency_ms) }}</td>
                </tr>
              </tbody>
            </table>
          </template>
        </div>
      </HelpTooltip>
    </span>
    <span v-if="(row.extra_models?.length ?? 0) > 0" class="ld-c__s">{{ t('admin.monitorDesk.extraModels', { n: row.extra_models.length }) }}</span>
    <!-- A quota monitor: its latest use / balance snapshot under the model (the admin sees it whatever the user switch). -->
    <MonitorQuotaView :snapshot="row.latest_quota" />
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import HelpTooltip from '@/components/common/HelpTooltip.vue'
import MonitorQuotaView from '@/components/common/MonitorQuotaView.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { monitorStatusTone } from './monitorStatus'

defineProps<{
  row: ChannelMonitor
}>()

const { t } = useI18n()
const { statusLabel, formatLatency, formatMonitorModel } = useChannelMonitorFormat()
</script>

<style scoped>
.mpm {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}
.mpm__model {
  font-size: var(--fs-small);
}
.mpm__state {
  font-size: var(--fs-small);
  cursor: help;
}
.mpm-tip {
  display: grid;
  gap: 6px;
  font-size: 12px;
}
.mpm-tip__head {
  display: flex;
  gap: 8px;
  font-weight: 600;
}
.mpm-tip__k,
.mpm-tip__note {
  color: var(--color-tooltip-muted);
}
.mpm-tip__table td {
  padding: 1px 10px 1px 0;
}
.mpm-tip__num {
  font-variant-numeric: tabular-nums;
}
</style>
