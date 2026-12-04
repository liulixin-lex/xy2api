<template>
  <span class="alias-pill" :class="{ 'alias-pill--latin': latin, 'alias-pill--dot': tone }" :data-pf="group.platform || undefined" :aria-hidden="decorative ? 'true' : undefined">
    <span v-if="tone" class="alias-pill__dot"><StatusDot :tone="tone" /></span>
    <span class="alias-pill__text">{{ text }}</span>
  </span>
</template>

<script setup lang="ts">
/**
 * A group's alias as a static pill (the quality panel's groups table, the group picker, the groups page): the same
 * height, background and text rules as the pills of the accounts page's groups column, without hit zones. With `tone`
 * it carries a status dot the way those pills do (the alias preview of the groups page's form). Round 18 (G4): nothing
 * is cut — a real alias keeps the pill's 50px, a group without one shows its whole name and the pill is as wide as it
 * (one line). A group that names its platform takes the platform's wash, ink and hairline (data-pf, theme/accents.css;
 * round 13: a dot or not, as the accounts page's pills). Its text is read by a screen reader (it may be the field's only
 * value: the groups page's alias column); `decorative` hides it for a caller that already gives the full name.
 */
import { computed } from 'vue'
import { groupPillText, isLatinPillText } from '@/utils/groupAlias'
import StatusDot, { type StatusDotTone } from './StatusDot.vue'

const props = defineProps<{
  group: { name: string; alias?: string | null; platform?: string | null }
  tone?: StatusDotTone
  /** The caller already gives the group's full name to a screen reader: the pill is hidden from it. */
  decorative?: boolean
}>()
const text = computed(() => groupPillText(props.group))
const latin = computed(() => isLatinPillText(text.value))
</script>

<style scoped>
.alias-pill {
  display: inline-flex;
  flex: none;
  box-sizing: border-box;
  min-width: var(--pill-width);
  height: var(--pill-height);
  padding-inline: 4px;
  border-radius: var(--radius-sm);
  background: var(--color-bg-pill);
  color: var(--color-text-primary);
  font-size: var(--font-size-small);
  line-height: var(--pill-height);
  white-space: nowrap;
}
.alias-pill[data-pf] {
  /* round 15: a capsule's wash and word, no hairline (styles/capsule.css) */
  background: var(--pf-fill);
  color: var(--pf-ink);
}
.alias-pill__text {
  flex: 1;
  text-align: center;
}
.alias-pill__dot {
  display: grid;
  flex: none;
  width: var(--pill-dot-zone);
  place-items: center;
}
.alias-pill--dot {
  padding-left: 0;
}
.alias-pill--dot .alias-pill__text {
  text-align: left;
}
/* Latin text at 12px too (mobile list plan, item 19: no text under 12px). */
.alias-pill--latin {
  font-size: var(--font-size-small);
}
</style>
