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
 * hit rate; the pressed one is what the main chart draws, its figure in its hue, the rest in ink.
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
/* Each part's hue (UsageTable's Token cell): input green, output violet, cache read sky, cache write amber; shown on the
   pressed part's figure only (below). The labels stay ink. */
.tparts__b[data-part='input'] { --tp-ink: var(--color-emerald-600); }
.tparts__b[data-part='output'] { --tp-ink: var(--color-violet-600); }
.tparts__b[data-part='cache_read'],
.tparts__b[data-part='hit_rate'] { --tp-ink: var(--color-sky-600); }
.tparts__b[data-part='cache_write'] { --tp-ink: var(--color-amber-600); }
/* The dark theme is the .dark class on <html> (useAppearance; Tailwind's dark variant is :is(.dark *)). A plain
   descendant selector: scoped CSS marks only the button, and .dark stays the ancestor (:global(.dark) would compile to
   .dark alone, which the button's own light value outweighs; review 9 #6). */
.dark .tparts__b[data-part='input'] { --tp-ink: var(--color-emerald-400); }
.dark .tparts__b[data-part='output'] { --tp-ink: var(--color-violet-400); }
.dark .tparts__b[data-part='cache_read'],
.dark .tparts__b[data-part='hit_rate'] { --tp-ink: var(--color-sky-400); }
.dark .tparts__b[data-part='cache_write'] { --tp-ink: var(--color-amber-400); }
/* Round 11 D1 (the lead's C2): only the part the chart draws shows its hue, as a KPI band has one coloured figure; the
   others read in ink, and so does the hit rate (a ratio, not a Token part) even while pressed. */
.tparts__b b {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.tparts__b[aria-pressed='true']:not(.is-hit) b {
  color: var(--tp-ink, var(--ink-1));
}
@media (pointer: coarse) {
  .tparts__b {
    min-height: 44px;
    align-items: center;
  }
}
</style>
