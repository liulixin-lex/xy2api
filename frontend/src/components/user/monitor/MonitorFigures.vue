<template>
  <!-- Three readings (the admin drawer's head): a small quiet capital word over a large figure in the code face, side by
       side. The colours are monitorFigures' (round 17, the owner's 「丙」): the availability plain, the response time in
       its band's ink, the ping only when slow or failing. A user's status row lays the same three figures in columns of
       its own (round 18, MonitorRow). -->
  <dl class="mf" data-testid="monitor-figures">
    <div v-for="f in figures" :key="f.key" class="mf-cell">
      <dt class="mf-k">{{ f.label }}</dt>
      <dd class="mf-v" :class="f.tone || undefined" :data-testid="f.testid">{{ f.value }}<span v-if="f.unit" class="mf-u">{{ f.unit }}</span></dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
/**
 * A channel's three readings (round 11): the availability for the window, the response time and the endpoint ping of
 * the latest check, as the admin drawer's head shows them. The figures come from fields the backend already sends (no
 * cache rate or first token here: the probe does not measure them).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { monitorFigures } from './monitorFigures'
import './monitorDesk.css'

const props = defineProps<{
  /** The availability in percent; null before the first check. */
  availabilityValue: number | null
  /** Its word (the drawer: "7-day availability"). */
  availabilityLabel: string
  latencyMs: number | null | undefined
  pingMs: number | null | undefined
}>()

const { t } = useI18n()
const { formatLatency } = useChannelMonitorFormat()

const figures = computed(() =>
  monitorFigures({
    availabilityValue: props.availabilityValue,
    latencyMs: props.latencyMs,
    pingMs: props.pingMs,
    labels: { availability: props.availabilityLabel, response: t('monitorCommon.dialogLatency'), ping: t('monitorCommon.endpointPing') },
    empty: t('monitorCommon.latencyEmpty'),
    formatLatency,
  })
)
</script>
