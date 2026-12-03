<template>
  <button
    type="button"
    role="switch"
    class="account-switch"
    :data-tone="tone"
    :aria-checked="checked ? 'true' : 'false'"
    :aria-label="label"
    :aria-busy="busy ? 'true' : undefined"
    :disabled="disabled"
    @click="emit('toggle', !checked)"
  >
    <span class="account-switch__thumb" />
  </button>
</template>

<script setup lang="ts">
/**
 * The accounts table's 28×16 switch (scheduling, IQ checks): the shared switch green for "on", a step deeper under the
 * pointer (12.2). Round 17: a tone per column — `sched` (the scheduling switch, still the shared green) and `iq` (the IQ
 * check's light blue, 「淡蓝 2」); without one (the group board's pin) the shared green.
 */
defineProps<{ checked: boolean; label: string; disabled?: boolean; busy?: boolean; tone?: 'sched' | 'iq' }>()
const emit = defineEmits<{ toggle: [next: boolean] }>()
</script>

<style scoped>
@reference "../../../../style.css";

.account-switch {
  --acc-switch-on: var(--color-switch-on);
  --acc-switch-on-hover: var(--color-switch-on-hover);
  position: relative;
  flex: none;
  width: var(--switch-width);
  height: var(--switch-height);
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: var(--color-switch-off);
  cursor: pointer;
  transition: background-color var(--motion-fast) var(--ease-out);
}
.account-switch::after {
  /* a 44px-ish hit area without changing the layout */
  content: '';
  position: absolute;
  inset: -8px -6px;
}
/* Touch: 40 x 40 to hit (mobile list plan, item 17), its look unchanged. */
@media (pointer: coarse) {
  .account-switch::after {
    inset: -12px -6px;
  }
}
.account-switch__thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--color-switch-thumb-off);
  transition: transform var(--motion-fast) var(--ease-out), background-color var(--motion-fast) var(--ease-out);
}
/* A toned switch is a step deeper under the pointer the way the shared --color-switch-on-hover is: its own fill, 14% ink. */
.account-switch[data-tone] {
  --acc-switch-on-hover: color-mix(in oklab, var(--acc-switch-on) 86%, var(--ink-1));
}
/* Round 17: the scheduling switch keeps the shared green while the owner weighs the brand blue; that choice is this one
   line (var(--brand) in place of var(--color-switch-on)). */
.account-switch[data-tone='sched'] {
  --acc-switch-on: var(--color-switch-on);
}
/* Round 17 (#14, 「淡蓝 2」): the IQ check's switch is a light blue when on, its knob unchanged. */
.account-switch[data-tone='iq'] {
  --acc-switch-on: #8ebdf3;
}
.dark .account-switch[data-tone='iq'] {
  --acc-switch-on: #8fbcef;
}
/* Review (round 17): in light the white knob and the white paper meet the pale track at 1.96:1, so the checked IQ
   switch keeps the owner's blue and draws a 1px deeper-blue edge round the track and the knob (3:1+ against both). */
.account-switch[data-tone='iq'][aria-checked='true'] {
  box-shadow: inset 0 0 0 1px #4f86c6;
}
.account-switch[data-tone='iq'][aria-checked='true'] .account-switch__thumb {
  box-shadow: 0 0 0 1px #4f86c6;
}
.dark .account-switch[data-tone='iq'][aria-checked='true'],
.dark .account-switch[data-tone='iq'][aria-checked='true'] .account-switch__thumb {
  box-shadow: none;
}
.account-switch[aria-checked='true'] {
  background: var(--acc-switch-on);
}
/* On, under the pointer: a step deeper (12.2). Off, busy and disabled look as they did. */
@media (hover: hover) {
  .account-switch[aria-checked='true']:not(:disabled):not([aria-busy='true']):hover {
    background: var(--acc-switch-on-hover);
  }
}
.account-switch[aria-checked='true'] .account-switch__thumb {
  transform: translateX(12px);
  background: var(--color-switch-thumb);
}
.account-switch:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.account-switch[aria-busy='true'] {
  cursor: progress;
}
.account-switch:focus-visible {
  outline: 2px solid theme('colors.primary.500');
  outline-offset: 2px;
}
</style>
