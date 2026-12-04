<template>
  <SettingsSection :title="t('admin.promptAudit.runtime.title')" :hint="t('admin.promptAudit.runtime.description')" data-test="prompt-runtime">
    <template #actions>
      <UiButton variant="ghost" size="sm" icon="refresh" icon-only :loading="loading" :label="t('admin.promptAudit.actions.refresh')" data-test="runtime-refresh" @click="$emit('refresh')" />
    </template>

    <p v-if="error" role="alert" class="set-note set-note--err">{{ error }}</p>
    <p v-else-if="loading && !runtime" class="pa-rt__wait" aria-busy="true">{{ t('common.loading') }}</p>
    <template v-else-if="runtime">
      <!-- The state in force: six facts on one band (three a line on a narrow paper). -->
      <dl class="dkv pa-rt__band" data-test="runtime-band">
        <div v-for="item in statusItems" :key="item.key" :data-key="item.key">
          <dt>{{ item.label }}</dt>
          <dd>
            <span v-if="item.tone" class="ld-state" :class="{ 'is-quiet': item.tone === 'ok' }"><StatusDot :tone="item.tone" />{{ item.value }}</span>
            <span v-else class="ld-num">{{ item.value }}</span>
          </dd>
        </div>
      </dl>

      <SettingsRow :label="t('admin.promptAudit.runtime.guardMetrics')">
        <dl class="dkv pa-rt__metrics" data-test="runtime-metrics">
          <div v-for="metric in guardMetricItems" :key="metric.label">
            <dt>{{ metric.label }}</dt>
            <dd class="ld-num">{{ metric.value }}</dd>
          </div>
        </dl>
      </SettingsRow>
      <SettingsRow :label="t('admin.promptDesk.queueRow')">
        <span class="ld-num pa-rt__line">{{ t('admin.promptAudit.runtime.queueBreakdown', { queued: runtime.queue.queued, processing: runtime.queue.processing, retry: runtime.queue.retry, done: runtime.queue.done, failed: runtime.queue.failed }) }}</span>
      </SettingsRow>
      <SettingsRow :label="t('admin.promptDesk.deliveryRow')">
        <span class="ld-num pa-rt__line">{{ t('admin.promptAudit.runtime.deliveryTotals', { enqueued: runtime.enqueued_total, dropped: runtime.dropped_total, processed: runtime.processed_total, failed: runtime.failed_total }) }}</span>
      </SettingsRow>
      <SettingsRow :label="t('admin.promptAudit.runtime.latest')">
        <span class="ld-num">{{ runtime.last_processed_at ? formatDate(runtime.last_processed_at) : t('admin.promptAudit.common.never') }}</span>
        <span v-if="runtime.last_error_code" class="pa-rt__err" data-test="runtime-last-error">
          <StatusDot tone="error" /><span>{{ runtime.last_error_code }}<template v-if="runtime.last_error_message"><span class="ld-sep">·</span>{{ runtime.last_error_message }}</template></span>
        </span>
      </SettingsRow>
      <SettingsRow v-if="probeItems.length" :label="t('admin.promptDesk.probesRow')">
        <ul class="pa-rt__probes" data-test="runtime-probes">
          <li v-for="item in probeItems" :key="item.id" class="ld-state" :class="{ 'is-quiet': item.ok }">
            <StatusDot :tone="item.ok ? 'ok' : 'error'" />
            <span class="pa-rt__probe-id">{{ item.id }}</span>
            <span class="pa-rt__probe-meta">{{ item.status }}</span>
            <span class="ld-num text-right">{{ item.latency != null ? item.latency + ' ms' : '—' }}</span>
          </li>
        </ul>
      </SettingsRow>
    </template>
  </SettingsSection>
</template>

