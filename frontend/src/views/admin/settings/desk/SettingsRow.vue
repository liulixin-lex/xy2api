<template>
  <div
    class="set-row"
    :class="{ 'set-row--switch': control === 'switch', 'set-row--stack': stack }"
    role="group"
    :aria-labelledby="labelId"
  >
    <div class="set-row__k">
      <component :is="labelFor ? 'label' : 'span'" :id="labelId" :for="labelFor || undefined" class="set-row__label">
        <slot name="label">{{ label }}</slot>
      </component>
      <SettingsHint v-if="hint" :text="hint" />
    </div>
    <div class="set-row__v"><slot /></div>
  </div>
</template>

<script setup lang="ts">
/*
 * A settings row: the label on the left (13px, secondary ink, the description folded into ⓘ), the control on the
 * right. On a narrow sheet the label goes above the control; a switch stays on the label's line.
 * `stack` keeps the label above even on a wide sheet, for a control that needs the whole width (a matrix, a list).
 */
import { useId } from 'vue'
import SettingsHint from './SettingsHint.vue'

withDefaults(
  defineProps<{
    label?: string
    hint?: string
    labelFor?: string
    control?: 'field' | 'switch'
    stack?: boolean
  }>(),
  { label: '', hint: '', labelFor: undefined, control: 'field', stack: false }
)

const labelId = `set-row-${useId()}`
</script>

<style scoped>
.set-row {
  position: relative;
  display: grid;
  grid-template-columns: var(--set-k-w, 216px) minmax(0, 1fr);
  column-gap: 32px;
  row-gap: 8px;
  align-items: start;
  margin: 0;
  padding: 14px 0;
}
/* Rows are divided by a hairline fading out at both ends */
.set-row::before {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--line) 8%, var(--line) 92%, transparent);
}
.set-row__k {
  display: flex;
  min-width: 0;
  min-height: 36px;
  align-items: center;
  gap: 6px;
  color: var(--ink-2);
  font-size: var(--fs-ui);
  line-height: 1.45;
}
.set-row--switch .set-row__k {
  min-height: 32px;
}
.set-row__label {
  min-width: 0;
  overflow-wrap: anywhere;
}
.set-row__v {
  display: flex;
  min-width: 0;
  min-height: 32px;
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  gap: 8px;
  color: var(--ink-1);
  font-size: var(--fs-ui);
}
.set-row--switch .set-row__v {
  align-items: flex-start;
}
.set-row--stack {
  grid-template-columns: minmax(0, 1fr);
}
.set-row--stack .set-row__k {
  min-height: 0;
}
@container setsec (max-width: 620px) {
  .set-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .set-row__k {
    min-height: 0;
  }
  .set-row--switch {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
  }
}
</style>
