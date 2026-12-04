<template>
  <!-- Round 18 (G1): the extra models' count, a column of its own; their states in the tip (a hover or a tap on the
       count), as a headed table with the latency right-aligned (G3). The tip flips and shifts to stay on screen (G6). -->
  <HelpTooltip v-if="count > 0" width-class="w-auto">
    <template #trigger>
      <button type="button" class="mxm ld-num" :aria-label="t('admin.monitorDesk.extraModels', { n: count })" data-test="monitor-extra-models">{{ count }}</button>
    </template>
    <div class="mpm-tip">
      <div class="mpm-tip__head">
        <span>{{ formatMonitorModel(row.primary_model) }}</span>
        <span>{{ statusLabel(row.primary_status) }}</span>
      </div>
      <div class="mpm-tip__k">{{ t('monitorCommon.extraModelsHeader') }}</div>
      <table class="mpm-tip__table" data-test="monitor-extra-models-table">
        <thead>
          <tr>
            <th scope="col">{{ t('admin.monitorDesk.models') }}</th>
            <th scope="col">{{ t('admin.channelMonitor.columns.status') }}</th>
            <th scope="col" class="mpm-tip__num">{{ t('admin.channelMonitor.columns.latency') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in (row.extra_models_status || [])" :key="m.model">
            <td>{{ m.model }}</td>
            <td>{{ statusLabel(m.status) }}</td>
            <td class="mpm-tip__num">{{ formatLatency(m.latency_ms) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </HelpTooltip>
  <span v-else class="ld-num ld-muted">0</span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import HelpTooltip from '@/components/common/HelpTooltip.vue'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'

const props = defineProps<{
  row: ChannelMonitor
}>()

const { t } = useI18n()
const { statusLabel, formatLatency, formatMonitorModel } = useChannelMonitorFormat()
const count = computed(() => props.row.extra_models?.length ?? 0)
</script>

<style scoped>
.mxm {
  all: unset;
  box-sizing: border-box;
  cursor: help;
  color: var(--ink-1);
  text-decoration: underline dotted var(--ink-4);
  text-underline-offset: 3px;
}
.mxm:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: 2px;
}
.mpm-tip {
  display: grid;
  gap: 6px;
  font-size: 13px;
}
.mpm-tip__head {
  display: flex;
  gap: 8px;
  font-weight: var(--fw-strong);
}
.mpm-tip__k {
  color: var(--color-tooltip-muted);
}
.mpm-tip__table {
  border-collapse: collapse;
}
.mpm-tip__table th {
  padding: 1px 12px 3px 0;
  color: var(--color-tooltip-muted);
  font-weight: 400;
  text-align: left;
  white-space: nowrap;
}
.mpm-tip__table td {
  padding: 1px 12px 1px 0;
  white-space: nowrap;
}
.mpm-tip__table :is(th, td):last-child {
  padding-right: 0;
}
.mpm-tip__num {
  font-variant-numeric: tabular-nums;
  text-align: right !important;
}
</style>
