<template>
  <span class="cat-tag" :data-cat="tone || undefined"><slot /></span>
</template>

<script setup lang="ts">
/**
 * A small label in a category colour (utils/categoryTone.ts → --cat-N, --cat-N-ink, --cat-N-soft): the pale wash and
 * the same hue's ink, words whole. Tone 0 is the neutral tag. For kinds with no order (a payment method, an order's
 * type); states keep their status capsules, rates their bands.
 */
import type { CategoryTone } from '@/utils/categoryTone'

defineProps<{ tone: CategoryTone }>()
</script>

<style>
.cat-tag {
  display: inline-flex;
  align-items: center;
  min-height: 22px;
  padding: 1px 7px;
  border-radius: var(--r-tag);
  background: var(--tone-neutral-fill);
  color: var(--ink-2);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  line-height: 1.35;
  white-space: nowrap;
}
.cat-tag[data-cat='1'] { background: var(--cat-1-soft); color: var(--cat-1-ink); }
.cat-tag[data-cat='2'] { background: var(--cat-2-soft); color: var(--cat-2-ink); }
.cat-tag[data-cat='3'] { background: var(--cat-3-soft); color: var(--cat-3-ink); }
.cat-tag[data-cat='4'] { background: var(--cat-4-soft); color: var(--cat-4-ink); }
.cat-tag[data-cat='5'] { background: var(--cat-5-soft); color: var(--cat-5-ink); }
.cat-tag[data-cat='6'] { background: var(--cat-6-soft); color: var(--cat-6-ink); }
.cat-tag[data-cat='7'] { background: var(--cat-7-soft); color: var(--cat-7-ink); }
.cat-tag[data-cat='8'] { background: var(--cat-8-soft); color: var(--cat-8-ink); }
</style>
