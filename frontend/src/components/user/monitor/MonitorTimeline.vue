<template>
  <span ref="root" class="mc-tl" :data-fit="fit">
    <span class="mc-tl__head">
      <span>{{ t('monitorCommon.history60pts', { n: recorded }) }}<template v-if="note"><span class="ld-sep">·</span>{{ note }}</template></span>
      <span class="mc-tl__next">{{ t('monitorCommon.nextUpdateIn', { n: countdownSeconds }) }}</span>
    </span>
    <span v-if="maintenance" class="mc-tl__maint">{{ t('monitorCommon.maintenancePaused') }}</span>
    <!-- The last checks, oldest on the left: one block each, its state twice over, in its colour and its height (ok
         full, slow three fifths, failed a third; a slot not yet checked a very pale full block). A card shows the newest
         that fit at the least block width, the detail all of them. One stop for the keyboard: ←/→ (Home, End) walk the
         checks; a hover, a tap or the walk reads the one under it (time, state, latency) in the shared tip card. -->
    <span
      v-else
      ref="strip"
      v-tip="tip"
      class="mc-tl__bars"
      :class="{ 'is-reading': active >= 0 }"
      :style="{ '--n': shown }"
      role="slider"
      tabindex="0"
      :aria-label="t('monitorCommon.history60pts', { n: recorded })"
      aria-orientation="horizontal"
      :aria-valuemin="1"
      :aria-valuemax="shown"
      :aria-valuenow="active >= 0 ? active + 1 : shown"
      :aria-valuetext="valueText"
      data-testid="monitor-strip"
      @pointermove="onPointerMove"
      @pointerdown="onPointerDown"
      @pointerleave="onPointerLeave"
      @click.stop
      @keydown="onKeydown"
      @focus="onFocus"
      @blur="active = -1"
    >
      <span
        v-for="(bar, idx) in bars"
        :key="idx"
        class="mc-tl__bar"
        :class="[bar.fill, { 'is-on': idx === active }]"
        :data-state="bar.band"
      ></span>
    </span>
    <!-- The strip's two ends, as in the reference: the oldest shown on the left, now on the right. -->
    <span v-if="!maintenance" class="mc-tl__ends" aria-hidden="true"><span>{{ t('monitorCommon.past') }}</span><span>{{ t('monitorCommon.now') }}</span></span>
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MonitorTimelinePoint } from '@/api/channelMonitor'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { MONITOR_FILL, monitorBand, type MonitorBand } from '@/components/admin/monitor/monitorStatus'
import { vTip, showTipNow, type TipCard, type TipTone } from '@/utils/tip'
import { monitorStrip, stripCapacity, watchStripWidth, type StripBar } from './monitorStrip'

const props = withDefaults(defineProps<{
  buckets?: MonitorTimelinePoint[]
  countdownSeconds: number
  /** The most checks the strip holds (the API's 60). */
  length?: number
  maintenance?: boolean
  /** A short word after the count (the extra models). */
  note?: string
  /**
   * recent: the newest checks that fit at the least block width (a card; the count in the title is the count shown).
   * all: every one of `length`, the blocks narrowing to fit (the detail dialog, the admin drawer).
   */
  fit?: 'recent' | 'all'
}>(), {
  buckets: () => [],
  length: 60,
  maintenance: false,
  note: '',
  fit: 'recent',
})

const { t, locale } = useI18n()
const { statusLabel, formatLatency, formatRelativeTime } = useChannelMonitorFormat()

const root = ref<HTMLElement | null>(null)
const strip = ref<HTMLElement | null>(null)
/** The check being read (an index into bars), -1 when none. */
const active = ref(-1)

/** The strip's width once laid out (0 before, and in tests: then the whole length shows). */
const width = ref(0)
let unwatch: (() => void) | null = null
onMounted(() => {
  if (props.fit !== 'recent' || !root.value) return
  width.value = root.value.clientWidth
  unwatch = watchStripWidth(root.value, (w) => (width.value = w))
})
onBeforeUnmount(() => unwatch?.())

/** How many checks show: all of them in the detail, on a card as many as fit. */
const shown = computed(() => (props.fit === 'all' ? props.length : stripCapacity(width.value, props.length)))
// A narrower strip drops the oldest: whatever was being read is no longer where it was.
watch(shown, () => (active.value = -1))

const bars = computed<(StripBar & { fill: string })[]>(() =>
  monitorStrip(props.buckets, shown.value).map((b) => ({ ...b, fill: MONITOR_FILL[b.band] }))
)
/** How many real checks the strip shows (the title's count: a channel newer than the strip has fewer than its slots). */
const recorded = computed(() => bars.value.reduce((n, b) => n + (b.point ? 1 : 0), 0))
/** The first real check (the slots before it are not yet checked). */
const firstReal = computed(() => bars.value.findIndex((b) => b.point))

const TONE: Record<MonitorBand, TipTone> = { ok: 'ok', warn: 'observe', err: 'error', none: 'muted' }

function clockOf(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

const reading = computed(() => {
  const bar = bars.value[active.value]
  if (!bar?.point) return null
  const p = bar.point
  return {
    time: clockOf(p.checked_at),
    ago: formatRelativeTime(p.checked_at),
    state: statusLabel(p.status),
    band: monitorBand(p.status),
    latency: p.latency_ms == null ? formatLatency(null) : `${formatLatency(p.latency_ms)} ms`,
    ping: p.ping_latency_ms == null ? formatLatency(null) : `${formatLatency(p.ping_latency_ms)} ms`,
  }
})

const tip = computed<TipCard | null>(() => {
  const r = reading.value
  if (!r) return null
  return {
    title: `${r.time} · ${r.ago}`,
    chip: { text: r.state, tone: TONE[r.band], dot: true },
    rows: [
      [t('monitorCommon.dialogLatency'), r.latency],
      [t('monitorCommon.endpointPing'), r.ping],
    ],
  }
})

const valueText = computed(() => {
  const r = reading.value
  if (!r) return t('monitorCommon.history60pts', { n: recorded.value })
  return `${r.time}, ${r.state}, ${t('monitorCommon.dialogLatency')} ${r.latency}`
})

function indexAt(clientX: number): number {
  const el = strip.value
  if (!el) return -1
  const box = el.getBoundingClientRect()
  if (box.width <= 0) return -1
  const i = Math.floor(((clientX - box.left) / box.width) * shown.value)
  return Math.min(shown.value - 1, Math.max(0, i))
}

function onPointerMove(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  active.value = indexAt(event.clientX)
}
function onPointerDown(event: PointerEvent) {
  active.value = indexAt(event.clientX)
  // A tap reads the check at once (no hover there); a click shows it without the hover delay.
  if (tip.value) showTipNow(strip.value)
}
function onPointerLeave(event: PointerEvent) {
  if (event.pointerType === 'mouse' && document.activeElement !== strip.value) active.value = -1
}
function onFocus() {
  // The keyboard lands on the newest check.
  if (active.value < 0 && firstReal.value >= 0) active.value = shown.value - 1
}
function onKeydown(event: KeyboardEvent) {
  const last = shown.value - 1
  const from = firstReal.value < 0 ? last : firstReal.value
  let next = active.value < 0 ? last : active.value
  if (event.key === 'ArrowLeft') next = Math.max(from, next - 1)
  else if (event.key === 'ArrowRight') next = Math.min(last, next + 1)
  else if (event.key === 'Home') next = from
  else if (event.key === 'End') next = last
  else return
  event.preventDefault()
  active.value = next
}
</script>
