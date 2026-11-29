<script setup lang="ts">
/**
 * HBar — a 2px horizontal bar for status codes, capacity, usage windows and snapshots. The fill runs faint to solid
 * along the reading direction (solid at its end). Over 100% the bar is full and its end carries a red notch.
 * Mirrors the prototype's `thinBar(pct, { tone, warnAt, errAt })` and the rank-bar track.
 * Snapshots stay bars: never draw a snapshot as history.
 */
import { computed } from 'vue'
import './viz.css'
import { clamp } from './core/scale'
import { resolveColor, type Metric, type Tone } from './types'

const props = withDefaults(
  defineProps<{
    /** Value on a 0…max scale; null = no data (track only). */
    value: number | null
    max?: number
    /** Explicit tone; otherwise picked from warnAt / errAt (percent of max), else neutral ink. */
    tone?: Tone | 'neutral' | null
    /** Fill colour (wins over tone), e.g. 'var(--err)' or a rank colour. */
    color?: string | null
    metric?: Metric
    warnAt?: number
    errAt?: number
    /** Recede (single-highlight mode for the other rows). */
    dim?: boolean
    /** Animate width changes (transform only). Off for polled values. */
    animate?: boolean
    ariaLabel?: string
  }>(),
  { max: 100, tone: null, color: null, warnAt: 80, errAt: 100, dim: false, animate: false }
)

const pct = computed(() => (props.value == null || !Number.isFinite(props.value) ? null : (props.value / (props.max || 100)) * 100))
const toneOut = computed(() => {
  if (props.tone) return props.tone
  if (props.color || props.metric) return null
  const p = pct.value
  if (p == null) return 'neutral'
  return p >= props.errAt ? 'err' : p >= props.warnAt ? 'warn' : 'neutral'
})
const fill = computed(() => {
  const c = resolveColor(props.color, props.metric, '')
  const base = c || (toneOut.value && toneOut.value !== 'neutral' ? `var(--${toneOut.value})` : 'var(--ink-2)')
  return props.dim ? `color-mix(in oklab, ${base} var(--single-dim, 26%), var(--surface-base))` : base
})
const scale = computed(() => (pct.value == null ? 0 : clamp(pct.value, 0, 100) / 100))
</script>

<template>
  <span
    class="xy-thin"
    :class="{ 'is-empty': pct == null, 'is-anim': animate }"
    :data-tone="toneOut ?? undefined"
    :data-over="pct != null && pct > 100 ? '' : undefined"
    :role="ariaLabel ? 'img' : undefined"
    :aria-label="ariaLabel"
  >
    <i :style="{ transform: `scaleX(${scale})`, background: fill }" />
  </span>
</template>

<style>
.xy-thin {
  display: block;
  position: relative;
  width: 100%;
  min-width: 40px;
  height: 2px;
  background: var(--grid);
}
.xy-thin > i {
  position: absolute;
  inset: 0;
  transform-origin: left center;
  -webkit-mask-image: linear-gradient(90deg, rgb(0 0 0 / 0.34), rgb(0 0 0 / 0.72) 50%, #000 88%);
  mask-image: linear-gradient(90deg, rgb(0 0 0 / 0.34), rgb(0 0 0 / 0.72) 50%, #000 88%);
}
.xy-thin.is-anim > i {
  transition: transform var(--motion-slow, 420ms) var(--ease-out);
}
.xy-thin.is-empty > i {
  display: none;
}
.xy-thin[data-over]::after {
  content: '';
  position: absolute;
  right: -1px;
  top: -3px;
  width: 2px;
  height: 8px;
  background: var(--err);
}
:root[data-static] .xy-thin.is-anim > i,
:root[data-motion='reduced'] .xy-thin.is-anim > i,
:root[data-motion='reduce'] .xy-thin.is-anim > i {
  transition: none;
}
@media (prefers-reduced-motion: reduce) {
  :root:not([data-motion='full']) .xy-thin.is-anim > i {
    transition: none;
  }
}
</style>
