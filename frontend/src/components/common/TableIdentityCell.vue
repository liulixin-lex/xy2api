<template>
  <div
    v-tip="full || ''"
    class="table-identity"
    :class="{ 'table-identity--tap': !!full }"
    :tabindex="full ? 0 : undefined"
    :aria-describedby="full ? descId : undefined"
    data-test="table-identity"
    @click="reveal"
    @keydown.enter.prevent="reveal"
    @keydown.space.prevent="reveal"
  >
    <span class="table-identity__primary"><slot name="primary"><template v-for="(part, i) in primaryParts" :key="i"><wbr v-if="i" />{{ part }}</template></slot></span>
    <span v-if="secondary || $slots.secondary" class="table-identity__secondary"><slot name="secondary">{{ secondary }}</slot></span>
    <span v-if="full" :id="descId" class="sr-only">{{ full }}</span>
  </div>
</template>

<script setup lang="ts">
/**
 * The frozen identity column's cell (mobile list plan): the main name on the first line, the secondary information on
 * the second. Nothing is cut with "…" and nothing folds away (T1, batch 3F): both lines are whole and wrap onto more
 * lines where the column is narrower than they are (an address before its "@" first, inside a word only when one word
 * is wider than the column). `full` is the page's own text for more than the two lines: then the cell's tip shows it
 * (on hover, keyboard focus, or at once on a tap or click), the cell takes keyboard focus and the text is its
 * description for screen readers.
 */
import { computed, useId } from 'vue'
import { showTipNow, vTip } from '@/utils/tip'

const props = defineProps<{ primary?: string; secondary?: string; full?: string }>()

const descId = `table-identity-${useId()}`
/** The name in whole segments: an address breaks before its "@" first, inside a word only when a segment is wider. */
const primaryParts = computed(() => (props.primary ?? '').split(/(?=@)/))
const reveal = (event: Event) => {
  if (props.full) showTipNow(event.currentTarget)
}
</script>

<style scoped>
.table-identity {
  position: relative;
  display: flex;
  min-width: 0;
  max-width: 100%;
  flex-direction: column;
}
.table-identity--tap {
  cursor: pointer;
}
.table-identity--tap:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: var(--r-ctl);
}
/* The name: whole, onto a second line where the column is narrower (breaking inside a word only when one word is
   wider than the column). */
.table-identity__primary {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
  color: var(--color-text-primary);
  font-size: var(--font-size-name);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-name);
}
/* The secondary line: whole, wrapping like the name where the column is narrower. */
.table-identity__secondary {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  line-height: var(--line-height-small);
}
</style>
