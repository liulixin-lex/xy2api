<template>
  <span class="pd-mark" :class="`pd-mark--${tone}`" :style="{ '--pd-mark-size': `${size}px` }" :role="label ? 'img' : undefined" :aria-label="label || undefined" :aria-hidden="label ? undefined : 'true'" :data-tone="tone">
    <svg viewBox="0 0 56 56" focusable="false">
      <circle class="pd-mark__ring" cx="28" cy="28" r="26.25" />
      <circle v-if="tone === 'wait'" class="pd-mark__arc" cx="28" cy="28" r="26.25" pathLength="100" />
      <path v-if="GLYPHS[tone]" class="pd-mark__glyph" :d="GLYPHS[tone]" />
    </svg>
  </span>
</template>

<script setup lang="ts">
/*
 * A payment state, drawn (batch 4 table: "the state in the status ink and a figure, no large colour block"): a
 * hairline ring in the state's ink with its glyph — done a check, failed a cross, run out of time the clock's hands,
 * closed without money a dash in the quiet ink; waiting an arc turning round the ring (transform only, slower with
 * reduced motion). The glyph lands with a short fade and settle (opacity, transform).
 */
export type PayMarkTone = 'ok' | 'err' | 'warn' | 'off' | 'wait'

withDefaults(defineProps<{ tone: PayMarkTone; size?: number; label?: string }>(), { size: 56, label: '' })

const GLYPHS: Partial<Record<PayMarkTone, string>> = {
  ok: 'M19 28.5l6.2 6.2L37.5 22',
  err: 'M21.5 21.5l13 13M34.5 21.5l-13 13',
  warn: 'M28 18.5v10l6.5 4',
  off: 'M20.5 28h15'
}
</script>

<style>
.pd-mark {
  --pd-mark-ink: var(--ink-3);
  display: inline-grid;
  width: var(--pd-mark-size, 56px);
  height: var(--pd-mark-size, 56px);
  flex: none;
  place-items: center;
}
.pd-mark svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.pd-mark--ok {
  --pd-mark-ink: var(--ok);
}
.pd-mark--err {
  --pd-mark-ink: var(--err);
}
.pd-mark--warn {
  --pd-mark-ink: var(--warn);
}
.pd-mark--wait {
  --pd-mark-ink: var(--color-status-info);
}
.pd-mark__ring {
  fill: color-mix(in oklab, var(--pd-mark-ink) 7%, transparent);
  stroke: color-mix(in oklab, var(--pd-mark-ink) 38%, transparent);
  stroke-width: 1.5;
}
.pd-mark--off .pd-mark__ring,
.pd-mark--wait .pd-mark__ring {
  fill: none;
  stroke: var(--line-strong);
}
.pd-mark__glyph {
  fill: none;
  stroke: var(--pd-mark-ink);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 2.25;
  transform-origin: 28px 28px;
  animation: pd-mark-in var(--motion-base, 220ms) var(--ease-out, ease-out) both;
}
.pd-mark__arc {
  fill: none;
  stroke: var(--pd-mark-ink);
  stroke-dasharray: 22 78;
  stroke-linecap: round;
  stroke-width: 1.75;
  transform-origin: 28px 28px;
  animation: pd-mark-turn 1.1s linear infinite;
}
@keyframes pd-mark-in {
  from {
    opacity: 0;
    transform: scale(0.86);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@keyframes pd-mark-turn {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .pd-mark__glyph {
    animation: none;
  }
  .pd-mark__arc {
    animation-duration: 2.4s;
  }
}
</style>
