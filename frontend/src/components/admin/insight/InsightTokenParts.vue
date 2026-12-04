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
      :data-rp="TOKEN_PART_PRIORITY[p]"
      :data-rk="`part:${p}`"
      :data-blank="blank || undefined"
      @click="emit('select', selected === p ? null : p)"
    >
      {{ t(`admin.insight.read.${TOKEN_PART_LABEL[p]}`) }} <b class="num"><ReadSlot :ghosts="ghosts?.[p] ?? []" :text="partText(row, p)" /></b>
    </button>
  </span>
</template>

<script setup lang="ts">
/*
 * The Token read-out's parts as toggles (see tokenParts.ts): the bucket's input, output, cache read, cache write and
 * hit rate; the pressed one is what the main chart draws, its figure in its hue, the rest in ink.
 *
 * Round 18 (owner decision 5, G7): parts of the reading row (InsightReadRow.vue, readFit.ts). Each figure sits in a
 * fixed slot (`ghosts`: the part's widest shape over the view), so the cursor's bucket never changes a button's width;
 * the buttons are the row's own items (the group is `display: contents`), each with its priority for a narrow row
 * (hit rate first, input last); `blank` keeps them in place, invisible, on a bucket without data.
 */
import { useI18n } from 'vue-i18n'
import type { TrendDataPoint } from '@/types'
import ReadSlot from './ReadSlot.vue'
import { TOKEN_PARTS, TOKEN_PART_LABEL, TOKEN_PART_PRIORITY, partText, type TokenPart } from './tokenParts'

defineProps<{ row: TrendDataPoint | null; selected: TokenPart | null; ghosts?: Partial<Record<TokenPart, readonly string[]>>; blank?: boolean }>()
const emit = defineEmits<{ select: [part: TokenPart | null] }>()
const { t } = useI18n()
</script>

<style scoped>
/* The buttons are items of the reading row itself (its gap between them); each pulls its 6px padding back out, so its
   text keeps the row's rhythm while its hover ground still frames it. */
.tparts {
  display: contents;
}
.tparts__b {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  min-height: 24px;
  padding: 2px 6px;
  margin: 0 -6px;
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
/* Each part's hue, the usage list's Token marks (styles/inkTiers.css, both themes): input green, output blue, cache
   read and the hit rate the cache violet, cache write coral; shown on the pressed part's figure only (below). The
   labels stay ink. */
.tparts__b[data-part='input'] { --tp-ink: var(--tok-in-ink); }
.tparts__b[data-part='output'] { --tp-ink: var(--tok-out-ink); }
.tparts__b[data-part='cache_read'],
.tparts__b[data-part='hit_rate'] { --tp-ink: var(--tok-cache-ink); }
.tparts__b[data-part='cache_write'] { --tp-ink: var(--tok-cw-ink); }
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
