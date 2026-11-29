<template>
  <span class="tparts" role="group" :aria-label="t('admin.insight.read.parts')" data-testid="token-parts">
    <button
      v-for="p in TOKEN_PARTS"
      :key="p"
      type="button"
      class="tparts__b"
      :class="{ 'is-hit': p === 'hit_rate' }"
      :aria-pressed="selected === p ? 'true' : 'false'"
      :data-part="p"
      @click="emit('select', selected === p ? null : p)"
    >
      {{ t(`admin.insight.read.${TOKEN_PART_LABEL[p]}`) }} <b class="num">{{ partText(row, p) }}</b>
    </button>
  </span>
</template>

<script setup lang="ts">
/*
 * The Token read-out's parts as toggles (see tokenParts.ts): the bucket's input, output, cache read, cache write and
 * hit rate; the pressed one is what the main chart draws.
 */
import { useI18n } from 'vue-i18n'
import type { TrendDataPoint } from '@/types'
import { TOKEN_PARTS, TOKEN_PART_LABEL, partText, type TokenPart } from './tokenParts'

defineProps<{ row: TrendDataPoint | null; selected: TokenPart | null }>()
const emit = defineEmits<{ select: [part: TokenPart | null] }>()
const { t } = useI18n()
</script>

<style scoped>
.tparts {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px 4px;
  margin: 0 -6px;
}
.tparts__b {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  min-height: 24px;
  padding: 2px 6px;
  border-radius: var(--r-ctl);
  color: inherit;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--motion-fast);
}
.tparts__b:hover {
  background: var(--surface-hover);
}
.tparts__b:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 0;
}
.tparts__b[aria-pressed='true'] {
  color: var(--ink-1);
  background: var(--accent-soft);
  box-shadow: inset 0 -2px 0 var(--m-token);
}
.tparts__b.is-hit[aria-pressed='true'] {
  box-shadow: inset 0 -2px 0 var(--m-cache);
}
.tparts__b b {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
@media (pointer: coarse) {
  .tparts__b {
    min-height: 44px;
    align-items: center;
  }
}
</style>
