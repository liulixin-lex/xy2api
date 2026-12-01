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
      <UiHint v-if="hint" :text="hint" />
    </div>
    <div class="set-row__v"><slot /></div>
  </div>
</template>

<script setup lang="ts">
/*
 * A settings row: the label on the left (13px, secondary ink, the description folded into ⓘ), the control on the
 * right. On a narrow sheet the label goes above the control; a switch stays on the label's line unless what comes
 * with it (paragraphs under the switch) needs the whole width.
 * `stack` keeps the label above even on a wide sheet, for a control that needs the whole width (a matrix, a list).
 */
import { useId } from 'vue'
import UiHint from '@/components/ui/UiHint.vue'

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
/* The value's box is as tall as the label's (36px), both centred: a single line of text, or a 32px control, sits on the
   label's centre line (round 11: at 32px a text value stood 2px above its label). */
.set-row__v {
  display: flex;
  min-width: 0;
  min-height: 36px;
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  gap: 8px;
  color: var(--ink-1);
  font-size: var(--fs-ui);
}
.set-row--switch .set-row__v {
  min-height: 32px;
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
  /* A switch row keeps the switch on the label's line, the label taking what is left (it wraps, it is never squeezed:
     at least 10em wide). A value wider than the rest of the line (a switch with paragraphs under it) moves under the
     label as a whole, as a field row's control does. A grid's auto column used to widen to those paragraphs and squeeze
     the label to one character a line. */
  .set-row--switch {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 16px;
  }
  .set-row--switch .set-row__k {
    flex: 1 1 0;
    min-width: min(10em, 100%);
  }
  .set-row--switch .set-row__v {
    flex: 0 1 auto;
    max-width: 100%;
    margin-left: auto;
  }
}
</style>
