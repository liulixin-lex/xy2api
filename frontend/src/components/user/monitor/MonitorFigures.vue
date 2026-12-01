<template>
  <!-- Three readings side by side, as in the owner's reference: a small quiet capital word over a large figure in the
       code face. The availability is the health figure: in the bright colour of its band (mint when healthy). The two
       latencies stay in the plain ink while fast and take their band's colour only when slow or failing. A figure
       with no reading is the empty mark in the quiet ink. The unit after a coloured figure is small text: its band's
       small ink, not the figure's display colour, which only large type may use (review 11, G1 #5). -->
  <dl class="mf" data-testid="monitor-figures">
    <div class="mf-cell">
      <dt class="mf-k">{{ availabilityLabel }}</dt>
      <dd class="mf-v" :class="availability.tone" data-testid="monitor-availability">{{ availability.value }}<span v-if="availability.unit" class="mf-u" :class="availability.unitInk">{{ availability.unit }}</span></dd>
    </div>
    <div class="mf-cell">
      <dt class="mf-k">{{ t('monitorCommon.dialogLatency') }}</dt>
      <dd class="mf-v" :class="response.tone" data-testid="monitor-latency">{{ response.value }}<span v-if="response.unit" class="mf-u" :class="response.unitInk">{{ response.unit }}</span></dd>
    </div>
    <div class="mf-cell">
      <dt class="mf-k">{{ t('monitorCommon.endpointPing') }}</dt>
      <dd class="mf-v" :class="ping.tone" data-testid="monitor-ping">{{ ping.value }}<span v-if="ping.unit" class="mf-u" :class="ping.unitInk">{{ ping.unit }}</span></dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
/**
 * A channel's three readings (round 11, the owner's third reference): the availability for the window, the response
 * time and the endpoint ping of the latest check. One piece for the user's card and the admin's drawer; the figures
 * come from fields the backend already sends (no cache rate or first token here: the probe does not measure them).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { MONITOR_INK, availabilityBand, figureTone, latencyBand } from '@/components/admin/monitor/monitorStatus'
import './monitorDesk.css'

const props = defineProps<{
  /** The availability in percent; null before the first check. */
  availabilityValue: number | null
  /** Its word (the card: "availability", its window being the page's; the drawer: "7-day availability"). */
  availabilityLabel: string
  latencyMs: number | null | undefined
  pingMs: number | null | undefined
}>()

const { t } = useI18n()
const { formatLatency } = useChannelMonitorFormat()

const empty = t('monitorCommon.latencyEmpty')

const availability = computed(() => {
  const v = props.availabilityValue
  if (v == null || Number.isNaN(v)) return { value: empty, unit: '', tone: 'is-none', unitInk: '' }
  const band = availabilityBand(v)
  return { value: v.toFixed(2), unit: '%', tone: figureTone(band, true), unitInk: MONITOR_INK[band] }
})

/** A latency with its unit; plain while fast, its band's colour when slow or failing. */
function latencyFigure(ms: number | null | undefined, kind: 'response' | 'ping') {
  const band = latencyBand(ms, kind)
  if (band === 'none') return { value: empty, unit: '', tone: 'is-none', unitInk: '' }
  const tone = figureTone(band, false)
  // plain while fast: the unit keeps the figure's plain ink
  return { value: formatLatency(ms), unit: 'ms', tone, unitInk: tone ? MONITOR_INK[band] : '' }
}
const response = computed(() => latencyFigure(props.latencyMs, 'response'))
const ping = computed(() => latencyFigure(props.pingMs, 'ping'))
</script>
