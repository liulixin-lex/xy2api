<template>
  <!-- Three readings. 'stack' (the admin drawer's head): a small quiet capital word over a large figure in the code
       face, side by side. 'row' (round 17, the owner's layout 「A」: a status row's right end): the figure, then its
       word small and muted after it ("99.68% 可用"); the word comes first in the markup, so assistive tech reads
       "可用 99.68%". The colours (round 17, the owner's 「丙」): the availability is never coloured, a plain figure;
       the response time always reads in its band's ink (green under 10 s, amber to 30 s, red from 30 s, as the strip
       judges its check); the ping stays plain while fast and is coloured only when slow or failing. The unit (% or ms)
       is part of the figure and takes its ink. A figure with no reading is the empty mark in the quiet ink. -->
  <dl class="mf" :class="{ 'mf--row': layout === 'row' }" data-testid="monitor-figures">
    <div v-for="f in figures" :key="f.key" class="mf-cell">
      <dt class="mf-k">{{ f.label }}</dt>
      <dd class="mf-v" :class="f.tone || undefined" :data-testid="f.testid">{{ f.value }}<span v-if="f.unit" class="mf-u">{{ f.unit }}</span></dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
/**
 * A channel's three readings (round 11; round 17 adds the row layout): the availability for the window, the response
 * time and the endpoint ping of the latest check. One piece for the user's status rows and the admin's drawer; the
 * figures come from fields the backend already sends (no cache rate or first token here: the probe does not measure
 * them).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { latencyInk } from '@/components/admin/monitor/monitorStatus'
import './monitorDesk.css'

const props = withDefaults(defineProps<{
  /** The availability in percent; null before the first check. */
  availabilityValue: number | null
  /** Its word (a status row: "可用", its window being the page's; the drawer: "7-day availability"). */
  availabilityLabel: string
  latencyMs: number | null | undefined
  pingMs: number | null | undefined
  /** 'stack': words over large figures (the drawer); 'row': figure then word, in a line (a status row). */
  layout?: 'stack' | 'row'
}>(), {
  layout: 'stack',
})

const { t } = useI18n()
const { formatLatency } = useChannelMonitorFormat()

const empty = t('monitorCommon.latencyEmpty')

interface Figure {
  key: string
  testid: string
  label: string
  value: string
  unit: string
  tone: string
}

const availability = computed<Figure>(() => {
  const v = props.availabilityValue
  const base = { key: 'availability', testid: 'monitor-availability', label: props.availabilityLabel }
  if (v == null || Number.isNaN(v)) return { ...base, value: empty, unit: '', tone: 'is-none' }
  // Round 17 (「丙」): plain, whatever the figure; the strip and the state icon carry the health.
  return { ...base, value: v.toFixed(2), unit: '%', tone: '' }
})

function latencyFigure(ms: number | null | undefined, kind: 'response' | 'ping'): Figure {
  const base = kind === 'response'
    ? { key: 'response', testid: 'monitor-latency', label: props.layout === 'row' ? t('channelStatus.row.response') : t('monitorCommon.dialogLatency') }
    : { key: 'ping', testid: 'monitor-ping', label: props.layout === 'row' ? t('channelStatus.row.ping') : t('monitorCommon.endpointPing') }
  if (ms == null || Number.isNaN(ms)) return { ...base, value: empty, unit: '', tone: 'is-none' }
  return { ...base, value: formatLatency(ms), unit: 'ms', tone: latencyInk(ms, kind) }
}

const figures = computed<Figure[]>(() => [
  availability.value,
  latencyFigure(props.latencyMs, 'response'),
  latencyFigure(props.pingMs, 'ping'),
])
</script>