<script setup lang="ts">
/**
 * The prompt audit's runtime (batch 3 page guide §2, on the settings desk): what the server has in force, not the
 * draft. A band of six facts (process, mode, versions, workers, queue, dependencies), then rows for the guard's
 * counters, the queue by state, the delivery totals, the last processed time and error, and each node's last probe.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import type { PromptAuditRuntime } from '../types'

const props = defineProps<{ runtime: PromptAuditRuntime | null; loading: boolean; error: string }>()
defineEmits<{ (event: 'refresh'): void }>()
const { t, locale } = useI18n()

function processTone(status: string): StatusDotTone {
  if (status === 'running') return 'ok'
  if (status === 'disabled') return 'off'
  if (status === 'degraded') return 'back'
  return 'error'
}

const statusItems = computed(() => {
  const runtime = props.runtime
  if (!runtime) return []
  return [
    { key: 'process', label: t('admin.promptAudit.runtime.process'), value: t(`admin.promptAudit.status.${runtime.process_status}`), tone: processTone(runtime.process_status) },
    { key: 'mode', label: t('admin.promptAudit.runtime.mode'), value: t(`admin.promptAudit.mode.${runtime.effective_mode}`) },
    { key: 'version', label: t('admin.promptAudit.runtime.version'), value: `${runtime.active_config_version} / ${runtime.expected_config_version}` },
    { key: 'workers', label: t('admin.promptAudit.runtime.workers'), value: `${runtime.worker_active} / ${runtime.worker_total}` },
    { key: 'queue', label: t('admin.promptAudit.runtime.queue'), value: `${runtime.queue.active} / ${runtime.queue_capacity}` },
    { key: 'database', label: 'DB', value: runtime.database_status },
    { key: 'redis', label: 'Redis', value: runtime.redis_status },
  ] as Array<{ key: string; label: string; value: string; tone?: StatusDotTone }>
})

const guardMetricItems = computed(() => {
  const metrics = props.runtime?.guard_metrics
  if (!metrics) return []
  return [
    { label: t('admin.promptAudit.metrics.total'), value: metrics.total },
    { label: t('admin.promptAudit.metrics.allowed'), value: metrics.allowed },
    { label: t('admin.promptAudit.metrics.flagged'), value: metrics.flagged },
    { label: t('admin.promptAudit.metrics.blocked'), value: metrics.blocked },
    { label: t('admin.promptAudit.metrics.unavailable'), value: metrics.unavailable },
    { label: t('admin.promptAudit.metrics.timeouts'), value: metrics.timeouts },
    { label: t('admin.promptAudit.metrics.failovers'), value: metrics.failovers },
    { label: 'P95', value: metrics.latency_p95_ms != null ? `${metrics.latency_p95_ms} ms` : '—' },
  ]
})

const probeItems = computed(() =>
  Object.entries(props.runtime?.endpoints ?? {}).map(([id, probe]) => ({ id, ok: probe.ok, status: probe.status, latency: probe.latency_ms }))
)

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value))
}
</script>

<style scoped>
.pa-rt__wait {
  margin: 0;
  padding: 16px 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pa-rt__band {
  --dkv-cols: 7;
  margin-bottom: 10px;
}
.pa-rt__band dd {
  overflow-wrap: anywhere;
}
.pa-rt__metrics {
  --dkv-cols: 4;
}
.pa-rt__metrics > div {
  padding: 8px 12px;
}
.pa-rt__line {
  white-space: normal;
  overflow-wrap: anywhere;
  color: var(--ink-1);
}
.pa-rt__err {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  color: var(--err-ink);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.pa-rt__probes {
  display: grid;
  grid-template-columns: auto auto auto auto;
  justify-content: start;
  gap: 6px 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.pa-rt__probes > li {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
}
.pa-rt__probe-id {
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-small);
}
.pa-rt__probe-meta {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
@container setsec (max-width: 900px) {
  .pa-rt__band {
    --dkv-cols: 3;
  }
}
@container setsec (max-width: 520px) {
  .pa-rt__band,
  .pa-rt__metrics {
    --dkv-cols: 2;
  }
}
</style>
