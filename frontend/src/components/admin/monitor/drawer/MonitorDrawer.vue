<template>
  <UiDrawer
    :open="open"
    :title="monitor?.name ?? ''"
    :width="560"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="monitor">{{ providerLabel(monitor.provider) }} · {{ checkModeLabel(monitor.check_mode) }}<template v-if="monitor.group_name"> · {{ monitor.group_name }}</template></span>
    </template>
    <template v-if="monitor" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 4" data-test="monitor-drawer-head">
        <div>
          <dt>{{ t('admin.channelMonitor.columns.primaryModel') }}</dt>
          <dd><span class="ld-state" :class="{ 'is-quiet': monitor.primary_status === 'operational' }"><StatusDot :tone="statusTone(monitor.primary_status)" />{{ statusLabel(monitor.primary_status) }}</span></dd>
        </div>
        <div>
          <dt>{{ t('admin.channelMonitor.columns.availability7d') }}</dt>
          <dd class="ld-num">{{ formatAvailability(monitor) }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.channelMonitor.columns.latency') }}</dt>
          <dd class="ld-num">{{ formatLatency(monitor.primary_latency_ms) }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.channelMonitor.columns.enabled') }}</dt>
          <dd>{{ monitor.enabled ? t('common.enabled') : t('common.disabled') }}</dd>
        </div>
      </dl>
      <p v-if="monitor.api_key_decrypt_failed" class="ld-dnote ld-err">{{ t('admin.channelMonitor.apiKeyDecryptFailed') }}</p>
    </template>
    <template v-if="monitor">
      <section class="dsec" data-test="monitor-drawer-models">
        <div class="dsec__head"><span class="dsec__title">{{ t('admin.monitorDesk.models') }}</span></div>
        <ul class="ld-list">
          <li class="ld-list__row">
            <span class="ld-c">
              <span class="ld-c__p ld-c__p--strong ld-code">{{ formatMonitorModel(monitor.primary_model) }}</span>
              <span class="ld-c__s">{{ t('admin.monitorDesk.primary') }}</span>
            </span>
            <span class="md-read">
              <span class="ld-state" :class="{ 'is-quiet': monitor.primary_status === 'operational' }"><StatusDot :tone="statusTone(monitor.primary_status)" />{{ statusLabel(monitor.primary_status) }}</span>
              <span class="ld-num ld-muted">{{ formatLatency(monitor.primary_latency_ms) }}</span>
            </span>
          </li>
          <li v-for="model in extraModels" :key="model.model" class="ld-list__row">
            <span class="ld-code">{{ model.model }}</span>
            <span class="md-read">
              <span class="ld-state" :class="{ 'is-quiet': model.status === 'operational' }"><StatusDot :tone="statusTone(model.status)" />{{ statusLabel(model.status) }}</span>
              <span class="ld-num ld-muted">{{ formatLatency(model.latency_ms) }}</span>
            </span>
          </li>
        </ul>
        <MonitorQuotaView :snapshot="monitor.latest_quota" />
      </section>
      <section class="dsec">
        <dl class="ld-kv">
          <template v-if="canSeeEndpoint && monitor.endpoint">
            <dt>{{ t('admin.channelMonitor.form.endpoint') }}</dt>
            <dd class="ld-code">{{ monitor.endpoint }}</dd>
          </template>
          <dt>{{ t('admin.channelMonitor.form.apiKey') }}</dt>
          <dd class="ld-code">{{ monitor.api_key_masked || '—' }}</dd>
          <dt>{{ t('admin.channelMonitor.form.intervalSeconds') }}</dt>
          <dd class="ld-num">{{ monitor.interval_seconds }} s<template v-if="monitor.jitter_seconds"> ± {{ monitor.jitter_seconds }} s</template></dd>
          <dt>{{ t('admin.monitorDesk.lastChecked') }}</dt>
          <dd class="ld-num">{{ monitor.last_checked_at ? formatListDateTime(monitor.last_checked_at) : '—' }}</dd>
          <dt>{{ t('admin.monitorDesk.createdAt') }}</dt>
          <dd class="ld-num">{{ formatListDateTime(monitor.created_at, { seconds: false }) || '—' }}</dd>
        </dl>
      </section>
      <div v-if="canManage" class="ld-dacts">
        <button type="button" class="btn btn--secondary btn--sm" :disabled="running" data-test="drawer-run" @click="emit('run', monitor)">
          <Icon name="refresh" size="sm" :class="{ 'animate-spin': running }" />{{ t('admin.channelMonitor.runNow') }}
        </button>
        <button type="button" class="btn btn--ghost btn--sm" data-test="drawer-edit" @click="emit('edit', monitor)">
          <Icon name="edit" size="sm" />{{ t('common.edit') }}
        </button>
        <button type="button" class="btn btn--ghost btn--sm" :disabled="duplicating || Boolean(monitor.api_key_decrypt_failed)" data-test="drawer-duplicate" @click="emit('duplicate', monitor)">
          <Icon name="copy" size="sm" />{{ t('admin.channelMonitor.duplicate') }}
        </button>
        <button type="button" class="btn btn--ghost btn--sm ld-bulk__danger" data-test="drawer-delete" @click="emit('delete', monitor)">
          <Icon name="trash" size="sm" />{{ t('common.delete') }}
        </button>
      </div>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * A channel monitor's drawer (batch 3 page guide §1): the row opens it, previous / next (K / J) walk the page's rows.
 * The head reads the primary model's state, the 7-day availability, the latency and whether it runs; then each model
 * with its last state and latency (a quota monitor's snapshot under them), the check's settings, and the row's actions.
 * The endpoint shows only with the upstream-address permission, as in the editor.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import MonitorQuotaView from '@/components/common/MonitorQuotaView.vue'
import Icon from '@/components/icons/Icon.vue'
import { formatListDateTime } from '@/utils/format'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { monitorStatusTone } from '../monitorStatus'
import type { ChannelMonitor } from '@/api/admin/channelMonitor'

const props = defineProps<{
  open: boolean
  monitor: ChannelMonitor | null
  ids: number[]
  canManage: boolean
  canSeeEndpoint: boolean
  running: boolean
  duplicating: boolean
}>()
const emit = defineEmits<{
  'update:open': [value: boolean]
  navigate: [id: number]
  run: [monitor: ChannelMonitor]
  edit: [monitor: ChannelMonitor]
  duplicate: [monitor: ChannelMonitor]
  delete: [monitor: ChannelMonitor]
}>()
const { t } = useI18n()
const { statusLabel, providerLabel, checkModeLabel, formatMonitorModel, formatLatency, formatAvailability } = useChannelMonitorFormat()
const statusTone = monitorStatusTone

const index = computed(() => (props.monitor ? props.ids.indexOf(props.monitor.id) : -1))
const go = (step: number) => {
  const id = props.ids[index.value + step]
  if (id !== undefined) emit('navigate', id)
}
const extraModels = computed(() => props.monitor?.extra_models_status ?? [])
</script>

<style scoped>
.md-read {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 12px;
}
</style>
