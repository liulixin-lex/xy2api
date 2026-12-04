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
 * Round 19: upstream's 36×20 switch, teal for scheduling and the group board's pin, light blue for IQ checks.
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
  box-sizing: border-box;
  padding: 0;
  border: 2px solid transparent;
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
  top: 0;
  left: 0;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--color-switch-thumb);
  box-shadow: var(--switch-thumb-shadow);
  transition: transform var(--motion-fast) var(--ease-out);
}
/* Round 17 (#14, 「淡蓝 2」): the IQ check's switch is a light blue when on, its knob unchanged. */
.account-switch[data-tone='iq'] {
  --acc-switch-on: #8ebdf3;
  --acc-switch-on-hover: color-mix(in oklab, var(--acc-switch-on) 86%, var(--ink-1));
  /* Grow into the cell padding and half its 8px label gap, keeping the column's intrinsic width. */
  margin-inline: -4px;
}
.dark .account-switch[data-tone='iq'] {
  --acc-switch-on: #8fbcef;
}
.account-switch[aria-checked='true'] {
  background: var(--acc-switch-on);
}
@media (hover: hover) {
  .account-switch[aria-checked='false']:not(:disabled):not([aria-busy='true']):hover {
    background: var(--color-switch-off-hover);
  }
  .account-switch[aria-checked='true']:not(:disabled):not([aria-busy='true']):hover {
    background: var(--acc-switch-on-hover);
  }
}
.account-switch[aria-checked='true'] .account-switch__thumb {
  transform: translateX(16px);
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
